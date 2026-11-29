# 06 – Architecture audit

## Current shape

```
app/
  api/            41 route handlers – each connects to DB, validates (sometimes), authorizes (sometimes), queries
  admin/          client pages + 16 client components (fetch → /api/*)
  products/       4 × ~1000-line client pages (whole catalogue fetched, filtered in browser)
  components/     shared UI, mostly client
  stores/         5 zustand stores (Product 708 lines, Book 470, Cart 472, Settings 301, Admin)
  hooks/          cart, stock sync, filters, currency
  types/          2 type files + a converter between "ProductEntry" and "Product"
contexts/         ShopSettingsContext (client)
lib/              models, validators, mongodb, small utils
```

**Main structural problem:** the app is a client-side SPA with its own REST backend, built inside Next.js. Most of what App Router offers (Server Components, server-side data access, Server Actions, tag revalidation) is unused. There's **no service layer**, so business rules (pricing, stock, auth) are scattered across route handlers and the browser, which is why they disagree.

## Findings

### 🟠 ARC-01 – No domain / service layer

Every route repeats `connectToDatabase()` → parse → (maybe) auth → Mongoose calls → hand-built JSON. Rules live in the wrong places: price in the browser, shipping in 3 files, stock in the cart store. These are the root causes of SEC-01, BL-01 and BL-08.
**Target:** `lib/server/<domain>/` modules (`orders.ts`, `catalog.ts`, `pricing.ts`, `settings.ts`, `auth/guards.ts`) marked `import 'server-only'`. Route handlers, Server Actions and Server Components all call these, so no logic is duplicated.

### 🟠 ARC-02 – Product polymorphism via 2 collections + `refId`

`Product` + `Book`/`Flower`/`Stationary` are separate collections linked with `refId`/`typeRef`. Consequences:

- Every create, update and delete is 2 writes needing a **transaction** (requires a replica set: fine on Atlas, fails on a local standalone `mongod`).
- 3 near-identical CRUD route sets (`book/`, `flower/`, `stationary/`, ~200 lines each) and 3 branches in every admin component.
- **Two IDs per product**. Admin edit and delete use the `refId`, while the storefront and cart use the `Product._id`. [DeleteConfirmModal.tsx:41-68](../../app/admin/components/DeleteConfirmModal.tsx#L41-L68) has to translate between them. The earlier "delete product" bug (commit `488c6f7`) was probably related. `app/api/product/route.ts` is full of `refId` debugging logs for the same reason.

**Target:** one `products` collection with **Mongoose discriminators** (`Product.discriminator('Book', …)`) or an embedded `details` subdocument with a zod discriminated union on `type`. One ID, one CRUD, one query for listings.

### 🟠 ARC-03 – Heavy duplication

| Duplicate              | Files                                                                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Category listing pages | `products/page.tsx` (972), `books` (1070), `stationery` (1027), `flowers` (389)                                                       |
| Product cards          | `ProductCard.tsx` (544) vs `ProductCardServer.tsx` (427)                                                                              |
| Product data stores    | `ProductStore.ts` (708) vs `BookStore.ts` (470)                                                                                       |
| Stock sync hooks       | `useStockSync` in both [useUserCart.ts:45](../../app/hooks/useUserCart.ts#L45) and [useStockSync.ts](../../app/hooks/useStockSync.ts) |
| Settings types         | 3–4 definitions (SET-01)                                                                                                              |
| Product types          | `app/types/index.ts` `ProductEntry` + `app/types/product.ts` `Product` + converter                                                    |
| Delete modals          | `DeleteConfirmModal`, `DeleteConfirmCatModal`, `DeleteConfirmUserModal`                                                               |
| Toasts                 | 3 implementations                                                                                                                     |
| Email transports       | 2 implementations                                                                                                                     |

One generic `CategoryPage({ type })` + `ProductGrid` + `Filters` would replace roughly 3,000 lines.

### 🟠 ARC-04 – Uncommitted dependency bump breaks the build

Your working tree (not committed) upgrades several **major** versions and switches from npm to pnpm:

| Package           | From → To                                           | Status                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `zod`             | 3.24 → **4.6**                                      | ❌ `errorMap` removed → 5 TS errors ([productSchema.ts:5,8](../../lib/validators/productSchema.ts#L5), [orderSchema.ts:11](../../lib/validators/orderSchema.ts#L11), [subcategorySchema.ts:14](../../lib/validators/subcategorySchema.ts#L14), [shoppingSettingsSchema.ts:102](../../lib/validators/shoppingSettingsSchema.ts#L102)). Use `{ error: '…' }`. `.flatten()` and `z.string().email()` are deprecated in v4 (`z.treeifyError`, `z.email()`). |
| `stripe`          | resolved 18.5                                       | ❌ `apiVersion: "2025-05-28.basil"` ≠ SDK type `"2025-08-27.basil"` (2 TS errors). Pin the SDK or update apiVersion **and** check the webhook payload changes.                                                                                                                                                                                                                                                                                          |
| `@sentry/nextjs`  | 9 → **11**                                          | ⚠️ `withSentryConfig` import moved to `@sentry/nextjs/config`. You already changed `next.config.ts`; verify `instrumentation*.ts` and `sentry.*.config.ts` against the v10/v11 migration guides. `disableLogger` / `automaticVercelMonitors` were removed.                                                                                                                                                                                              |
| `nodemailer`      | 7 → **10**                                          | ⚠️ major. Re-test both email paths.                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `next-cloudinary` | 6 → 7                                               | ⚠️ major; currently unused in code (only raw fetch to Cloudinary). Remove it?                                                                                                                                                                                                                                                                                                                                                                           |
| lockfile          | `package-lock.json` deleted, `pnpm-lock.yaml` added | add `"packageManager": "pnpm@x"` to package.json; make sure Vercel uses pnpm                                                                                                                                                                                                                                                                                                                                                                            |

`tsc --noEmit` result today: **7 errors**, all from the rows above. `bcrypt` has prebuilds for win/linux/darwin, so `allowBuilds: bcrypt: false` in `pnpm-workspace.yaml` is OK, but it contradicts `allowScripts.bcrypt: true` in package.json. Pick one. Consider `bcryptjs` (pure JS, no native addon) for portability.

### 🟡 ARC-05 – Client stores used as a server cache

`ProductStore` (708 lines) caches the catalogue in the browser with manual `initialized`/`forceRefresh` flags and `setTimeout` waits. With Server Components plus `revalidateTag`, most of this disappears. Keep zustand **only** for the cart (true client state).

### 🟡 ARC-06 – Weak typing

`strict: true` but `noImplicitAny: false`, and there are **143 explicit `any`** in `app/`, `lib/` and `contexts/`. `(session.user as any).role` appears everywhere although `types/next-auth.d.ts` already types it. Lean docs are cast with `as unknown as {...}`. TypeScript passes mostly because so much is `any`.
**Fix:** enable `noImplicitAny`; type Mongoose models (`InferSchemaType`); derive DTO types from zod.

### 🟡 ARC-07 – Environment configuration

- The same "base URL" concept appears as `BASE_URL` (in `.env.example`), `NEXT_PUBLIC_BASE_URL` (used in code, missing from `.env.example`), `NEXTAUTH_URL` and `VERCEL_URL`.
- `FACEBOOK_CLIENT_ID/SECRET` are used but not documented.
- `NEXT_PUBLIC_SENTRY_DSN` is documented, but the DSN is hardcoded in `instrumentation-client.ts`.
- `lib/mongodb.ts` throws at import when `MONGO_URI` is missing.

**Fix:** a `lib/env.ts` with a zod schema validated at startup (or `@t3-oss/env-nextjs`); one `APP_URL`.

### 🟡 ARC-08 – Data model hygiene

- No `required`/validation on core fields (`Product.name`, `price`, `stock` are optional `Number`/`String`).
- Missing indexes: `Product{type, createdAt}`, `Product{stock}`, `Order{user, createdAt}`, `Order{status}`, `OrderItem{product}`, `Subcategory{type, name}` unique.
- `Order.customer` written but not in the schema (BL-16). `clientName` is read but never exists.
- `Review` stores `user` (name), `userEmail` **and** `userId` (denormalised PII).
- Naming: `Description` (capital), `Stationary` vs `stationery`, `genre` used for gender.
- [lib/models/Flower.ts:2](../../lib/models/Flower.ts#L2) imports an internal Next module (`next/dist/server/resume-data-cache/...`), an accidental auto-import. Remove it.

### 🟡 ARC-09 – Tooling

- `"lint": "next lint"`: there's no ESLint config in the repo, and `next lint` is deprecated (removed in Next 16). Add `eslint.config.mjs` with `eslint-config-next` and run `eslint .`.
- No Prettier config (the recent diff is mostly quote-style churn).
- No CI workflow (typecheck + lint + tests on PR).
- `next.config.ts` ends with ~50 lines of commented-out code and pasted `package.json` snippets.
- `middleware.ts` will need renaming to `proxy.ts` when you move to Next 16.

### 🟢 ARC-10 – Code hygiene

- Comments mix Romanian and English, with many "✅ FIXED", "SOLUȚIA 1" and "VERSIUNEA CORECTATĂ" markers and wrong file-path headers (`// pages/api/products/route.ts` in an App Router file). These are distracting for a dissertation reviewer.
- Debug `console.log` everywhere (e.g. 30+ in `app/api/product/route.ts`).
- Dead code: `app/payment/page.tsx`, `MaintenanceToggle`, `/api/settings`, `/api/address*`, `/api/product/[id]/reviews`, `/api/review/[id]`, `/api/product/[id]/stock` (only referenced by the never-called `updateProductStock`), `getBestseller`/`getNewestProduct` (check usages), the sentry example page/API, `useProductStockSync`/`useCartStockMonitor` (check usages), and `completeOrderSchema`/`orderWithItemsSchema`.

## Proposed target structure

```
app/
  (shop)/                    ← route group with shared Header/Footer layout + maintenance gate
    layout.tsx               (Server: getSettings → <SettingsProvider initial=…>)
    page.tsx
    products/[[...category]]/page.tsx
    products/[id]/page.tsx   (generateMetadata)
    cart/page.tsx
    checkout/page.tsx + actions.ts
    success/page.tsx
    account/(orders|profile|addresses)/page.tsx
  (auth)/login, register, forgot-password, reset-password  (+ actions.ts)
  admin/
    layout.tsx               (Server: requireAdmin)
    products/ page.tsx + actions.ts
    orders/   page.tsx + actions.ts
    settings/ page.tsx + actions.ts (per section)
  api/
    auth/[...nextauth]/route.ts
    stripe/webhook/route.ts
    (optional) public read API for external clients
components/ (ui/, product/, cart/, admin/)
lib/
  server/   (server-only)  db.ts, env.ts, auth/guards.ts,
            catalog/, orders/, pricing/, settings/, email/, payments/
  shared/   schemas (zod) + types used by both client & server
  models/   mongoose
tests/ e2e/
```
