// Security headers sent with every response (audit SEC-17). Used by next.config.ts.
//
// The Content-Security-Policy only allows this site plus the services the shop uses:
// Stripe (checkout / Stripe.js), Cloudinary (images, signed uploads), Sentry (errors, replay)
// and Vercel (analytics). Everything else (other scripts, frames, plugins, form targets) is
// blocked, which limits the damage of any injected markup.
//
// Scripts keep 'unsafe-inline': Next.js inlines its bootstrap scripts, and the nonce-based
// alternative forces every page to render dynamically (no static / ISR pages).

const STRIPE = ['https://js.stripe.com', 'https://checkout.stripe.com', 'https://hooks.stripe.com'];
const CLOUDINARY_IMAGES = 'https://res.cloudinary.com';
const CLOUDINARY_API = 'https://api.cloudinary.com';
// Sentry normally goes through the same-origin tunnel (`tunnel: true`); direct ingest is the fallback.
const SENTRY = ['https://*.ingest.sentry.io', 'https://*.ingest.de.sentry.io'];
const VERCEL = ['https://va.vercel-scripts.com', 'https://vitals.vercel-insights.com'];
// NextAuth sign-in forms redirect to the OAuth provider, and form-action covers that redirect.
const OAUTH = ['https://accounts.google.com', 'https://www.facebook.com'];

export function contentSecurityPolicy({ isDev }: { isDev: boolean }): string {
  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    'script-src': [
      "'self'",
      "'unsafe-inline'",
      ...(isDev ? ["'unsafe-eval'"] : []),
      STRIPE[0],
      VERCEL[0],
    ],
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:', CLOUDINARY_IMAGES, 'https://*.stripe.com'],
    'font-src': ["'self'", 'data:'],
    'media-src': ["'self'", 'blob:', CLOUDINARY_IMAGES],
    'connect-src': [
      "'self'",
      CLOUDINARY_API,
      'https://api.stripe.com',
      ...SENTRY,
      ...VERCEL,
      ...(isDev ? ['ws:', 'wss:'] : []), // dev server hot reload
    ],
    'frame-src': STRIPE,
    'worker-src': ["'self'", 'blob:'], // Sentry Session Replay runs in a blob: worker
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'", ...OAUTH, 'https://checkout.stripe.com'],
    'frame-ancestors': ["'none'"],
    ...(isDev ? {} : { 'upgrade-insecure-requests': [] }),
  };

  return Object.entries(directives)
    .map(([name, values]) => [name, ...values].join(' '))
    .join('; ');
}

/** Browser features the shop never uses are switched off; payments only for us and Stripe. */
export const PERMISSIONS_POLICY = [
  'camera=()',
  'microphone=()',
  'geolocation=()',
  'usb=()',
  'serial=()',
  'bluetooth=()',
  'magnetometer=()',
  'gyroscope=()',
  'accelerometer=()',
  'browsing-topics=()',
  'payment=(self "https://js.stripe.com" "https://checkout.stripe.com")',
  'fullscreen=(self)',
].join(', ');

export function securityHeaders({ isDev }: { isDev: boolean }) {
  return [
    { key: 'Content-Security-Policy', value: contentSecurityPolicy({ isDev }) },
    { key: 'Permissions-Policy', value: PERMISSIONS_POLICY },
    { key: 'X-Frame-Options', value: 'DENY' }, // older browsers; CSP frame-ancestors is the modern one
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'origin-when-cross-origin' },
  ];
}
