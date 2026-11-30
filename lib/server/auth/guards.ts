// Session guards for Route Handlers (audit SEC-05).
//
// Each guard returns the session on success and throws an `HttpError` otherwise, so a
// handler only needs `const session = await requireAdmin();` inside its try block and
// `return handleError(error, ...)` in the catch.
import { getServerSession, type Session } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { HttpError } from '@/lib/server/http';

export type AuthedSession = Session & { user: Session['user'] & { id: string } };

/** The current session, or null for anonymous visitors (routes that also serve guests). */
export async function getOptionalSession(): Promise<AuthedSession | null> {
  const session = await getServerSession(authOptions);
  return session?.user?.id ? (session as AuthedSession) : null;
}

/** 401 unless signed in. */
export async function requireUser(): Promise<AuthedSession> {
  const session = await getOptionalSession();
  if (!session) throw new HttpError(401, 'Authentication required');
  return session;
}

/** 401 unless signed in, 403 unless the user is an admin. */
export async function requireAdmin(): Promise<AuthedSession> {
  const session = await requireUser();
  if (!isAdmin(session)) throw new HttpError(403, 'Admin access required');
  return session;
}

/** 401 unless signed in, 403 unless the user is `ownerId` or an admin. */
export async function requireSelfOrAdmin(ownerId: string | null | undefined) {
  const session = await requireUser();
  if (!isAdmin(session) && session.user.id !== ownerId) {
    throw new HttpError(403, 'Access denied');
  }
  return session;
}

export function isAdmin(session: Session | null | undefined): boolean {
  return session?.user?.role === 'admin';
}
