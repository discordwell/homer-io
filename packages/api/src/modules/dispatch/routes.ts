import { FastifyInstance } from 'fastify';
import { dayQuerySchema, daySetupSchema, planDaySchema, savePlanSchema, sendOutSchema, vanOffSchema } from '@homer-io/shared';
import { authenticate, requireRole } from '../../plugins/auth.js';
import { getDay, planDay, savePlan, sendOut, setUpDays, setVanOff } from './service.js';

export async function dispatchRoutes(app: FastifyInstance) {
  app.addHook('preHandler', authenticate);
  app.addHook('preHandler', requireRole('dispatcher'));

  // The day to plan with all the board needs. Without a date: today, or tomorrow from the last working hour on.
  app.get('/day', async (request) => getDay(request.user.tenantId, dayQuerySchema.parse(request.query).date));

  app.post('/plan', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (request) => {
    const { saved } = await planDay(request.user.tenantId, planDaySchema.parse(request.body ?? {}), request.user.id);
    return saved;
  });

  app.put('/plan', async (request) => savePlan(request.user.tenantId, savePlanSchema.parse(request.body)));

  app.post('/send', async (request) => sendOut(request.user.tenantId, sendOutSchema.parse(request.body ?? {}).date, request.user.id));

  app.put('/vans/:id', async (request) => {
    const { id } = request.params as { id: string };
    return setVanOff(request.user.tenantId, id, vanOffSchema.parse(request.body).off, dayQuerySchema.parse(request.query).date);
  });

  app.put('/setup', async (request) => setUpDays(request.user.tenantId, daySetupSchema.parse(request.body), dayQuerySchema.parse(request.query).date));
}
