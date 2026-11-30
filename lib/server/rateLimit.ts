// Shared rate limiting (audit SEC-10).
//
// With UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN set, counters live in Upstash Redis
// (Vercel KV), so every serverless instance shares them. Without them (local dev, tests) an
// in-memory limiter is used; that one is per-process, so production warns once if it's active.
import { createHash } from 'node:crypto';
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';
import { NextResponse } from 'next/server';

type Unit = 's' | 'm' | 'h';
type Window = `${number} ${Unit}`;

const UNIT_MS: Record<Unit, number> = { s: 1000, m: 60_000, h: 3_600_000 };

/** Every limit in the app, in one place. `limit` requests per sliding `window`. */
export const RATE_LIMITS = {
  // Sign-in: all attempts per IP; only failed attempts per account.
  signInIp: { limit: 20, window: '15 m' },
  signInEmail: { limit: 5, window: '15 m' },
  register: { limit: 5, window: '1 h' },
  // Forgot password also limits per email so nobody's inbox can be flooded.
  forgotPasswordIp: { limit: 5, window: '15 m' },
  forgotPasswordEmail: { limit: 3, window: '1 h' },
  resetPassword: { limit: 10, window: '15 m' },
  // Placing orders and starting payments (stock is taken at order time).
  checkout: { limit: 20, window: '10 m' },
  adminSettingsUpdate: { limit: 20, window: '1 h' },
} as const satisfies Record<string, { limit: number; window: Window }>;

export type RateLimitName = keyof typeof RATE_LIMITS;

export interface RateLimitResult {
  success: boolean;
  /** Epoch ms when the window frees up again. */
  reset: number;
}

interface Backend {
  /** Counts one request and says whether it is allowed. */
  hit(name: RateLimitName, key: string): Promise<RateLimitResult>;
  /** Says whether the key is already over the limit, without counting a request. */
  peek(name: RateLimitName, key: string): Promise<RateLimitResult>;
}

// ---------------------------------------------------------------------------------------------
// Upstash backend
// ---------------------------------------------------------------------------------------------

function upstashBackend(redis: Redis): Backend {
  const limiters = new Map<RateLimitName, Ratelimit>();
  const limiter = (name: RateLimitName) => {
    let l = limiters.get(name);
    if (!l) {
      const { limit, window } = RATE_LIMITS[name];
      l = new Ratelimit({
        redis,
        limiter: Ratelimit.slidingWindow(limit, window),
        prefix: `fs:rl:${name}`,
      });
      limiters.set(name, l);
    }
    return l;
  };
  return {
    async hit(name, key) {
      const { success, reset } = await limiter(name).limit(key);
      return { success, reset };
    },
    async peek(name, key) {
      const { remaining, reset } = await limiter(name).getRemaining(key);
      return { success: remaining > 0, reset };
    },
  };
}

// ---------------------------------------------------------------------------------------------
// In-memory fallback (fixed window, expired entries are swept)
// ---------------------------------------------------------------------------------------------

function windowMs(window: Window): number {
  const [amount, unit] = window.split(' ') as [string, Unit];
  return Number(amount) * UNIT_MS[unit];
}

export function memoryBackend(): Backend & { clear(): void } {
  const buckets = new Map<string, { count: number; reset: number }>();
  let lastSweep = 0;

  const bucket = (name: RateLimitName, key: string, now: number) => {
    if (now - lastSweep > 60_000) {
      for (const [k, b] of buckets) if (b.reset <= now) buckets.delete(k);
      lastSweep = now;
    }
    const id = `${name}:${key}`;
    let b = buckets.get(id);
    if (!b || b.reset <= now) {
      b = { count: 0, reset: now + windowMs(RATE_LIMITS[name].window) };
      buckets.set(id, b);
    }
    return b;
  };

  return {
    async hit(name, key) {
      const b = bucket(name, key, Date.now());
      b.count++;
      return { success: b.count <= RATE_LIMITS[name].limit, reset: b.reset };
    },
    async peek(name, key) {
      const b = bucket(name, key, Date.now());
      return { success: b.count < RATE_LIMITS[name].limit, reset: b.reset };
    },
    clear() {
      buckets.clear();
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Backend selection
// ---------------------------------------------------------------------------------------------

let backend: Backend | undefined;
let backendIsShared = false;

function getBackend(): Backend {
  if (backend) return backend;
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) {
    backend = upstashBackend(new Redis({ url, token }));
    backendIsShared = true;
  } else {
    if (process.env.NODE_ENV === 'production') {
      console.warn(
        '[rate-limit] UPSTASH_REDIS_REST_URL/TOKEN not set: using a per-instance in-memory ' +
          'limiter. Limits are not shared between serverless instances.',
      );
    }
    backend = memoryBackend();
  }
  return backend;
}

/** Test helper: use a given backend (or reset to auto-detection with `undefined`). */
export function setRateLimitBackend(b: Backend | undefined): void {
  backend = b;
  backendIsShared = false;
}

export function rateLimitIsShared(): boolean {
  getBackend();
  return backendIsShared;
}

// A limiter outage must not take sign-in or checkout down: log it and let the request through.
async function safely(
  op: () => Promise<RateLimitResult>,
  name: RateLimitName,
): Promise<RateLimitResult> {
  try {
    return await op();
  } catch (error) {
    console.error(`[rate-limit] ${name} check failed, allowing the request:`, error);
    return { success: true, reset: Date.now() };
  }
}

/** Counts one request against `name` for `key`. */
export function hitRateLimit(name: RateLimitName, key: string): Promise<RateLimitResult> {
  return safely(() => getBackend().hit(name, key), name);
}

/** Whether `key` is already blocked for `name`, without counting this request. */
export function peekRateLimit(name: RateLimitName, key: string): Promise<RateLimitResult> {
  return safely(() => getBackend().peek(name, key), name);
}

/** Counts the request against every [name, key] pair; returns the first block, if any. */
export async function hitRateLimits(checks: [RateLimitName, string][]): Promise<RateLimitResult> {
  const results = await Promise.all(checks.map(([name, key]) => hitRateLimit(name, key)));
  return results.find((r) => !r.success) ?? { success: true, reset: Date.now() };
}

// ---------------------------------------------------------------------------------------------
// Keys and responses
// ---------------------------------------------------------------------------------------------

type HeaderSource = Headers | Record<string, string | string[] | undefined> | undefined;

function header(headers: HeaderSource, name: string): string | undefined {
  if (!headers) return undefined;
  if (headers instanceof Headers) return headers.get(name) ?? undefined;
  const value = headers[name] ?? headers[name.toLowerCase()];
  return Array.isArray(value) ? value[0] : value;
}

/**
 * The client IP. On Vercel, `x-vercel-forwarded-for` / `x-real-ip` / `x-forwarded-for` are
 * set by the platform from the real connection (a client-sent value is overwritten), so they
 * can be trusted there. Behind another proxy, make sure it overwrites these headers too.
 */
export function clientIp(headers: HeaderSource): string {
  const raw =
    header(headers, 'x-vercel-forwarded-for') ??
    header(headers, 'x-real-ip') ??
    header(headers, 'x-forwarded-for');
  const ip = raw?.split(',')[0]?.trim();
  return ip || 'unknown';
}

/** Email as a limiter key: normalised and hashed, so no address is stored in Redis. */
export function emailKey(email: unknown): string {
  const normalised = typeof email === 'string' ? email.trim().toLowerCase() : '';
  return createHash('sha256').update(normalised).digest('hex').slice(0, 32);
}

/** 429 with a Retry-After header. */
export function tooManyRequests(
  result: RateLimitResult,
  message = 'Too many attempts. Please try again later.',
) {
  const retryAfter = Math.max(1, Math.ceil((result.reset - Date.now()) / 1000));
  return NextResponse.json(
    { error: message, message, retryAfter },
    { status: 429, headers: { 'Retry-After': String(retryAfter) } },
  );
}
