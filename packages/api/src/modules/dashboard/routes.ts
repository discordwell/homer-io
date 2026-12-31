import { FastifyInstance } from 'fastify';
import { authenticate, requireRole } from '../../plugins/auth.js';
import { getDashboardStats } from './service.js';
import { getToday } from './today.js';

export async function dashboardRoutes(app: FastifyInstance) {
  app.addHook('preHandler', authenticate);

  app.get('/stats', async (request) => {
    return getDashboardStats(request.user.tenantId);
  });

  // GET /api/dashboard/today: vans, rounds and what needs a person, for the first screen
  app.get('/today', { preHandler: [requireRole('dispatcher')] }, async (request) => getToday(request.user.tenantId));
}
