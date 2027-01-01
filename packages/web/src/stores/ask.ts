import { create } from 'zustand';
import type { AskCard, AskStatus, SSEEvent } from '@homer-io/shared';
import { api } from '../api/client.js';

/** What happened after a question, in the order it happened. */
export type Part =
  | { is: 'step'; id: string; tool: string; input: Record<string, unknown>; words: string; state: 'busy' | 'done' | 'failed' }
  | { is: 'text'; text: string }
  /** The token is good for one yes. It stays in memory. */
  | { is: 'card'; id: string; token: string; tool: string; card: AskCard; state: 'open' | 'yes' | 'no' }
  | { is: 'result'; ok: boolean; text: string; tool: string; input: Record<string, unknown>; undo?: string; undone?: 'busy' | 'yes'; note?: string }
  | { is: 'trouble'; text: string };

export interface Turn { id: number; question: string; parts: Part[] }

/** A change of an earlier visit that can still be taken back. */
export interface LastChange { id: string; summary: string; at: number }

interface AskState {
  /** Null until the server has said who answers here. */
  status: AskStatus | null;
  open: boolean;
  busy: boolean;
  turns: Turn[];
  last: LastChange | null;

  loadStatus: () => Promise<void>;
  setOpen: (open: boolean) => void;
  send: (question: string) => Promise<void>;
  /** Yes or no to the card that is open. */
  decide: (yes: boolean) => Promise<void>;
  undo: (id: string) => Promise<void>;
  clear: () => void;
}

const YES = /^(yes|yes please|yep|yeah|ok|okay|sure|do it|go|go ahead|please do)[.! ]*$/i;
const NO = /^(no|nope|no thanks|not now|cancel|stop|never ?mind|don['’]?t)[.! ]*$/i;

/** What a model needs to remember of the talk so far. */
function history(turns: Turn[]): { role: 'user' | 'assistant'; content: string }[] {
  return turns.flatMap(({ question, parts }) => {
    const said = parts.flatMap((p) => (p.is === 'text' ? [p.text]
      : p.is === 'result' ? [p.undone ? `Done and then undone: ${p.text}` : p.ok ? `Done: ${p.text}` : `Failed: ${p.text}`]
        : p.is === 'card' && p.state !== 'yes' ? [`Suggested, not done: ${p.card.title}`] : [])).join('\n');
    return said ? [{ role: 'user' as const, content: question }, { role: 'assistant' as const, content: said.slice(0, 4000) }] : [];
  }).slice(-20);
}

const openCard = (turns: Turn[]) => turns.at(-1)?.parts.find((p) => p.is === 'card' && p.state === 'open') as Extract<Part, { is: 'card' }> | undefined;

let count = 0;
let running: AbortController | null = null;

export const useAskStore = create<AskState>()((set, get) => {
  /** Changes the parts of the turn that is answered now. */
  const change = (id: number, next: (parts: Part[]) => Part[]) => set((s) => ({ turns: s.turns.map((t) => (t.id === id ? { ...t, parts: next(t.parts) } : t)) }));
  const add = (id: number, part: Part) => change(id, (parts) => [...parts, part]);

  function hear(id: number, event: SSEEvent) {
    switch (event.type) {
      case 'tool_start':
        add(id, { is: 'step', id: event.toolCallId, tool: event.name, input: event.input, words: event.words, state: 'busy' });
        break;
      case 'tool_result':
        change(id, (parts) => parts.map((p) => (p.is === 'step' && p.id === event.toolCallId ? { ...p, words: event.summary, state: event.ok ? 'done' : 'failed' } : p)));
        break;
      case 'thinking': case 'message':
        add(id, { is: 'text', text: event.content });
        break;
      case 'confirmation':
        add(id, { is: 'card', id: event.actionId, token: event.confirmationToken, tool: event.toolName, card: event.card, state: 'open' });
        break;
      case 'action_result':
        // The step that led to it has said the same; the result takes its place.
        change(id, (parts) => {
          const step = parts.filter((p) => p.is === 'step').at(-1)!;
          return [...parts.filter((p) => p !== step), { is: 'result', ok: event.success, text: event.summary, tool: step.tool, input: step.input }];
        });
        break;
      case 'undoable':
        change(id, (parts) => parts.map((p) => (p === parts.filter((x) => x.is === 'result').at(-1) ? { ...p, undo: event.snapshotId } : p)));
        break;
      case 'error':
        add(id, { is: 'trouble', text: event.message });
        break;
      case 'done':
        break;
    }
  }

  async function talk(id: number, body: object) {
    running?.abort();
    const mine = running = new AbortController();
    set({ busy: true });
    try {
      await api.listen<SSEEvent>('/ai/ops', body, (event) => hear(id, event), mine.signal);
    } catch (err) {
      if (mine.signal.aborted) return;
      add(id, { is: 'trouble', text: err instanceof Error ? err.message : 'That did not work.' });
    }
    if (running === mine) set({ busy: false });
  }

  return {
    status: null,
    open: false,
    busy: false,
    turns: [],
    last: null,

    loadStatus: async () => {
      try {
        set({ status: await api.get<AskStatus>('/ai/status') });
      } catch { /* Ask stays away until the next page load. */ }
    },

    setOpen: (open) => {
      set({ open });
      if (!open || get().turns.length || !get().status || get().status!.answers === 'none') return;
      void api.get<{ last: LastChange | null }>('/ai/undo').then(({ last }) => set({ last }), () => {});
    },

    send: async (question) => {
      const { turns, decide } = get();
      if (openCard(turns)) {
        if (YES.test(question)) return decide(true);
        await decide(false);
        if (NO.test(question)) return;
      }
      const turn: Turn = { id: ++count, question, parts: [] };
      const before = history(get().turns);
      set((s) => ({ turns: [...s.turns, turn], last: null }));
      await talk(turn.id, { message: question, history: before });
    },

    decide: async (yes) => {
      const turn = get().turns.at(-1);
      const card = openCard(get().turns);
      if (!turn || !card) return;
      change(turn.id, (parts) => parts.map((p) => (p === card ? { ...card, state: yes ? 'yes' : 'no' } : p)));
      if (yes) await talk(turn.id, { message: 'yes', history: [], confirm: { actionId: card.id, confirmationToken: card.token } });
    },

    undo: async (id) => {
      const mark = (next: Partial<Extract<Part, { is: 'result' }>>) => set((s) => ({
        turns: s.turns.map((t) => ({ ...t, parts: t.parts.map((p) => (p.is === 'result' && p.undo === id ? { ...p, ...next } : p)) })),
      }));
      mark({ undone: 'busy', note: undefined });
      try {
        const { stays } = await api.post<{ stays: number }>('/ai/undo', { id });
        mark({ undone: 'yes', note: stays ? `${stays} delivered in the meantime` : undefined });
        set((s) => ({ last: s.last?.id === id ? null : s.last }));
      } catch (err) {
        mark({ undone: undefined, note: err instanceof Error ? err.message : 'That did not work.' });
        set((s) => ({ last: s.last?.id === id ? null : s.last }));
      }
    },

    clear: () => {
      running?.abort();
      running = null;
      set({ turns: [], busy: false, last: null });
    },
  };
});
