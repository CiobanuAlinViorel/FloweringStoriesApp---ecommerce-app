// Audit SEC-10: one generic sign-in error, and rate limits on sign-in, registration and
// forgot-password.
import bcrypt from 'bcryptjs';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

const { default: User } = await import('@/lib/models/User');
const { verifyCredentials } = await import('@/lib/server/credentials');
const { SIGN_IN_INVALID, SIGN_IN_RATE_LIMITED } = await import('@/lib/authMessages');
const { RATE_LIMITS, memoryBackend, setRateLimitBackend } = await import('@/lib/server/rateLimit');
const { POST: forgotPassword } = await import('@/app/api/auth/forgot-password/route');
const { POST: register } = await import('@/app/api/user/route');

const PASSWORD = 'Correct-Horse-1';

async function createUser(extra: Record<string, unknown> = {}) {
  return User.create({
    email: 'ana@example.com',
    password: await bcrypt.hash(PASSWORD, 4),
    firstName: 'Ana',
    lastName: 'Pop',
    ...extra,
  });
}

let ipCounter = 0;
const freshIp = () => ({ 'x-forwarded-for': `10.0.0.${++ipCounter}` });

async function failureMessage(credentials: Record<string, unknown>, headers = freshIp()) {
  return verifyCredentials(credentials, headers).then(
    () => 'signed in',
    (e: Error) => e.message,
  );
}

beforeEach(() => setRateLimitBackend(memoryBackend()));

describe('verifyCredentials: one generic error', () => {
  it('signs in with the right password (email matched case-insensitively)', async () => {
    await createUser();
    const user = await verifyCredentials(
      { email: ' ANA@example.com ', password: PASSWORD },
      freshIp(),
    );
    expect(user).toMatchObject({ email: 'ana@example.com', name: 'Ana Pop', role: 'user' });
  });

  it.each([
    ['unknown email', { email: 'nobody@example.com', password: PASSWORD }],
    ['wrong password', { email: 'ana@example.com', password: 'wrong-password' }],
    ['missing password', { email: 'ana@example.com' }],
    ['missing email', { password: PASSWORD }],
    ['operator injection', { email: { $ne: null }, password: PASSWORD }],
  ])('%s -> "%s"', async (_label, credentials) => {
    await createUser();
    expect(await failureMessage(credentials)).toBe(SIGN_IN_INVALID);
  });

  it('an OAuth-only account (no password) gives the same error', async () => {
    await createUser({ password: undefined });
    expect(await failureMessage({ email: 'ana@example.com', password: PASSWORD })).toBe(
      SIGN_IN_INVALID,
    );
  });

  it('a disabled account gives the same error, even with the right password', async () => {
    await createUser({ isActive: false });
    expect(await failureMessage({ email: 'ana@example.com', password: PASSWORD })).toBe(
      SIGN_IN_INVALID,
    );
  });
});

describe('verifyCredentials: rate limits', () => {
  it('locks an account after too many failures, from any IP, even with the right password', async () => {
    await createUser();
    for (let i = 0; i < RATE_LIMITS.signInEmail.limit; i++) {
      expect(await failureMessage({ email: 'ana@example.com', password: 'nope' })).toBe(
        SIGN_IN_INVALID,
      );
    }
    expect(await failureMessage({ email: 'ana@example.com', password: PASSWORD })).toBe(
      SIGN_IN_RATE_LIMITED,
    );
  });

  it('applies the account lock to unknown emails too (so it reveals nothing)', async () => {
    for (let i = 0; i < RATE_LIMITS.signInEmail.limit; i++) {
      await failureMessage({ email: 'ghost@example.com', password: 'x' });
    }
    expect(await failureMessage({ email: 'ghost@example.com', password: 'x' })).toBe(
      SIGN_IN_RATE_LIMITED,
    );
  });

  it('successful sign-ins do not count against the account', async () => {
    await createUser();
    for (let i = 0; i < RATE_LIMITS.signInEmail.limit + 2; i++) {
      expect(await failureMessage({ email: 'ana@example.com', password: PASSWORD })).toBe(
        'signed in',
      );
    }
  });

  it('limits all attempts from one IP across different accounts', async () => {
    const ip = { 'x-forwarded-for': '203.0.113.7' };
    for (let i = 0; i < RATE_LIMITS.signInIp.limit; i++) {
      await failureMessage({ email: `user${i}@example.com`, password: 'x' }, ip);
    }
    expect(await failureMessage({ email: 'another@example.com', password: 'x' }, ip)).toBe(
      SIGN_IN_RATE_LIMITED,
    );
  });
});

describe('route limits', () => {
  function post(
    handler: (req: NextRequest) => Promise<Response>,
    url: string,
    body: unknown,
    ip: string,
  ) {
    return handler(
      new NextRequest(url, {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'x-forwarded-for': ip },
      }),
    );
  }

  it('forgot-password: per email, across IPs, and the same reply whether or not the account exists', async () => {
    const send = (ip: string) =>
      post(
        forgotPassword,
        'http://localhost/api/auth/forgot-password',
        { email: 'ghost@example.com' },
        ip,
      );
    for (let i = 0; i < RATE_LIMITS.forgotPasswordEmail.limit; i++) {
      const res = await send(`198.51.100.${i}`);
      expect(res.status).toBe(200);
      expect((await res.json()).message).toMatch(/if an account with that email exists/i);
    }
    const blocked = await send('198.51.100.99');
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBeTruthy();
  });

  it('registration: per IP', async () => {
    const ip = '192.0.2.10';
    for (let i = 0; i < RATE_LIMITS.register.limit; i++) {
      // Invalid body on purpose: the limit is counted before validation.
      expect((await post(register, 'http://localhost/api/user', {}, ip)).status).toBe(400);
    }
    expect((await post(register, 'http://localhost/api/user', {}, ip)).status).toBe(429);
  });
});
