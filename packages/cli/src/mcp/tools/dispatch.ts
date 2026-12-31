import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { planAndSend } from '../../commands/dispatch.js';
import { safeGetApi, textResult, errorResult, registerTool } from '../util.js';

export function registerDispatchTools(server: McpServer): void {
  registerTool(
    server,
    'homer_dispatch_auto',
    'Plan the day: put all open orders on vans, keeping promised times, and save draft routes. Use confirm="true" to send them out to the drivers as well.',
    {
      confirm: z.string().describe('"true" sends the routes out to the drivers; "false" saves drafts only'),
    },
    async (args) => {
      const result = safeGetApi();
      if ('error' in result) return errorResult(result.error);
      const { api } = result;

      try {
        return textResult(await planAndSend(api, args.confirm === 'true'));
      } catch (err) {
        return errorResult(`Failed to plan the day: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  );

  registerTool(
    server,
    'homer_dispatch_status',
    'Get current dispatch status including unassigned order count and active route count',
    undefined,
    async () => {
      const result = safeGetApi();
      if ('error' in result) return errorResult(result.error);
      const { api } = result;

      try {
        const [ordersData, routesData] = await Promise.all([
          api.get<Record<string, unknown>[]>('/api/orders?status=pending'),
          api.get<Record<string, unknown>[]>('/api/routes?status=active'),
        ]);

        const unassignedOrders = Array.isArray(ordersData) ? ordersData : [];
        const activeRoutes = Array.isArray(routesData) ? routesData : [];

        return textResult({
          unassignedOrders: unassignedOrders.length,
          activeRoutes: activeRoutes.length,
        });
      } catch (err) {
        return errorResult(`Failed to get dispatch status: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  );
}
