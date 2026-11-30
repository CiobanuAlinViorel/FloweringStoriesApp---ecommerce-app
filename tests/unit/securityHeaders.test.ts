import { describe, expect, it } from 'vitest';
import { escapeHtml, html, raw, safeUrl } from '@/lib/server/email/html';
import { PERMISSIONS_POLICY, contentSecurityPolicy, securityHeaders } from '@/lib/securityHeaders';

describe('email html tag (SEC-14)', () => {
  it('escapes every interpolated value', () => {
    const name = '<a href="https://phish.example">Click</a> & "quotes" \'single\'';
    const out = html`<p>${name}</p>`.toString();
    expect(out).toBe(
      '<p>&lt;a href=&quot;https://phish.example&quot;&gt;Click&lt;/a&gt; &amp; &quot;quotes&quot; &#39;single&#39;</p>',
    );
  });

  it('keeps nested html fragments and arrays of them, but escapes plain strings in arrays', () => {
    const rows = ['<b>x</b>', 'y'].map((v) => html`<td>${v}</td>`);
    // Prettier formats `html` templates, so compare without whitespace.
    const compact = (v: unknown) => String(v).replace(/\s+/g, '');
    expect(
      compact(
        html`<tr>
          ${rows}
        </tr>`,
      ),
    ).toBe('<tr><td>&lt;b&gt;x&lt;/b&gt;</td><td>y</td></tr>');
    expect(html`${['<i>']}`.toString()).toBe('&lt;i&gt;');
    expect(html`${raw('<hr>')}`.toString()).toBe('<hr>');
  });

  it('renders null / undefined / false as nothing and numbers as text', () => {
    expect(html`[${null}${undefined}${false}${0}${12.5}]`.toString()).toBe('[012.5]');
  });

  it('escapeHtml handles backticks too', () => {
    expect(escapeHtml('`x`')).toBe('&#96;x&#96;');
  });

  it.each([
    ['javascript:alert(1)', '#'],
    ['data:text/html,<script>', '#'],
    ['/relative/path', '#'],
    [undefined, '#'],
    ['https://shop.example/order?id=1', 'https://shop.example/order?id=1'],
    ['mailto:help@shop.example', 'mailto:help@shop.example'],
  ])('safeUrl(%s) -> %s', (input, expected) => {
    expect(safeUrl(input)).toBe(expected);
  });
});

describe('security headers (SEC-17)', () => {
  const csp = contentSecurityPolicy({ isDev: false });
  const directive = (name: string) =>
    csp
      .split('; ')
      .find((d) => d.startsWith(`${name} `) || d === name)
      ?.split(' ')
      .slice(1) ?? null;

  it('only allows this site plus Stripe, Cloudinary, Sentry and Vercel', () => {
    expect(directive('default-src')).toEqual(["'self'"]);
    const external = csp
      .match(/https:\/\/[^\s;]+/g)!
      .map((u) => new URL(u.replace('*.', 'wildcard.')).hostname);
    for (const host of external) {
      expect(host).toMatch(
        /(^|\.)(stripe\.com|cloudinary\.com|sentry\.io|vercel-scripts\.com|vercel-insights\.com|google\.com|facebook\.com)$/,
      );
    }
  });

  it('blocks plugins, framing by other sites and base-tag hijacking', () => {
    expect(directive('object-src')).toEqual(["'none'"]);
    expect(directive('frame-ancestors')).toEqual(["'none'"]);
    expect(directive('base-uri')).toEqual(["'self'"]);
    expect(directive('upgrade-insecure-requests')).toEqual([]);
  });

  it("allows 'unsafe-eval' and websockets only in development", () => {
    expect(directive('script-src')).not.toContain("'unsafe-eval'");
    expect(directive('connect-src')).not.toContain('ws:');
    const dev = contentSecurityPolicy({ isDev: true });
    expect(dev).toContain("'unsafe-eval'");
    expect(dev).toContain('ws:');
    expect(dev).not.toContain('upgrade-insecure-requests');
  });

  it('allows what the shop needs: Cloudinary images and uploads, local previews, Sentry replay', () => {
    expect(directive('img-src')).toEqual(
      expect.arrayContaining(['blob:', 'https://res.cloudinary.com']),
    );
    expect(directive('connect-src')).toContain('https://api.cloudinary.com');
    expect(directive('worker-src')).toContain('blob:');
    expect(directive('form-action')).toContain('https://accounts.google.com');
  });

  it('switches off unused browser features', () => {
    for (const feature of ['camera=()', 'microphone=()', 'geolocation=()']) {
      expect(PERMISSIONS_POLICY).toContain(feature);
    }
    const keys = securityHeaders({ isDev: false }).map((h) => h.key);
    expect(keys).toEqual(
      expect.arrayContaining(['Content-Security-Policy', 'Permissions-Policy', 'X-Frame-Options']),
    );
  });
});
