import type { Job } from 'bullmq';
import { beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ added: [] as { name: string; data: unknown }[], shops: [] as unknown[] }));

vi.mock('bullmq', () => ({ Queue: vi.fn(() => ({ addBulk: async (jobs: typeof h.added) => { h.added.push(...jobs); } })) }));
vi.mock('../lib/db.js', () => ({ db: { select: () => ({ from: () => ({ where: async () => h.shops }) }) } }));

const { processIntegrationSync } = await import('./integration-sync.js');

beforeEach(() => { h.added.length = 0; });

// The clock's job names no shop. It used to fail each time, so no connected shop ever got new orders by itself.
it('asks every connected shop when the clock starts it', async () => {
  h.shops = [{ connectionId: 'c1', tenantId: 't1' }, { connectionId: 'c2', tenantId: 't2' }];
  await processIntegrationSync({ data: {} } as Job);
  expect(h.added.map((j) => j.data)).toEqual([
    { connectionId: 'c1', tenantId: 't1', type: 'periodic' }, { connectionId: 'c2', tenantId: 't2', type: 'periodic' },
  ]);
});
