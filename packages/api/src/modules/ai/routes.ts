import { FastifyInstance, type FastifyReply } from 'fastify';
import multipart from '@fastify/multipart';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { nlopsRequestSchema, ttsRequestSchema, type AskStatus, type SSEEvent } from '@homer-io/shared';
import { authenticate, checkIsDemo, requireRole } from '../../plugins/auth.js';
import { runAgentLoop } from '../../lib/ai/agent.js';
import { recordMeteredUsage } from '../billing/service.js';
import { getOrgSettings } from '../settings/service.js';
import { db } from '../../lib/db/index.js';
import { tenants } from '../../lib/db/schema/tenants.js';
import { cacheIncr, cacheDecr } from '../../lib/cache.js';
import { HttpError } from '../../lib/errors.js';
import { whoAnswers } from '../../lib/ai/providers.js';
import { transcribeAudio, synthesizeSpeech, isVoiceConfigured, validateAudioMimeType, validateAudioSize } from './voice.js';
import { latestUndo, takeBack } from '../../lib/ai/undo.js';

// Per-tenant limits (finding #5)
const MAX_AT_ONCE = 3;
const MAX_PER_MINUTE = 20;

// Per-user limit on saying yes (finding M1) — defends against
// confirmation-token brute-force on a leaked actionId. A legitimate user
// confirms far fewer than this many actions per minute; anything above this
// is almost certainly an attack.
const MAX_YES_PER_MINUTE = 10;

/** Speech costs money each time. */
const SPOKEN = { max: 20, timeWindow: '1 minute' };

const activeKey = (tenantId: string) => `nlops:active:${tenantId}`;
const thisMinute = () => Math.floor(Date.now() / 60000);

/** Counts first and checks then, so that requests at the same moment cannot slip through. */
async function takeTurn(tenantId: string, userId: string, saysYes: boolean): Promise<void> {
  const active = await cacheIncr(activeKey(tenantId), 120);
  try {
    if (active > MAX_AT_ONCE) throw new HttpError(429, 'One moment, the last questions are still being answered.');
    if (!saysYes && await cacheIncr(`nlops:rate:${tenantId}:${thisMinute()}`, 60) > MAX_PER_MINUTE) throw new HttpError(429, 'That was fast. Try again in a minute.');
    if (saysYes && await cacheIncr(`nlops:confirm:${userId}:${thisMinute()}`, 60) > MAX_YES_PER_MINUTE) throw new HttpError(429, 'That was fast. Try again in a minute.');
  } catch (err) {
    await cacheDecr(activeKey(tenantId));
    throw err;
  }
}

/** Sends events while they happen, with the headers the plugins have set, so that a page on another host may read them. */
function openStream(reply: FastifyReply) {
  reply.hijack();
  const { raw } = reply;
  raw.writeHead(200, {
    ...reply.getHeaders() as Record<string, string>,
    'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
  });
  return (event: SSEEvent) => { raw.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`); };
}

export async function aiRoutes(app: FastifyInstance) {
  await app.register(multipart, { limits: { fileSize: 10 * 1024 * 1024 } });
  app.addHook('preHandler', authenticate);

  // Who answers here, so that the page shows Ask or leaves it away.
  app.get('/status', async (request): Promise<AskStatus> => ({
    answers: whoAnswers(await checkIsDemo(request.user.tenantId)),
    voice: isVoiceConfigured(),
  }));

  // One question, or the yes to a change. Answers as a stream of events.
  app.post('/ops', async (request, reply) => {
    const { message, history, confirm } = nlopsRequestSchema.parse(request.body);
    const { tenantId, id: userId, role } = request.user;
    const isDemo = await checkIsDemo(tenantId);
    if (whoAnswers(isDemo) === 'none') {
      reply.status(503);
      return { error: 'This server has no key for a language model yet.', code: 'AI_NOT_CONFIGURED' };
    }

    await takeTurn(tenantId, userId, !!confirm);
    try {
      // One question counts once, however much is looked up for it. A yes and demo workspaces are free.
      if (!confirm && !isDemo) {
        const meter = await recordMeteredUsage(tenantId, 'aiChatMessages');
        if (!meter.allowed) throw new HttpError(402, meter.reason ?? 'The questions of this month are used up.');
      }
      const [{ timezone, units }, [shop]] = await Promise.all([getOrgSettings(tenantId), db.select({ name: tenants.name }).from(tenants).where(eq(tenants.id, tenantId))]);

      const gone = new AbortController();
      reply.raw.on('close', () => gone.abort());
      const send = openStream(reply);
      try {
        const events = runAgentLoop({
          tenantId, userId, userRole: role, isDemo, timezone, units: units === 'metric' ? 'metric' : 'imperial',
          orgName: shop.name, message, history, confirm, ipAddress: request.ip, signal: gone.signal,
        });
        for await (const event of events) {
          if (gone.signal.aborted) break;
          send(event);
        }
      } catch (err) {
        request.log.error({ err }, '[ask] the answer broke off');
        send({ type: 'error', message: 'Something went wrong. Try again.' });
        send({ type: 'done' });
      }
      reply.raw.end();
    } finally {
      await cacheDecr(activeKey(tenantId));
    }
    return reply;
  });

  // The last change that can still be taken back.
  app.get('/undo', async (request) => ({ last: await latestUndo(request.user.tenantId) }));

  app.post('/undo', { preHandler: [requireRole('dispatcher')] }, async (request) => {
    // A UUID, or the key it becomes part of could name something else.
    const { id } = z.object({ id: z.string().uuid() }).parse(request.body);
    const undone = await takeBack(request.user.tenantId, id, request.user.id);
    if (!undone) throw new HttpError(410, 'It is too late to undo that.');
    return undone;
  });

  // --- Voice endpoints ---

  // POST /transcribe — audio file -> text via Whisper
  app.post('/transcribe', { config: { rateLimit: SPOKEN } }, async (request, reply) => {
    if (!isVoiceConfigured()) {
      reply.status(503);
      return { error: 'Voice features require OPENAI_API_KEY to be configured' };
    }

    const data = await request.file();
    if (!data) {
      reply.status(400);
      return { error: 'No audio file provided. Send multipart form with an "audio" field.' };
    }

    if (!validateAudioMimeType(data.mimetype)) {
      reply.status(400);
      return { error: `Unsupported audio format: ${data.mimetype}. Supported: webm, mp4, mp3, wav, ogg, m4a.` };
    }

    const buffer = await data.toBuffer();
    if (!validateAudioSize(buffer.length)) {
      reply.status(400);
      return { error: 'Audio file is empty or exceeds 10 MB limit.' };
    }

    const text = await transcribeAudio(buffer, data.mimetype);
    return { text };
  });

  // POST /tts — text -> audio/mpeg via OpenAI TTS
  app.post('/tts', { config: { rateLimit: SPOKEN } }, async (request, reply) => {
    if (!isVoiceConfigured()) {
      reply.status(503);
      return { error: 'Voice features require OPENAI_API_KEY to be configured' };
    }

    const parsed = ttsRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400);
      return { error: parsed.error.errors.map((e) => e.message).join('; ') };
    }
    const { text, voice } = parsed.data;

    const audioBuffer = await synthesizeSpeech(text, voice);
    reply.header('Content-Type', 'audio/mpeg');
    reply.header('Content-Length', audioBuffer.length);
    return reply.send(audioBuffer);
  });
}
