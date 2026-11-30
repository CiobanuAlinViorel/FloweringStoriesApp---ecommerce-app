# 01 – Security audit

> Scope: every route under `app/api`, `middleware.ts`, `lib/auth.ts`, and client code that talks to third parties (Cloudinary, Stripe).
> Root cause of most findings: **there is no shared authorization helper**. Each route decides on its own whether to check the session, and many don't. `middleware.ts` protects only the `/admin/*` **pages**, never `/api/*`.

## Authorization matrix (current state)

| Route                                           | Method            | Who can call it today                    | Who should                   | Status |
| ----------------------------------------------- | ----------------- | ---------------------------------------- | ---------------------------- | ------ |
| `/api/address`                                  | GET               | **anyone**: returns ALL addresses        | nobody (delete route)        | 🔴     |
| `/api/address`                                  | POST              | anyone                                   | –                            | 🔴     |
| `/api/address/[id]`                             | PUT/DELETE        | **anyone**                               | owner/admin                  | 🔴     |
| `/api/product/[id]`                             | PUT               | **anyone** (edits subcategories)         | admin                        | 🔴     |
| `/api/product/[id]/stock`                       | PUT               | **anyone**: sets any stock value         | admin                        | 🔴     |
| `/api/product/[id]/reserve-stock`               | POST              | anyone, unlimited                        | (redesign, see BL-01)        | 🔴     |
| `/api/product/[id]/release-stock`               | POST              | anyone, **unlimited amount**             | (redesign)                   | 🔴     |
| `/api/product`                                  | POST              | anyone (debug dump)                      | delete                       | 🟡     |
| `/api/order/[id]`                               | GET               | **anyone if not logged in**              | owner/admin/guest with token | 🔴     |
| `/api/order/[id]`                               | DELETE            | owner or admin                           | admin only (soft-delete)     | 🟡     |
| `/api/admin/stats`                              | GET               | **anyone**                               | admin                        | 🔴     |
| `/api/admin/stats/ordersBy*`                    | GET               | **anyone**                               | admin                        | 🟠     |
| `/api/admin/recent-orders`                      | GET               | **anyone** (names + emails)              | admin                        | 🔴     |
| `/api/admin/settings`                           | GET               | anyone (and it **creates** a doc on GET) | public DTO only              | 🟠     |
| `/api/settings`                                 | POST `clearCache` | anyone                                   | delete                       | 🟢     |
| `/api/send-order-email`                         | POST              | anyone (limited by guards)               | internal only                | 🟡     |
| `/api/payments/create-intent`                   | POST              | anyone, for any orderId                  | order owner                  | 🟠     |
| `/api/product/[id]/reviews`, `/api/product` GET | GET               | anyone; **exposes reviewer emails**      | public, without emails       | 🟠     |

---

## 🔴 SEC-01 – Prices are trusted from the client (pay any amount)

- [app/checkout/page.tsx:218-224](../../app/checkout/page.tsx#L218-L224) sends `lineAmount` per item; [app/checkout/page.tsx:268-276](../../app/checkout/page.tsx#L268-L276) sends `unitAmount` + `name` to Stripe.
- [app/api/order/route.ts:107-123](../../app/api/order/route.ts#L107-L123) stores `item.lineAmount` and sums it into `totalAmount` without looking at `product.price`.
- [app/api/payments/create-intent/route.ts:142-150](../../app/api/payments/create-intent/route.ts#L142-L150) creates the Stripe session from `lineItems` in the request body. The order loaded at line 125 is only used for `deliveryMethod`.

**Exploit:** call `POST /api/payments/create-intent` with `{orderId: <any>, lineItems:[{name:"x",unitAmount:0.01,quantity:1}]}`. Stripe charges €0.01, the webhook marks the order `payment.status = succeeded`, and a confirmation email goes out.

**Fix:** the server loads products by ID, computes `unitPrice = price * (1 - discount/100)` in **integer cents**, computes shipping from settings, stores the snapshot (name, unit price) on the `OrderItem`, and builds Stripe line items **from the order in the DB**. The client sends only `{productId, quantity}`. In the webhook, compare `session.amount_total` with `order.totalAmountCents`.

## 🔴 SEC-02 – `/api/address` is a public CRUD over all customer addresses

[app/api/address/route.ts:6-16](../../app/api/address/route.ts#L6-L16) `Address.find()` with no filter and no auth. [app/api/address/[id]/route.ts](../../app/api/address/%5Bid%5D/route.ts) PUT/DELETE take any body or id with no auth (mass assignment too). Nothing in the UI calls these routes.
**Fix:** delete both files. Addresses are created only inside the order/checkout flow.

## 🔴 SEC-03 – Stock manipulation endpoints are unauthenticated

- [app/api/product/[id]/stock/route.ts](../../app/api/product/%5Bid%5D/stock/route.ts): anyone can set stock to 0 (hide products) or 99999. `stock < 0` is the only check; strings and fractions pass.
- [app/api/product/[id]/release-stock/route.ts:25-34](../../app/api/product/%5Bid%5D/release-stock/route.ts#L25-L34): anyone can `$inc` stock by any positive number, including fractions (`0.5`), which leaves fractional stock.
- [app/api/product/[id]/reserve-stock/route.ts](../../app/api/product/%5Bid%5D/reserve-stock/route.ts): a script can reserve the whole inventory. This is denial of service on sales.

**Fix:** remove reserve/release from the public API (see BL-01). Stock changes happen only (a) by admin via a Server Action, and (b) atomically at order placement/payment.

## 🔴 SEC-04 – IDOR: any order is readable without auth

[app/api/order/[id]/route.ts:36-48](../../app/api/order/%5Bid%5D/route.ts#L36-L48): when there is **no session**, the code explicitly allows reading any order (full name, email, address, items, payment info). [app/order-confirmation/[id]/page.tsx:22-30](../../app/order-confirmation/%5Bid%5D/page.tsx#L22-L30) fetches this API server-side **without forwarding cookies**, so even logged-in users go through the "guest" branch. Mongo ObjectIds are time-ordered and partially guessable.
**Fix:** guests get a random `accessToken` (32 bytes) stored hashed on the order and put in the success URL / email link. Authenticated users must be owner or admin. The confirmation page should read the DB directly (server component) and check auth.

## 🔴 SEC-05 – Admin analytics are public and leak PII

[app/api/admin/stats/route.ts](../../app/api/admin/stats/route.ts), [app/api/admin/recent-orders/route.ts](../../app/api/admin/recent-orders/route.ts) (guest names and emails, user emails, totals), and `ordersByMonth/Week/Year` have **no session check**. The middleware matcher (`/admin/:path*`) does not cover `/api/admin/*`.
**Fix:** `requireAdmin()` in every admin route, or better, remove these routes and query the DB in admin Server Components (see doc 07).

## 🔴 SEC-06 – NoSQL injection in password reset

[app/api/auth/reset-password/route.ts:11-32](../../app/api/auth/reset-password/route.ts#L11-L32): `token` comes from the JSON body and goes straight into `User.findOne({ resetPasswordToken: token, ... })`. Sending `{"token": {"$ne": null}, "password": "hacked1"}` matches **the first user with a non-expired reset request** and sets their password.
**Fix:** validate `token` as `z.string().length(64).regex(/^[a-f0-9]+$/)`, enable `mongoose.set('sanitizeFilter', true)` globally, and store only `sha256(token)` in the DB. Also see SEC-11.

## 🟠 SEC-07 – Reviews leak reviewer emails publicly

[app/api/product/route.ts:107-122](../../app/api/product/route.ts#L107-L122) and [app/api/product/[id]/route.ts:73-96](../../app/api/product/%5Bid%5D/route.ts#L73-L96) attach `userDetails.email` to every review. The review document itself also contains `userEmail` ([lib/models/Review.ts:8](../../lib/models/Review.ts#L8)), and `/api/product` returns everything to any visitor. This is a GDPR problem.
**Fix:** public DTO = `{displayName, rating, comment, createdAt, verifiedPurchase}`.

## 🟠 SEC-08 – Account takeover via OAuth email auto-linking

[lib/auth.ts:81-141](../../lib/auth.ts#L81-L141): on Google/Facebook sign-in, if a user with the same email exists, the provider login is silently accepted as that account. Facebook can return unverified emails. The Facebook provider is configured, but `FACEBOOK_CLIENT_ID/SECRET` are missing from `.env.example`, so it will throw or misbehave.
**Fix:** link only when `profile.email_verified === true` (Google). Remove Facebook or require explicit linking. Store `provider`/`providerAccountId`.

## 🟠 SEC-09 – Stale role / disabled users keep access

[lib/auth.ts:145-162](../../lib/auth.ts#L145-L162): `role` is copied into the JWT once at login (default lifetime 30 days). Demoting an admin, deleting a user, or setting `isActive=false` has no effect until the token expires. `isActive` is never checked in `authorize`.
**Fix:** short `maxAge` + refresh role in `jwt` callback (e.g. every 5 min), check `isActive`, and add a `tokenVersion` that increments on password reset / role change.

## 🟠 SEC-10 – Login / auth has no effective brute-force protection

- `authorize()` ([lib/auth.ts:41-71](../../lib/auth.ts#L41-L71)) has no rate limit, and returns different errors for "User not found" vs "Invalid password", which enables user enumeration.
- [lib/utils/rate-limit.ts](../../lib/utils/rate-limit.ts) is an in-memory `Map`. On Vercel each lambda instance has its own map, so the limit is effectively off. It trusts `x-forwarded-for`, which a client can spoof when not behind Vercel. The map is never cleaned up (memory growth).
- forgot-password has no rate limit, so it can be used to email-bomb any address.

**Fix:** use Upstash Redis / Vercel KV rate limiting keyed by IP + email, and return one generic "Invalid email or password".

## 🟠 SEC-11 – Password reset weaknesses

- Token stored in plain text ([forgot-password/route.ts:46-50](../../app/api/auth/forgot-password/route.ts#L46-L50)). A DB leak means valid reset links.
- Reset accepts 6-char passwords ([reset-password/route.ts:21](../../app/api/auth/reset-password/route.ts#L21)) while register requires 8 chars + upper/lower/digit. Use one shared `passwordSchema`.
- Clearing with `resetPasswordToken: undefined` ([reset-password/route.ts:45-50](../../app/api/auth/reset-password/route.ts#L45-L50)): **verify** that it really unsets. Use an explicit `$unset`.
- Existing sessions are not invalidated after reset (see SEC-09).
- The reset URL uses `NEXTAUTH_URL`, but other code uses `NEXT_PUBLIC_BASE_URL` / `BASE_URL` (three different env vars for the same thing).

## 🟠 SEC-12 – Email case bug + regex injection at registration

[app/api/user/route.ts:49-51](../../app/api/user/route.ts#L49-L51) builds `new RegExp(^${email}$)` from user input without escaping (`.` matches any character, so `a.b@x.com` collides with `aXb@x.com`). Registration stores the lowercased email, but login does `findOne({ email: credentials.email })` **case-sensitively** ([lib/auth.ts:47](../../lib/auth.ts#L47)), so a user who registered as `John@x.com` cannot log in typing `John@x.com`.
**Fix:** normalise (`trim().toLowerCase()`) everywhere, use a unique index with collation or a lowercase field, and drop the regex.

## 🟡 SEC-13 – Unsigned Cloudinary uploads from the browser

[lib/utils/cloudinary.ts:32-57](../../lib/utils/cloudinary.ts#L32-L57), [ProductFormModal.tsx:367-379](../../app/admin/components/ProductFormModal.tsx#L367-L379), [SubcategoryFormModal.tsx:149](../../app/admin/components/SubcategoryFormModal.tsx#L149): `NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET` is an **unsigned** preset exposed to every visitor, so anyone can upload files to your Cloudinary account (cost, abuse hosting).
**Fix:** a signed upload, with the signature generated by an admin-only Server Action.

## 🟡 SEC-14 – HTML injection in transactional emails

[app/api/send-order-email/route.ts:24-56](../../app/api/send-order-email/route.ts#L24-L56) interpolates `guestName`, address fields, and product names into HTML without escaping. A guest can put `<a href="phish">…</a>` in their name, and the shop sends it from its own domain. The endpoint is also publicly callable (guarded only by `payment.status === succeeded` and `confirmationSent`).
**Fix:** escape everything (or use React Email), and call the mail function directly from the webhook instead of through a public HTTP endpoint.

## 🟡 SEC-15 – Internal errors leaked to clients

Many routes return `error.message` / `details` / the whole `error` object to the client (e.g. [order/route.ts:171-176](../../app/api/order/route.ts#L171-L176), [product/book/route.ts:63](../../app/api/product/book/route.ts#L63), [checkout-data/route.ts:57-63](../../app/api/user/checkout-data/route.ts#L57-L63)). These can expose stack details, Mongo errors and schema names.
**Fix:** a central `handleError()` that logs to Sentry and returns a generic message plus a correlation id.

## 🟡 SEC-16 – Webhook and email trust chain

- [webhook/route.ts:10-36](../../app/api/payments/webhook/route.ts#L10-L36) calls its own public `/api/send-order-email` over HTTP using `NEXTAUTH_URL || VERCEL_URL`. `VERCEL_URL` has no protocol, so the fetch fails on preview deployments.
- No idempotency: Stripe retries, so the same event can be processed twice (the email has a guard, but the order update doesn't).
- `payment_intent.payment_failed` reads `paymentIntent.metadata.orderId`, but metadata is only set on the **Checkout Session**, so this branch never matches. It also writes `"failed"`, which is not in the enum ([Order.ts:18](../../lib/models/Order.ts#L18)).

## 🟡 SEC-17 – Missing security headers / CSP

[next.config.ts](../../next.config.ts) sets `X-Frame-Options`, `nosniff` and `Referrer-Policy`, but there is no `Content-Security-Policy` and no `Permissions-Policy`. Consider a CSP that allows Stripe, Cloudinary, Sentry and Vercel Analytics.

## 🟢 SEC-18 – Smaller items

- `removeConsole: true` in production ([next.config.ts:33](../../next.config.ts#L33)) also strips `console.error`, so the only production logging is Sentry. Use `{ exclude: ['error', 'warn'] }`.
- Debug logs print PII and bodies in dev (`console.log('🔍 Google Profile Data:', profile)`, `Received body:` in admin routes).
- `/api/product` POST is a public debug endpoint that dumps DB samples. Delete it.
- `app/sentry-example-page` and `/api/sentry-example-api` are shipped to production.
- `crypto` npm package (`"crypto": "^1.0.1"`) is a deprecated placeholder. Use the Node built-in.
- `jsonwebtoken` and `dotenv` are dependencies but unused.
- `Order.ts` deletes `mongoose.models.Order` on every import ([lib/models/Order.ts:55-57](../../lib/models/Order.ts#L55-L57)). This is a dev hot-reload hack that can cause odd behaviour.
- [middleware.ts](../../middleware.ts) admin check is fine for pages, but [app/admin/layout.tsx](../../app/admin/layout.tsx) is a client component calling `redirect()` during render. Prefer a server layout with `getServerSession`.
- An admin can demote or delete themselves or the last admin ([user/[id]/route.ts](../../app/api/user/%5Bid%5D/route.ts)). Add a guard.

## Recommended building blocks

```ts
// lib/auth/guards.ts
export async function requireUser() {
  /* getServerSession(authOptions) → throw 401 */
}
export async function requireAdmin() {
  /* + role === 'admin' → throw 403 */
}

// lib/http.ts
export function handleError(e: unknown) {
  /* Sentry.captureException + generic JSON */
}
```

Plus: `mongoose.set('sanitizeFilter', true)` in `lib/mongodb.ts`, zod-validate **every** input (including route params as ObjectId), and a shared rate-limit util backed by Redis/KV.
