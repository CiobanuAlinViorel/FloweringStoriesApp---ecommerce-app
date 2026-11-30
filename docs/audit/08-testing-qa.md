# 08 – Testing & QA

## Current state

### 🟠 TST-01 – There are zero tests, and the Jest setup can't run

- No `*.test.*`, `*.spec.*` or `__tests__` anywhere in the repo.
- [jest.config.js](../../jest.config.js) maps CSS to `identity-obj-proxy` (not installed) and assets to `<rootDir>/__mocks__/fileMock.js` (doesn't exist).
- `jest@29` with `jest-environment-jsdom@30.0.0-beta.3`: mixed major versions, one of them a **beta**.
- `coverageThreshold` is 70% for everything, so any first test run fails coverage.
- The `test:homepage` script (`jest homepage`) matches no file.
- [jest.setup.js](../../jest.setup.js) mocks `next/navigation` globally and silences `console.log`, which hides useful failures.

### 🟡 TST-02 – No QA process

No CI, no lint config (ARC-09), no E2E, no Stripe test-mode checklist, no seed data. Manual testing is the only safety net, which is how bugs like BL-04 (success page never shows the order) and BL-07 (order delete 404s) shipped.

## Jest or Vitest?

**Recommendation: Vitest for unit/integration + Playwright for E2E.** Remove Jest.

|                         | Jest 29/30 (current)                                                                                                                     | Vitest 3/4                                                   |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| ESM / TS                | needs `next/jest` + SWC transform; ESM-only deps (e.g. newer zod/nanoid-style packages) often need `transformIgnorePatterns` workarounds | native ESM + TS via Vite/esbuild, no transform config        |
| Speed / watch           | slower cold start                                                                                                                        | much faster, HMR-like watch                                  |
| Config                  | config + setup + mocks you'd have to fix anyway                                                                                          | ~15 lines; reuses `tsconfig` paths via `vite-tsconfig-paths` |
| API                     | `jest.fn`                                                                                                                                | `vi.fn`, Jest-compatible API (easy to learn/migrate)         |
| Next.js support         | official `next/jest`                                                                                                                     | official Next.js docs guide for Vitest                       |
| Async Server Components | ❌ not supported                                                                                                                         | ❌ not supported → use E2E for those                         |
| Coverage                | babel/v8                                                                                                                                 | v8 / istanbul built-in                                       |

Since there are no existing tests, there's no migration cost. It's a clean start.

What **neither** can do well: render async Server Components, run middleware, or exercise Server Actions end-to-end through Next. Cover those with **Playwright** against `next dev`/`next start`.

## Proposed test structure

```
vitest.config.mts
vitest.setup.ts
tests/
  unit/                      ← pure functions, no DB
    pricing.test.ts          calculateTotals, discount, shipping thresholds (BL-08)
    schemas.test.ts          zod schemas (password, checkout, settings, product)
    rating.test.ts           bayesian/average rating (BL-15)
    cart-store.test.ts       zustand cart logic (quantity limits, merge)
  integration/               ← real Mongo (mongodb-memory-server), services + actions/route handlers
    orders.placeOrder.test.ts      server-side prices, stock decrement, insufficient stock
    stripe.webhook.test.ts         signature, idempotency, amount mismatch, expired → stock restored
    auth.guards.test.ts            every admin action/route returns 403 for user, 401 for anon
    reset-password.test.ts         token hashing, NoSQL injection rejected (SEC-06)
    settings.service.test.ts       singleton, revalidateTag called, public DTO hides fields
  components/                ← React Testing Library (client components only)
    CheckoutForm.test.tsx    field errors displayed from action result
    AddToCart.test.tsx
e2e/                         ← Playwright
  checkout.spec.ts           guest + logged-in purchase with Stripe test card 4242…
  admin-products.spec.ts     create/edit/archive each product type
  maintenance.spec.ts        visitor sees maintenance, admin can still log in (SET-04)
  seo.spec.ts                homepage/product HTML contains product names without JS (REN-01)
```

Colocated `*.test.ts` next to source files is also fine. Pick one convention and stick to it.

### Minimal Vitest config

```ts
// vitest.config.mts
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tsconfigPaths from 'vite-tsconfig-paths';

export default defineConfig({
  plugins: [tsconfigPaths(), react()],
  test: {
    environment: 'node', // default for unit/integration
    environmentMatchGlobs: [['tests/components/**', 'jsdom']],
    setupFiles: ['./vitest.setup.ts'],
    coverage: { provider: 'v8', include: ['lib/**', 'app/**/actions.ts'] },
  },
});
```

> Check the current Vitest docs when installing. `environmentMatchGlobs` has been superseded by `projects` in recent versions. Pin exact versions.

```jsonc
// package.json scripts
"test": "vitest run",
"test:watch": "vitest",
"test:coverage": "vitest run --coverage",
"test:e2e": "playwright test",
"typecheck": "tsc --noEmit",
"lint": "eslint ."
```

Dev deps: `vitest`, `@vitest/coverage-v8`, `@vitejs/plugin-react`, `vite-tsconfig-paths`, `jsdom`, `@testing-library/react`, `@testing-library/jest-dom`, `@testing-library/user-event`, `mongodb-memory-server`, `@playwright/test`. Remove `jest`, `jest-environment-jsdom`, `@types/jest`, `jest.config.js` and `jest.setup.js`.

## What to test first (risk-based)

1. `calculateTotals` / pricing: money correctness (SEC-01, BL-02, BL-08).
2. `placeOrder` service: server-side prices, atomic stock, rejects tampered input.
3. Stripe webhook: amount check, idempotency, status transitions.
4. Authorization: a table-driven test that every admin action/route rejects anon and normal users.
5. Auth flows: register/reset password schemas, injection attempts, email normalisation.
6. Settings service: singleton + public DTO.
7. E2E happy path checkout (guest) with Stripe test mode + `stripe listen --forward-to`.

## Coverage policy

Don't use a global 70% gate on day one. Use a **ratchet**: set the threshold to the current coverage and raise it as tests are added, with higher targets for `lib/server/**` (business logic) than for UI.

## CI (GitHub Actions)

```
on: [pull_request]
jobs: check:
  - pnpm install --frozen-lockfile
  - pnpm typecheck
  - pnpm lint
  - pnpm test -- --coverage
  - pnpm build          (with dummy env from lib/env.ts schema)
  - pnpm test:e2e       (optional job; needs Mongo service + Stripe test keys as secrets)
```

## Manual QA checklist (until E2E exists)

- [ ] Guest checkout courier / pickup; totals UI = Stripe = order in DB
- [ ] Logged-in checkout; profile not overwritten unless chosen
- [ ] Cancel at Stripe → order cancelled, stock restored
- [ ] Two browsers buying the last item → one fails gracefully
- [ ] Admin: create/edit/delete each product type; image upload
- [ ] Admin: change shipping threshold → checkout reflects it immediately
- [ ] Maintenance on → visitor blocked, admin can log in and turn it off
- [ ] Non-admin calling every `/api/admin/*` and admin action → 401/403
- [ ] Order confirmation link not viewable by another account / anonymous without token
