import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nlopsRequestSchema, type SSEEvent } from '@homer-io/shared';

const bodies: unknown[] = [];
const answers: SSEEvent[][] = [];
vi.mock('../api/client.js', () => ({
  api: {
    get: async () => ({}),
    listen: async (_path: string, body: unknown, hear: (e: SSEEvent) => void) => { bodies.push(body); answers.shift()?.forEach(hear); },
  },
}));

const { useAskStore } = await import('./ask.js');
const card: SSEEvent = {
  type: 'confirmation', actionId: 'a1', confirmationToken: 't1', toolName: 'auto_dispatch', toolInput: {}, card: { title: 'Plan 25 orders', lines: [], yes: 'Plan it' },
};

/** The yes went out with an empty message, which the server refuses. So nothing anybody agreed to was ever done. */
describe('a yes to a change', () => {
  beforeEach(() => { useAskStore.getState().clear(); bodies.length = 0; answers.length = 0; });

  it('is a request the server takes, also when it is typed', async () => {
    answers.push([card], []);
    await useAskStore.getState().send('Plan the open orders');
    await useAskStore.getState().send('Yes please');
    expect(bodies).toHaveLength(2);
    expect(nlopsRequestSchema.parse(bodies[1]).confirm).toEqual({ actionId: 'a1', confirmationToken: 't1' });
  });
});
