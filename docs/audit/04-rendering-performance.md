# 04 – Rendering & performance audit

> Main question: why the main page (and the site in general) renders badly. The biggest single cause is REN-01.

## 🟠 REN-01 – The whole site server-renders a spinner

[app/layout.tsx:39-45](../../app/layout.tsx#L39-L45) wraps **every page** in `<MaintenanceWrapper>`. That client component starts with `loading = true` (from `ShopSettingsContext`) and returns a full-screen spinner instead of `children` ([MaintenanceWrapper.tsx:13-22](../../app/components/MaintenanceWrapper.tsx#L13-L22)) until a browser `fetch('/api/admin/settings')` completes.

Consequences:

- The **server HTML of every page is just "Loading…"**. The homepage's server work (DB queries, `unstable_cache`, `priority` images) runs, but its output isn't in the initial HTML.
- SEO: crawlers that don't wait for hydration and the settings fetch see an empty page. Social previews are fine (metadata is in `<head>`), but the content isn't.
- LCP/TTI: the browser must download the JS, hydrate, fetch settings, then re-render, so the hero image appears late.
- Every hard navigation repeats it.

**Fix:** read settings on the server in the root layout (see [03 – redesign](03-settings-system.md#proposed-redesign)), pass `initialSettings` to the provider, and render children immediately. Maintenance becomes a server-side decision.

## 🟠 REN-02 – Theme colors flash (FOUC)

`ShopSettingsContext` sets `--color-*` CSS variables only after the client fetch ([ShopSettingsContext.tsx:94-98](../../contexts/ShopSettingsContext.tsx#L94-L98)). Since only 2 files use the variables (57 hardcode the hex), the visible effect is small today, but once you make theming real you'd see the default colors flash. Inject the variables server-side with a `<style>` in the root layout.

## 🟠 REN-03 – Homepage content bugs

| Problem                                          | Location                                                                                       | Effect                                                                                                   |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| "Books" collection links to `/books`             | [app/page.tsx:328](../../app/page.tsx#L328)                                                    | 404 (route is `/products/books`)                                                                         |
| "Stationery" links to `/products/stationeries`   | [app/page.tsx:335](../../app/page.tsx#L335)                                                    | 404 (route is `/products/stationery`)                                                                    |
| "Our Story" button links to `/about`             | [app/page.tsx:457](../../app/page.tsx#L457)                                                    | 404                                                                                                      |
| Featured algorithm uses unpopulated `reviews`    | [app/page.tsx:185](../../app/page.tsx#L185) + [lib/utils/rating.ts](../../lib/utils/rating.ts) | `NaN` scores, so "featured" = newest 4                                                                   |
| `product.description` vs `Description`           | [app/page.tsx:154](../../app/page.tsx#L154)                                                    | description always missing                                                                               |
| No products → skeletons forever                  | [app/page.tsx:512-524](../../app/page.tsx#L512-L524)                                           | looks like an endless load; needs an empty state                                                         |
| Tagline undefined → empty `<h1>`                 | [app/page.tsx:435](../../app/page.tsx#L435)                                                    | no H1 for SEO if tagline is blank                                                                        |
| Hero text and the 3 feature blocks are hardcoded | [app/page.tsx:389-405](../../app/page.tsx#L389-L405)                                           | not editable from settings although `/api/settings` suggests they should be                              |
| Instagram grid shows 6 static local images       | [app/page.tsx:60-92](../../app/page.tsx#L60-L92)                                               | not a real feed (stray file `public/instagran-4.jpg`)                                                    |
| Settings cached 2h and never invalidated         | [app/page.tsx:313-319](../../app/page.tsx#L313-L319)                                           | admin changes don't appear (SET-05)                                                                      |
| Products cached 1h and never invalidated         | [app/page.tsx:216-220](../../app/page.tsx#L216-L220)                                           | new/out-of-stock products are stale for up to 1h; you can sell out-of-stock items from the homepage card |
| `console.log` on every render                    | [app/page.tsx:373-374](../../app/page.tsx#L373-L374)                                           | noise                                                                                                    |

## 🟠 REN-04 – Product listings: client-only, whole catalogue, N+1 queries

All four listing pages ([products/page.tsx](../../app/products/page.tsx), [books](../../app/products/books/page.tsx), [stationery](../../app/products/stationery/page.tsx), [flowers](../../app/products/flowers/page.tsx)) are `'use client'`. They load **the entire catalogue** via `ProductStore.fetchProducts()` → `GET /api/product`, then filter, sort and paginate in the browser.

`GET /api/product` ([app/api/product/route.ts:16-169](../../app/api/product/route.ts#L16-L169)) does, **per product**: 1 subcategory query + 1 detail query + 1 reviews query + **1 user query per review**, plus heavy `console.log` debug output. With 100 products × 5 reviews that's roughly **800 DB round-trips per page view**, with no pagination and no projection.

Effects: empty HTML for SEO on category pages, slow first paint, payload grows linearly with the catalogue, and it exposes reviewer emails (SEC-07).

**Fix:**

- Server Components with `searchParams` for filter, sort and page. Query Mongo with `$match`/`$sort`/`$skip`/`$limit` and one `$lookup` (or `populate` with `select`).
- Store `averageRating` and `reviewCount` denormalised on Product (update them in the review action).
- Keep only the interactive filter UI as a small client component that updates the URL.

## 🟠 REN-05 – Product detail page fetches its own API over HTTP

[app/products/[id]/page.tsx:70-95](../../app/products/%5Bid%5D/page.tsx#L70-L95) is a Server Component, but it calls `fetch(NEXT_PUBLIC_BASE_URL + '/api/product/…')`, which adds an extra network hop and breaks when the env var is wrong or at build time. It uses `cache: 'no-store'` (no ISR), and there's no `generateMetadata` (no per-product title or OG image).
"Similar products" calls `/api/product?type=X&limit=4`, but the route **ignores query params**, so it downloads the whole catalogue (with all the N+1 queries above) to show 4 items **of any type**.

**Fix:** import a `getProductById()` data function directly, add `generateMetadata`, use `revalidate`/tags, and add a real `getSimilarProducts(type, excludeId, 4)` query.

## 🟡 REN-06 – Header/Footer are rendered per page, not in a layout

`<Header/>` and `<Footer/>` are imported by 12 pages separately instead of a `(shop)/layout.tsx`. They remount on every navigation, which re-runs effects and loses state, and some pages (login, register, reset) render none, so the look is inconsistent. Both are client components using `useShopSettings`.

## 🟡 REN-07 – Background polling for every visitor with a cart

`ClientLayout` mounts `useStockSync` globally ([ClientLayout.tsx:24-29](../../app/components/ClientLayout.tsx#L24-L29)): `POST /api/product/stock-sync` every 30–60 s, on focus, and on visibility change. Each mount of `useCartStockMonitor` adds a 45 s poll. `useStockSync` subscribes to the **whole** cart store (`useCartStore()` without a selector), so the provider re-renders on every cart change. Once stock reservation is removed (BL-01), this polling can go entirely; check stock at checkout instead.

## 🟡 REN-08 – Order confirmation / success pages

- [order-confirmation/[id]/page.tsx:22-30](../../app/order-confirmation/%5Bid%5D/page.tsx#L22-L30): a server-side fetch to its own API **without cookies**, which means an extra hop and SEC-04.
- The success page is client-only and never shows details (BL-04).
- [app/payment/page.tsx](../../app/payment/page.tsx) is dead code. It needs `client_secret` in the URL (never produced), calls `/api/payments/confirm` (doesn't exist) and `/api/order?id=` (ignores `id`; returns **all** orders for admins), and calls `clearCart()` without `isPurchase`, which would _release stock after payment_. Delete it.

## 🟡 REN-09 – DB connection helper bug

[lib/mongodb.ts:12](../../lib/mongodb.ts#L12): `if (cached.com)` is a typo for `cached.conn`, so the fast path never hits (it still works because the promise is cached). The global is assigned only after the first `await`, so concurrent cold-start requests may create parallel connections. The module also throws at import if `MONGO_URI` is missing, which breaks `next build` in CI without env vars.

## 🟢 REN-10 – Bundle / dependencies

- Three icon libraries: `lucide-react`, `@heroicons/react`, `react-icons`. Keep one.
- Two date libraries: `dayjs` and `date-fns`. Keep one.
- `axios` alongside `fetch`. Remove axios.
- Three toast systems: `react-hot-toast`, `showToast` (DOM, [useUserCart.ts:20-42](../../app/hooks/useUserCart.ts#L20-L42)), and `showStockIssueToast` (uses `innerHTML`). Keep react-hot-toast.
- `chart.js` is loaded on the admin dashboard. That's fine, but load it with `next/dynamic` so it isn't in the shared chunk.
- `@stripe/react-stripe-js` and `@stripe/stripe-js` are in **devDependencies** but are only used by the dead `/payment` page. Remove them.
- The placeholder `blurDataURL` is the same generic image for every picture. Acceptable, but Cloudinary can generate real ones.

## 🟢 REN-11 – Misc

- `admin/layout.tsx` is client-only: the admin area shows a spinner until the session loads, then calls `redirect()` during render. A Server layout with `getServerSession` avoids the flash.
- `maintenance/page.tsx` nests `<html>` inside the root layout (hydration warning).
- The `ProductCardServer` (427 lines) and `ProductCard` (544 lines) pair duplicates logic. Decide on one component plus a small client "Add to cart" island (`AddToCartSection` already exists).

## Target rendering model

| Page                                | Render                          | Data                              | Cache                                    |
| ----------------------------------- | ------------------------------- | --------------------------------- | ---------------------------------------- |
| `/`                                 | Server                          | `getSettings`, `getFeatured`      | tags `settings`, `products`              |
| `/products`, `/products/[category]` | Server (+ client filter island) | DB query from `searchParams`      | tag `products`                           |
| `/products/[id]`                    | Server (+ AddToCart island)     | `getProductById`, `getSimilar`    | tag `product:<id>`, ISR                  |
| `/cart`                             | Client (localStorage)           | price/stock validated at checkout | –                                        |
| `/checkout`                         | Client form + Server Action     | `placeOrder` action               | –                                        |
| `/success`                          | Server                          | Stripe session retrieve + DB      | no-store                                 |
| `/account/*`                        | Server                          | user's orders                     | no-store                                 |
| `/admin/*`                          | Server pages + client forms     | direct DB reads, Server Actions   | no-store; actions revalidate public tags |
