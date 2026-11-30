// Shared HTTP helpers for Route Handlers (audit SEC-15).
//
// Route handlers wrap their body in try/catch and return `handleError(error, '<context>')`.
// Expected failures are thrown as `HttpError` (auth guards do this) and are returned with
// their own status and message. Anything else is logged to Sentry and the client only gets
// a generic message plus a correlation id that links it to the Sentry event.
import { randomUUID } from 'node:crypto';
import * as Sentry from '@sentry/nextjs';
import { NextResponse } from 'next/server';
import { ZodError, z } from 'zod';

export class HttpError extends Error {
  readonly status: number;
  readonly details?: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.details = details;
  }
}

export function jsonError(status: number, message: string, details?: unknown) {
  return NextResponse.json(
    details === undefined ? { error: message } : { error: message, details },
    { status },
  );
}

function errorName(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'name' in error
    ? String((error as { name: unknown }).name)
    : undefined;
}

/**
 * Turns any thrown value into a safe JSON response.
 * `context` names the handler (e.g. 'GET /api/admin/stats') and only goes to the logs.
 */
export function handleError(error: unknown, context: string) {
  if (error instanceof HttpError) {
    return jsonError(error.status, error.message, error.details);
  }

  if (error instanceof ZodError) {
    return jsonError(400, 'Invalid request', z.flattenError(error));
  }

  // `await req.json()` on a malformed body
  if (error instanceof SyntaxError) {
    return jsonError(400, 'Invalid JSON body');
  }

  // Mongoose cannot cast a route param / body value (typically a malformed ObjectId)
  if (errorName(error) === 'CastError') {
    return jsonError(400, 'Invalid identifier');
  }

  // Unique index violation (e.g. a second review of the same product, a race on sign-up)
  if (typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000) {
    return jsonError(409, 'Resource already exists');
  }

  // Mongoose schema validation: the messages come from our own schema definitions
  if (errorName(error) === 'ValidationError' && typeof error === 'object' && error !== null) {
    const fields = (error as { errors?: Record<string, { message?: string }> }).errors ?? {};
    const details = Object.fromEntries(
      Object.entries(fields).map(([path, e]) => [path, e?.message ?? 'Invalid value']),
    );
    return jsonError(400, 'Validation failed', details);
  }

  const correlationId = randomUUID();
  Sentry.captureException(error, { tags: { correlationId, route: context } });
  console.error(`[${correlationId}] ${context} failed:`, error);

  return NextResponse.json({ error: 'Internal server error', correlationId }, { status: 500 });
}
