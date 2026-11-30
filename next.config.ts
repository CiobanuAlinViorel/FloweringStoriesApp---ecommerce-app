import os from 'node:os';
import { withSentryConfig } from '@sentry/nextjs/config';
import type { NextConfig } from 'next';
import { securityHeaders } from './lib/securityHeaders';

const nextConfig: NextConfig = {
  // ========== IMAGE OPTIMIZATION ==========
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'res.cloudinary.com',
      },
    ],
    formats: ['image/avif', 'image/webp'],
    deviceSizes: [640, 750, 828, 1080, 1200, 1920, 2048],
    imageSizes: [16, 32, 48, 64, 96, 128, 256, 384],
    minimumCacheTTL: 31536000,
    dangerouslyAllowSVG: true,
    contentSecurityPolicy: "default-src 'self'; script-src 'none'; sandbox;",
  },

  // ========== COMPILER OPTIMIZATION ==========
  compiler: {
    removeConsole: process.env.NODE_ENV === 'production',
    reactRemoveProperties:
      process.env.NODE_ENV === 'production'
        ? {
            properties: ['^data-testid$'],
          }
        : false,
  },
  compress: true,
  poweredByHeader: false,
  trailingSlash: false,

  // ========== EXPERIMENTAL FEATURES ==========
  experimental: {
    cpus: Math.max(1, (os.cpus()?.length ?? 1) - 1),
    optimizePackageImports: ['lucide-react'],
  },

  // ========== HEADERS FOR CACHE ==========
  async headers() {
    return [
      {
        source: '/(.*)',
        // CSP, Permissions-Policy and the basic security headers (lib/securityHeaders.ts)
        headers: securityHeaders({ isDev: process.env.NODE_ENV !== 'production' }),
      },
      // Order pages and the order API carry personal data (audit SEC-04): never cache them and
      // never send their URL to another site.
      ...['/order-confirmation/:path*', '/success', '/api/order/:path*'].map((source) => ({
        source,
        headers: [
          { key: 'Cache-Control', value: 'private, no-store' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
        ],
      })),
      {
        source: '/_next/static/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
      {
        source: '/favicon.ico',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
      {
        source: '/images/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
    ];
  },

  // ========== REDIRECTS PENTRU SEO ==========
  async redirects() {
    return [];
  },

  // ========== REWRITE RULES ==========
  async rewrites() {
    return [];
  },
};

export default withSentryConfig(nextConfig, {
  org: 'alinviorelciobanu',
  project: 'javascript-nextjs',
  silent: !process.env.CI,
  widenClientFileUpload: true,
});
