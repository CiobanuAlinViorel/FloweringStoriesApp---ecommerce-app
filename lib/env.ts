// Server-side environment, validated with zod.
// Parsing is lazy (first call to getEnv / getAppUrl), so importing this module
// never throws. instrumentation.ts calls getEnv() at server start so a bad
// config fails fast with one readable error.
import { z } from 'zod';

const DEFAULT_APP_URL = 'http://localhost:3000';

const optional = z.string().trim().min(1).optional();

// The one public base URL of the app (no trailing slash). Replaces
// BASE_URL / NEXT_PUBLIC_BASE_URL / NEXTAUTH_URL / VERCEL_URL.
const appUrlSchema = z.url({ protocol: /^https?$/ }).transform((url) => url.replace(/\/+$/, ''));

// APP_URL is required in production; locally it defaults to localhost.
// NODE_ENV is read at parse time (not import time) so tests can stub it.
function appUrlField() {
  return process.env.NODE_ENV === 'production'
    ? appUrlSchema
    : appUrlSchema.default(DEFAULT_APP_URL);
}

const buildServerSchema = () =>
  z.object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

    APP_URL: appUrlField(),

    MONGO_URI: z.string().trim().min(1, 'MONGO_URI is required'),

    NEXTAUTH_SECRET: z.string().trim().min(1, 'NEXTAUTH_SECRET is required'),
    GOOGLE_CLIENT_ID: optional,
    GOOGLE_CLIENT_SECRET: optional,
    FACEBOOK_CLIENT_ID: optional,
    FACEBOOK_CLIENT_SECRET: optional,

    STRIPE_SECRET_KEY: z.string().trim().min(1, 'STRIPE_SECRET_KEY is required'),
    STRIPE_WEBHOOK_SECRET: z.string().trim().min(1, 'STRIPE_WEBHOOK_SECRET is required'),
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: optional,

    NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME: optional,
    // Server-only: signed admin uploads and image deletion (lib/server/cloudinary.ts)
    CLOUDINARY_API_KEY: optional,
    CLOUDINARY_API_SECRET: optional,

    EMAIL_HOST: optional,
    EMAIL_USER: optional,
    EMAIL_PASS: optional,
    EMAIL_FROM: optional,

    // Shared rate limiting (lib/server/rateLimit.ts). Without them a per-instance in-memory
    // limiter is used, which is fine locally but not shared between serverless instances.
    UPSTASH_REDIS_REST_URL: z.url({ protocol: /^https$/ }).optional(),
    UPSTASH_REDIS_REST_TOKEN: optional,

    SENTRY_AUTH_TOKEN: optional,
    NEXT_PUBLIC_SENTRY_DSN: optional,
  });

export type Env = z.infer<ReturnType<typeof buildServerSchema>>;

// Treat empty strings ("KEY=" in .env) as unset so defaults/optional apply.
function readProcessEnv(): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(process.env)) {
    out[key] = value === '' ? undefined : value;
  }
  return out;
}

function formatIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('\n');
}

let cachedEnv: Env | undefined;

/** Validated server env. Throws a readable error if the config is invalid. */
export function getEnv(): Env {
  if (cachedEnv) return cachedEnv;

  const parsed = buildServerSchema().safeParse(readProcessEnv());
  if (!parsed.success) {
    throw new Error(`Invalid environment variables:\n${formatIssues(parsed.error)}`);
  }

  cachedEnv = parsed.data;
  return cachedEnv;
}

/**
 * The app's public base URL (no trailing slash). Only validates APP_URL, so it
 * works even when unrelated vars are missing (e.g. in tests).
 */
export function getAppUrl(): string {
  const raw = process.env.APP_URL || undefined;
  const parsed = appUrlField().safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      `Invalid environment variables:\n${formatIssues(parsed.error).replace('(root)', 'APP_URL')}`,
    );
  }
  return parsed.data;
}

/** Test helper: forget the cached parse so a test can change process.env. */
export function resetEnvCache(): void {
  cachedEnv = undefined;
}
