import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ZodError } from 'zod';
import { HttpError } from '../lib/errors.js';

/** By name: the schemas of the shared package throw the ZodError of another copy of zod, which `instanceof` misses. */
function isZodError(error: unknown): error is ZodError {
  return error instanceof Error && error.name === 'ZodError' && Array.isArray((error as ZodError).issues);
}

export function answerError(error: unknown, request: FastifyRequest, reply: FastifyReply) {
  if (isZodError(error)) {
    return reply.status(400).send({
      statusCode: 400,
      error: 'Validation Error',
      message: error.issues.map((e) => (e.path.length ? `${e.path.join('.')}: ${e.message}` : e.message)).join('; '),
    });
  }
  if (error instanceof HttpError) {
    return reply.status(error.statusCode).send({
      statusCode: error.statusCode,
      error: error.constructor.name,
      message: error.message,
    });
  }
  // @fastify/sensible and Fastify-native 4xx errors — pass through with sanitized shape
  const err = error as { statusCode?: unknown; name?: string; message?: string };
  if (typeof err.statusCode === 'number' && err.statusCode < 500) {
    return reply.status(err.statusCode).send({
      statusCode: err.statusCode,
      error: err.name === 'FastifyError' ? 'Bad Request' : (err.name || 'Error'),
      message: err.message,
    });
  }
  // Everything else (DB errors, unexpected throws) — log and return generic 500
  request.log.error(error);
  return reply.status(500).send({
    statusCode: 500,
    error: 'Internal Server Error',
    message: 'An internal error occurred. Please try again later.',
  });
}
