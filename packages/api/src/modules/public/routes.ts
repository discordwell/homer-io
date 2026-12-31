import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { trackingThanksSchema, trackingWishSchema } from '@homer-io/shared';
import { getPublicTracking, saveThanks, saveWish } from './service.js';

const orderIdOf = (request: FastifyRequest) => z.object({ orderId: z.string().uuid() }).parse(request.params).orderId;

/**
 * Counted per link and address, not per address alone: a family on one wifi, or
 * a whole town behind one phone company's address, watches without a "too many".
 */
const perLink = (max: number) => ({
  config: {
    rateLimit: {
      max,
      timeWindow: '1 minute',
      keyGenerator: (request: FastifyRequest) => `${request.ip}:${request.url.split('?')[0]}`,
    },
  },
});

/** The page a customer opens from a text message. Whoever has the link is not signed in. */
export async function publicRoutes(app: FastifyInstance) {
  app.addHook('onSend', async (_request, reply) => { reply.header('Cache-Control', 'no-store'); });

  app.get('/track/:orderId', perLink(120), async (request) => getPublicTracking(orderIdOf(request)));

  app.post('/track/:orderId/wish', { ...perLink(10), bodyLimit: 4096 }, async (request) =>
    saveWish(orderIdOf(request), trackingWishSchema.parse(request.body)));

  app.post('/track/:orderId/thanks', { ...perLink(5), bodyLimit: 4096 }, async (request) =>
    saveThanks(orderIdOf(request), trackingThanksSchema.parse(request.body).text));
}
