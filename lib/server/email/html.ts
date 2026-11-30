// Safe HTML for email templates (audit SEC-14).
//
// `html` is a tagged template: every interpolated value is HTML-escaped unless it is itself an
// `html` fragment (or wrapped in `raw`). So a guest named `<a href="phish">…</a>` shows up as
// text, never as a link sent from the shop's own address. URLs placed in href / src also go
// through `safeUrl`, which only lets http(s) and mailto through.

const SAFE = Symbol('safeHtml');

export interface SafeHtml {
  readonly [SAFE]: true;
  readonly value: string;
  toString(): string;
}

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
  '`': '&#96;',
};

export function escapeHtml(value: unknown): string {
  return String(value).replace(/[&<>"'`]/g, (ch) => ESCAPES[ch]);
}

function safe(value: string): SafeHtml {
  return { [SAFE]: true, value, toString: () => value };
}

/** Marks trusted markup (never use it for anything that contains user data). */
export const raw = (markup: string): SafeHtml => safe(markup);

function isSafe(value: unknown): value is SafeHtml {
  return typeof value === 'object' && value !== null && SAFE in value;
}

function render(value: unknown): string {
  if (value === null || value === undefined || value === false) return '';
  if (Array.isArray(value)) return value.map(render).join('');
  if (isSafe(value)) return value.value;
  return escapeHtml(value);
}

export function html(strings: TemplateStringsArray, ...values: unknown[]): SafeHtml {
  let out = strings[0];
  values.forEach((value, i) => {
    out += render(value) + strings[i + 1];
  });
  return safe(out);
}

/** `url` if it is an absolute http(s) or mailto URL, otherwise `fallback`. */
export function safeUrl(url: unknown, fallback = '#'): string {
  if (typeof url !== 'string') return fallback;
  try {
    const parsed = new URL(url);
    return ['http:', 'https:', 'mailto:'].includes(parsed.protocol) ? parsed.toString() : fallback;
  } catch {
    return fallback;
  }
}
