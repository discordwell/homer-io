import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { paginationSchema } from '@homer-io/shared';
import { answerError } from '../plugins/errors.js';

describe('a request that does not fit the schema', () => {
  // GET /orders?limit=200 answered 500, which emptied the dispatch board.
  it('answers 400 and says what is wrong', async () => {
    const app = Fastify();
    app.setErrorHandler(answerError);
    app.get('/orders', async (request) => paginationSchema.parse(request.query));
    const res = await app.inject('/orders?limit=200');
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toBe('limit: Number must be less than or equal to 100');
  });
});
