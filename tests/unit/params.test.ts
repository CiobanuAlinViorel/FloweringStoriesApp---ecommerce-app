import { describe, expect, it, vi } from 'vitest';

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

const { idParam, parseObjectId } = await import('@/lib/server/params');
const { HttpError } = await import('@/lib/server/http');
const { resetTokenSchema } = await import('@/lib/validators/objectIdSchema');

describe('lib/server/params', () => {
  it('accepts a 24-char hex ObjectId', async () => {
    expect(await idParam(Promise.resolve({ id: '64b7f0c2a1b2c3d4e5f60718' }))).toBe(
      '64b7f0c2a1b2c3d4e5f60718',
    );
  });

  it.each([
    ['too short', 'abc'],
    ['non-hex', 'zzzzzzzzzzzzzzzzzzzzzzzz'],
    ['operator object', { $ne: null }],
    ['undefined', undefined],
  ])('rejects %s with a 400 HttpError', (_label, value) => {
    let caught: unknown;
    try {
      parseObjectId(value);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(HttpError);
    expect((caught as InstanceType<typeof HttpError>).status).toBe(400);
  });
});

describe('resetTokenSchema', () => {
  it('accepts exactly 64 lowercase hex chars', () => {
    expect(resetTokenSchema.safeParse('0f'.repeat(32)).success).toBe(true);
  });

  it.each([
    ['short', 'ab'],
    ['uppercase', 'AB'.repeat(32)],
    ['object', { $ne: null }],
  ])('rejects %s', (_label, value) => {
    expect(resetTokenSchema.safeParse(value).success).toBe(false);
  });
});
