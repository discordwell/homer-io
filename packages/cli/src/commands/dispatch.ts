import type { Command } from 'commander';
import { getApi } from '../api.js';
import { success, error, info, output, printTable } from '../output.js';

interface SavedPlan {
  plan: { routes: Record<string, string[]>; left: string[] };
}

/** Plans the day and, if wanted, sends it out. Shared with the MCP tool. */
export async function planAndSend(api: ReturnType<typeof getApi>, send: boolean) {
  const { plan } = await api.post<SavedPlan>('/api/dispatch/plan', {});
  if (send) await api.post('/api/dispatch/send', {});
  const vans = Object.values(plan.routes).filter((ids) => ids.length > 0);
  const stops = vans.reduce((n, ids) => n + ids.length, 0);
  const left = plan.left.length ? ` ${plan.left.length} orders have no van.` : '';
  return {
    vans: vans.length, stops, withoutVan: plan.left.length, sentOut: send,
    message: `${stops} stops on ${vans.length} vans, ${send ? 'sent out' : 'saved as drafts'}.${left}`,
  };
}

export function registerDispatchCommands(program: Command): void {
  const dispatch = program
    .command('dispatch')
    .description('Dispatch operations');

  dispatch
    .command('auto')
    .description('Plan the day: put all open orders on vans and save draft routes')
    .option('--confirm', 'Send the routes out to the drivers as well')
    .option('--json', 'Output as JSON')
    .action(async (opts: { confirm?: boolean; json?: boolean }) => {
      try {
        const result = await planAndSend(getApi(), !!opts.confirm);
        if (opts.json) output(result, true);
        else success(result.message);
      } catch (err) {
        error(`Failed: ${err instanceof Error ? err.message : String(err)}`);
        process.exit(1);
      }
    });

  dispatch
    .command('status')
    .description('Show current dispatch status')
    .option('--json', 'Output as JSON')
    .action(async (opts: { json?: boolean }) => {
      try {
        const api = getApi();
        info('Fetching dispatch status...');

        // Fetch orders and routes in parallel
        const [ordersData, routesData] = await Promise.all([
          api.get<Record<string, unknown>[]>('/api/orders?status=pending'),
          api.get<Record<string, unknown>[]>('/api/routes?status=active'),
        ]);

        const unassignedOrders = Array.isArray(ordersData) ? ordersData : [];
        const activeRoutes = Array.isArray(routesData) ? routesData : [];

        const summary = {
          unassignedOrders: unassignedOrders.length,
          activeRoutes: activeRoutes.length,
        };

        if (opts.json) {
          output(summary, true);
        } else {
          printTable(
            ['Metric', 'Count'],
            [
              ['Unassigned Orders', String(summary.unassignedOrders)],
              ['Active Routes', String(summary.activeRoutes)],
            ],
          );
        }
      } catch (err) {
        error(`Failed: ${err instanceof Error ? err.message : String(err)}`);
        process.exit(1);
      }
    });
}
