// Email + password check behind the NextAuth Credentials provider (audit SEC-10).
//
// - Every failure (missing fields, unknown email, OAuth-only account, wrong password, disabled
//   account) gives the same message, and an unknown email still costs one bcrypt comparison,
//   so neither the text nor the timing reveals whether an account exists.
// - All attempts count against the IP; only failed attempts count against the account, so a
//   user signing in normally is never locked out by their own logins.
import bcrypt from 'bcryptjs';
import connectToDatabase from '@/lib/mongodb';
import User from '@/lib/models/User';
import { SIGN_IN_INVALID, SIGN_IN_RATE_LIMITED } from '@/lib/authMessages';
import { clientIp, emailKey, hitRateLimit, peekRateLimit } from '@/lib/server/rateLimit';

export interface SignedInUser {
  id: string;
  email: string;
  name: string;
  role: 'user' | 'admin';
}

type HeaderSource = Parameters<typeof clientIp>[0];

// Compared against when the account doesn't exist, so the response takes as long as a real
// check. Cost 12 matches the hashes written at registration / password reset.
let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= bcrypt.hash('no-such-account', 12));

const MAX_PASSWORD_LENGTH = 200; // bcrypt only reads 72 bytes; don't hash megabytes

export async function verifyCredentials(
  credentials: Record<string, unknown> | undefined,
  headers: HeaderSource,
): Promise<SignedInUser> {
  const email = typeof credentials?.email === 'string' ? credentials.email.trim() : '';
  const password = typeof credentials?.password === 'string' ? credentials.password : '';
  const accountKey = emailKey(email);

  const [ipCheck, accountCheck] = await Promise.all([
    hitRateLimit('signInIp', clientIp(headers)),
    peekRateLimit('signInEmail', accountKey),
  ]);
  if (!ipCheck.success || !accountCheck.success) throw new Error(SIGN_IN_RATE_LIMITED);

  const fail = async (): Promise<never> => {
    await hitRateLimit('signInEmail', accountKey);
    throw new Error(SIGN_IN_INVALID);
  };

  if (!email || !password || password.length > MAX_PASSWORD_LENGTH) return fail();

  await connectToDatabase();
  // Case-insensitive exact match: works for accounts stored with any letter case.
  const user = await User.findOne({ email }).collation({ locale: 'en', strength: 2 }).lean<{
    _id: { toString(): string };
    email: string;
    password?: string;
    firstName?: string;
    lastName?: string;
    role?: 'user' | 'admin';
    isActive?: boolean;
  }>();

  const passwordMatches = await bcrypt.compare(password, user?.password || (await getDummyHash()));
  if (!user || !user.password || !passwordMatches || user.isActive === false) return fail();

  return {
    id: user._id.toString(),
    email: user.email,
    name: `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.email,
    role: user.role || 'user',
  };
}
