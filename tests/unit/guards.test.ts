import { beforeEach, describe, expect, it, vi } from 'vitest';

const getServerSession = vi.fn();
vi.mock('next-auth', () => ({
  getServerSession: (...args: unknown[]) => getServerSession(...args),
}));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

const { requireUser, requireAdmin, requireSelfOrAdmin, getOptionalSession } =
  await import('@/lib/server/auth/guards');
const { HttpError } = await import('@/lib/server/http');

const user = { user: { id: 'u1', role: 'user' } };
const admin = { user: { id: 'a1', role: 'admin' } };

async function rejectStatus(p: Promise<unknown>) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(HttpError);
  return (err as InstanceType<typeof HttpError>).status;
}

describe('lib/server/auth/guards', () => {
  beforeEach(() => getServerSession.mockReset());

  it('getOptionalSession returns null for anonymous visitors and sessions without an id', async () => {
    getServerSession.mockResolvedValueOnce(null);
    expect(await getOptionalSession()).toBeNull();
    getServerSession.mockResolvedValueOnce({ user: { email: 'x@y.z' } });
    expect(await getOptionalSession()).toBeNull();
  });

  it('requireUser: 401 when anonymous, session when signed in', async () => {
    getServerSession.mockResolvedValueOnce(null);
    expect(await rejectStatus(requireUser())).toBe(401);
    getServerSession.mockResolvedValueOnce(user);
    expect(await requireUser()).toBe(user);
  });

  it('requireAdmin: 401 anonymous, 403 regular user, session for admin', async () => {
    getServerSession.mockResolvedValueOnce(null);
    expect(await rejectStatus(requireAdmin())).toBe(401);
    getServerSession.mockResolvedValueOnce(user);
    expect(await rejectStatus(requireAdmin())).toBe(403);
    getServerSession.mockResolvedValueOnce(admin);
    expect(await requireAdmin()).toBe(admin);
  });

  it('requireSelfOrAdmin: owner and admin pass, other users get 403', async () => {
    getServerSession.mockResolvedValueOnce(user);
    expect(await requireSelfOrAdmin('u1')).toBe(user);
    getServerSession.mockResolvedValueOnce(user);
    expect(await rejectStatus(requireSelfOrAdmin('someone-else'))).toBe(403);
    getServerSession.mockResolvedValueOnce(user);
    expect(await rejectStatus(requireSelfOrAdmin(null))).toBe(403);
    getServerSession.mockResolvedValueOnce(admin);
    expect(await requireSelfOrAdmin('u1')).toBe(admin);
  });
});
