import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

const captureException = vi.fn();
vi.mock('@sentry/nextjs', () => ({
  captureException: (...args: unknown[]) => captureException(...args),
}));

const { handleError, HttpError } = await import('@/lib/server/http');

describe('lib/server/http handleError', () => {
  it('returns an HttpError with its own status, message and details', async () => {
    const res = handleError(new HttpError(403, 'Admin access required'), 'GET /x');
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'Admin access required' });
    expect(captureException).not.toHaveBeenCalled();
  });

  it('maps a ZodError to 400 with flattened details', async () => {
    const parsed = z.object({ name: z.string() }).safeParse({});
    const res = handleError(parsed.error, 'POST /x');
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe('Invalid request');
    expect(body.details.fieldErrors.name).toBeDefined();
  });

  it('maps a malformed JSON body and a Mongoose CastError to 400', async () => {
    expect(handleError(new SyntaxError('Unexpected token'), 'POST /x').status).toBe(400);
    const cast = Object.assign(new Error('Cast to ObjectId failed for value "abc"'), {
      name: 'CastError',
    });
    const res = handleError(cast, 'GET /x/abc');
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Invalid identifier' });
  });

  it('maps a MongoDB duplicate-key error to 409 without leaking the index name', async () => {
    const dup = Object.assign(new Error('E11000 duplicate key error collection: reviews'), {
      name: 'MongoServerError',
      code: 11000,
    });
    const res = handleError(dup, 'POST /x');
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'Resource already exists' });
  });

  it('maps a Mongoose ValidationError to 400 with per-field messages', async () => {
    const err = Object.assign(new Error('Settings validation failed'), {
      name: 'ValidationError',
      errors: { shopName: { message: 'Shop name is required' } },
    });
    const res = handleError(err, 'PUT /x');
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: 'Validation failed',
      details: { shopName: 'Shop name is required' },
    });
  });

  it('hides unexpected errors behind a generic 500 with a correlation id sent to Sentry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = handleError(new Error('MongoServerError: E11000 dup key users.email'), 'POST /x');
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toEqual({ error: 'Internal server error', correlationId: expect.any(String) });
    expect(JSON.stringify(body)).not.toContain('E11000');
    expect(captureException).toHaveBeenCalledWith(expect.any(Error), {
      tags: { correlationId: body.correlationId, route: 'POST /x' },
    });
  });
});
