import type { z } from 'zod';
import type { AskCard, ToolRiskLevel, NLOpsRole } from '@homer-io/shared';
import type { Shop } from '../words.js';

/**
 * One thing that can be looked up or done from words. Whoever answers, a model
 * or the prepared sentences, calls these and nothing else.
 *
 * The caller's input is not to be trusted, also not a model's: the registry
 * (`tools/index.ts`) parses it with `zodSchema` before `execute` or `preview`
 * see it. Results go back to the caller and from there to people, so they hold
 * the words and times of the shop's day, not columns.
 */
export interface NLOpsTool<TInput = unknown, TResult = unknown> {
  name: string;
  description: string;
  /** JSON Schema handed to the model. */
  inputSchema: Record<string, unknown>;
  zodSchema: z.ZodType<TInput>;
  /** Anything but `read` waits for a yes. */
  riskLevel: ToolRiskLevel;
  requiredRole: NLOpsRole;
  /** What it changes can be taken back for a while (see `undo.ts`). */
  undoable?: boolean;
  /** What goes on while it runs, as people say it: "Looking up Theo". */
  doing: (input: TInput) => string;
  /** What it did, from what really happened: "Looked up Theo". */
  did: (result: TResult, input: TInput) => string;
  execute: (input: TInput, ctx: ToolContext) => Promise<TResult>;
  /** The question before a change. Throws when there is nothing to change; the message says why. */
  preview?: (input: TInput, ctx: ToolContext) => Promise<AskCard>;
}

/**
 * Every query of a tool filters by `ctx.tenantId`, directly or through a
 * service: one loop serves all workspaces.
 */
export interface ToolContext extends Shop {
  tenantId: string;
  userId: string;
  userRole: string;
}

/**
 * Structured error produced when LLM-provided tool input fails Zod validation or
 * exceeds the size cap. The agent loop surfaces this back to the model (with
 * `is_error: true`) so it can retry with a corrected payload rather than crashing.
 */
export interface ToolInputError {
  error: 'invalid_input' | 'input_too_large';
  message: string;
  details?: Array<{ path: string; message: string }>;
}
