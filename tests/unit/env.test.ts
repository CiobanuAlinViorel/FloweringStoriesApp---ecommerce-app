import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAppUrl, getEnv, resetEnvCache } from '@/lib/env';

const REQUIRED = {
  MONGO_URI: 'mongodb://localhost:27017/test',
  NEXTAUTH_SECRET: 'secret',
  STRIPE_SECRET_KEY: 'sk_test_x',
  STRIPE_WEBHOOK_SECRET: 'whsec_x',
};

describe('lib/env', () => {
  beforeEach(() => {
    resetEnvCache();
    for (const [k, v] of Object.entries(REQUIRED)) vi.stubEnv(k, v);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    resetEnvCache();
  });

  it('parses a valid env and strips the trailing slash from APP_URL', () => {
    vi.stubEnv('APP_URL', 'https://shop.example.com/');
    expect(getEnv().APP_URL).toBe('https://shop.example.com');
    expect(getAppUrl()).toBe('https://shop.example.com');
  });

  it('defaults APP_URL to localhost outside production', () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('APP_URL', '');
    expect(getAppUrl()).toBe('http://localhost:3000');
  });

  it('requires APP_URL in production', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('APP_URL', '');
    expect(() => getAppUrl()).toThrow(/APP_URL/);
    expect(() => getEnv()).toThrow(/APP_URL/);
  });

  it('rejects an APP_URL without a protocol (e.g. a raw VERCEL_URL)', () => {
    vi.stubEnv('APP_URL', 'my-app.vercel.app');
    expect(() => getAppUrl()).toThrow(/APP_URL/);
  });

  it('lists every missing required variable', () => {
    vi.stubEnv('MONGO_URI', '');
    vi.stubEnv('STRIPE_SECRET_KEY', '');
    expect(() => getEnv()).toThrow(/MONGO_URI[\s\S]*STRIPE_SECRET_KEY/);
  });

  it('importing lib/mongodb does not throw when MONGO_URI is missing', async () => {
    vi.stubEnv('MONGO_URI', '');
    vi.resetModules();
    const mod = await import('@/lib/mongodb');
    await expect(mod.default()).rejects.toThrow(/MONGO_URI/);
  });
});
