import * as Sentry from '@sentry/nextjs';

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    // Validate env once at server start: fail fast with a readable error.
    const { getEnv } = await import('./lib/env');
    const env = getEnv();
    // next-auth v4 reads NEXTAUTH_URL internally; derive it from APP_URL.
    process.env.NEXTAUTH_URL ??= env.APP_URL;

    await import('./sentry.server.config');
  }

  if (process.env.NEXT_RUNTIME === 'edge') {
    await import('./sentry.edge.config');
  }
}

export const onRequestError = Sentry.captureRequestError;
