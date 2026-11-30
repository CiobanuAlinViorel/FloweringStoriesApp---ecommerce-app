// Sign-in error messages shared by the server (lib/server/credentials.ts) and the login page.
// One generic message for every credential failure, so the response never reveals whether an
// account exists (audit SEC-10).
export const SIGN_IN_INVALID = 'Invalid email or password';
export const SIGN_IN_RATE_LIMITED = 'Too many sign-in attempts. Please try again in a few minutes.';
