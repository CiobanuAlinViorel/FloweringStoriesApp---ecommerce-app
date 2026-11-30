import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  RATE_LIMITS,
  clientIp,
  emailKey,
  hitRateLimit,
  hitRateLimits,
  memoryBackend,
  peekRateLimit,
  rateLimitIsShared,
  setRateLimitBackend,
  tooManyRequests,
} from '@/lib/server/rateLimit';

describe('lib/server/rateLimit (in-memory backend)', () => {
  beforeEach(() => setRateLimitBackend(memoryBackend()));
  afterEach(() => {
    setRateLimitBackend(undefined);
    vi.useRealTimers();
  });

  it('allows `limit` hits per window, then blocks until the window resets', async () => {
    vi.useFakeTimers();
    const { limit } = RATE_LIMITS.register;
    for (let i = 0; i < limit; i++) {
      expect((await hitRateLimit('register', '1.2.3.4')).success).toBe(true);
    }
    const blocked = await hitRateLimit('register', '1.2.3.4');
    expect(blocked.success).toBe(false);

    vi.setSystemTime(blocked.reset + 1);
    expect((await hitRateLimit('register', '1.2.3.4')).success).toBe(true);
  });

  it('keeps separate counters per key and per limit', async () => {
    for (let i = 0; i < RATE_LIMITS.register.limit; i++) await hitRateLimit('register', 'a');
    expect((await hitRateLimit('register', 'a')).success).toBe(false);
    expect((await hitRateLimit('register', 'b')).success).toBe(true);
    expect((await hitRateLimit('checkout', 'a')).success).toBe(true);
  });

  it('peek reports a block without counting a request', async () => {
    for (let i = 0; i < 10; i++)
      expect((await peekRateLimit('signInEmail', 'x')).success).toBe(true);
    for (let i = 0; i < RATE_LIMITS.signInEmail.limit; i++) await hitRateLimit('signInEmail', 'x');
    expect((await peekRateLimit('signInEmail', 'x')).success).toBe(false);
  });

  it('hitRateLimits blocks when any of the checks is over its limit', async () => {
    for (let i = 0; i < RATE_LIMITS.forgotPasswordEmail.limit; i++) {
      await hitRateLimit('forgotPasswordEmail', 'victim');
    }
    const result = await hitRateLimits([
      ['forgotPasswordIp', 'fresh-ip'],
      ['forgotPasswordEmail', 'victim'],
    ]);
    expect(result.success).toBe(false);
  });

  it('lets requests through if the limiter itself fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    setRateLimitBackend({
      hit: () => Promise.reject(new Error('redis down')),
      peek: () => Promise.reject(new Error('redis down')),
    });
    expect((await hitRateLimit('checkout', 'ip')).success).toBe(true);
  });
});

describe('backend selection', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    setRateLimitBackend(undefined);
  });

  it('uses Upstash when both env vars are set, memory otherwise', () => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '');
    setRateLimitBackend(undefined);
    expect(rateLimitIsShared()).toBe(false);

    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://example.upstash.io');
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'token');
    setRateLimitBackend(undefined);
    expect(rateLimitIsShared()).toBe(true);
  });
});

describe('keys and responses', () => {
  it('clientIp prefers the platform headers and takes the first forwarded address', () => {
    expect(clientIp(new Headers({ 'x-forwarded-for': '1.1.1.1, 10.0.0.1' }))).toBe('1.1.1.1');
    expect(
      clientIp(new Headers({ 'x-vercel-forwarded-for': '2.2.2.2', 'x-forwarded-for': '9.9.9.9' })),
    ).toBe('2.2.2.2');
    expect(clientIp({ 'x-real-ip': '3.3.3.3' })).toBe('3.3.3.3');
    expect(clientIp(undefined)).toBe('unknown');
  });

  it('emailKey normalises and hashes the address', () => {
    expect(emailKey(' Ana@Example.com ')).toBe(emailKey('ana@example.com'));
    expect(emailKey('ana@example.com')).not.toContain('ana');
    expect(emailKey(undefined)).toBe(emailKey(''));
  });

  it('tooManyRequests is a 429 with Retry-After', async () => {
    const res = tooManyRequests({ success: false, reset: Date.now() + 30_000 });
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(25);
    expect((await res.json()).error).toMatch(/too many/i);
  });
});
