import * as Sentry from '@sentry/nextjs';

Sentry.init({
  dsn: 'https://5cf5822c84169d955776b600072f50cd@o4509442530607104.ingest.de.sentry.io/4509442532048976',
  integrations: [Sentry.replayIntegration()],
  tunnel: true,
  tracesSampleRate: 1,
  replaysSessionSampleRate: 0.1,
  replaysOnErrorSampleRate: 1.0,
  debug: false,
});

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
