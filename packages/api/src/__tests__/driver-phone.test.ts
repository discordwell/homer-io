import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { answers, notified } = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('fs');
  const { tmpdir } = await import('os');
  process.env.FILES_DIR = mkdtempSync(`${tmpdir()}/homer-files-`);
  delete process.env.MINIO_ENDPOINT;
  return { answers: [] as unknown[][], notified: vi.fn(async () => undefined) };
});

/** A database whose statements answer with the next of `answers`, whatever they ask. */
vi.mock('../lib/db/index.js', () => {
  const statement: unknown = new Proxy(() => undefined, {
    get: (_, key) => key === 'then'
      ? (done: (rows: unknown[]) => void) => done(answers.shift() ?? [])
      : key === 'transaction' ? (work: (tx: unknown) => unknown) => work(statement) : statement,
    apply: () => statement,
  });
  return { db: statement };
});
vi.mock('../lib/activity.js', () => ({ logActivity: vi.fn(async () => undefined) }));
vi.mock('../lib/webhooks.js', () => ({ enqueueWebhook: notified }));
vi.mock('../lib/delivery-learning.js', () => ({ enqueueDeliveryLearning: notified }));
vi.mock('../modules/customer-notifications/service.js', () => ({ enqueueCustomerNotification: notified }));
vi.mock('../plugins/auth.js', () => ({
  authenticate: async (request: { user: unknown }) => { request.user = { tenantId: 'shop', id: 'dana', role: 'driver' }; },
  requireRole: () => async () => undefined,
}));

const { completeStop } = await import('../modules/routes/service.js');
const { podRoutes } = await import('../modules/pod/routes.js');
const { podLink } = await import('../modules/pod/service.js');
const { fileRoutes } = await import('../modules/files/routes.js');
const { tapTime } = await import('../lib/tap-time.js');
const { phoneLinkRoutes } = await import('../modules/driver/phone-link.js');
const { sign } = await import('../lib/signed.js');

beforeEach(() => { answers.length = 0; notified.mockClear(); });

describe('ending a stop twice', () => {
  const route = { id: 'r', name: 'Morning', status: 'in_progress', completedStops: 3, totalStops: 9, actualStartAt: null };
  const order = { id: 'o', recipientName: 'Rosa', status: 'delivered' };
  const alreadyEnded = () => answers.push([route], [order], [], [{ status: 'delivered' }], [route]);

  it('takes the same result again as fine and tells nobody a second time', async () => {
    alreadyEnded();
    await expect(completeStop('shop', 'r', 'o', { status: 'delivered' })).resolves
      .toEqual({ success: true, completedStops: 3, totalStops: 9 });
    expect(notified).not.toHaveBeenCalled();
  });

  it('refuses another result', async () => {
    alreadyEnded();
    await expect(completeStop('shop', 'r', 'o', { status: 'failed' })).rejects.toMatchObject({ statusCode: 422 });
  });
});

describe('a phone link', () => {
  it('opens no office account, even when its owner also drives', async () => {
    const app = Fastify();
    await app.register(phoneLinkRoutes);
    const until = Math.floor(Date.now() / 1000) + 60;
    answers.push([{ id: 'd', userId: 'boss' }], [{ id: 'boss', role: 'owner', isActive: true }]);
    const res = await app.inject({ method: 'POST', url: `/d.${until}.${sign('phone', 'd', until)}` });
    expect(res.statusCode).toBe(403);
  });
});

describe('the time a phone tells', () => {
  it('is kept when it can be true', () => {
    const tapped = new Date(Date.now() - 5 * 3_600_000).toISOString();
    expect(tapTime(tapped).toISOString()).toBe(tapped);
  });
  it('is held between yesterday and now when the clock is wrong', () => {
    expect(tapTime('2020-01-01T00:00:00.000Z').getTime()).toBeGreaterThan(Date.now() - 25 * 3_600_000);
    expect(tapTime('2099-01-01T00:00:00.000Z').getTime()).toBeLessThanOrEqual(Date.now());
  });
});

describe('a delivery photo without MinIO', () => {
  async function upload(data: Buffer) {
    const app = Fastify();
    await app.register(podRoutes, { prefix: '/pod' });
    await app.register(fileRoutes, { prefix: '/api/files' });
    const res = await app.inject({
      method: 'POST', url: '/pod/upload',
      payload: { orderId: '550e8400-e29b-41d4-a716-446655440000', files: [{ data: data.toString('base64'), filename: '../../x.jpg', contentType: 'image/jpeg' }] },
    });
    return { app, status: res.statusCode, path: res.json().urls?.[0] as string };
  }

  it('may be as large as phones make them, and opens under its link only', async () => {
    const photo = Buffer.alloc(4 * 1024 * 1024, 7);
    const { app, status, path } = await upload(photo);
    expect(status).toBe(201);

    const link = podLink('shop', path);
    const opened = await app.inject(link);
    expect(opened.headers['content-type']).toBe('image/jpeg');
    expect(opened.rawPayload.equals(photo)).toBe(true);
    expect((await app.inject(link.replace(/sig=./, 'sig='))).statusCode).toBe(404);
    expect(podLink('another-shop', path)).toBe(path);
  });

  it('is stored once when the phone sends it twice', async () => {
    const photo = Buffer.from('the same picture');
    expect((await upload(photo)).path).toBe((await upload(photo)).path);
  });
});
