import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { openFileLink } from '../../lib/storage/files.js';

const linkSchema = z.object({ until: z.coerce.number().int(), sig: z.string().max(100) });

/** GET /api/files/<path>?until&sig: opens a link made by `fileLink`. No sign-in, the link is signed. */
export async function fileRoutes(app: FastifyInstance) {
  app.get('/*', async (request, reply) => {
    const { until, sig } = linkSchema.parse(request.query);
    const path = `/${(request.params as { '*': string })['*']}`;
    const { data, contentType } = await openFileLink(path, until, sig);
    reply.header('Cache-Control', 'private, max-age=86400, immutable').type(contentType).send(data);
  });
}
