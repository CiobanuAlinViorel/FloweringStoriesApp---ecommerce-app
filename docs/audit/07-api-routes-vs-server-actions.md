# 07 – API routes vs Server Actions

## Decision rules

| Use…                                              | When                                                                                                                                                                                                                                                                      |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Route Handler** (`app/api/**/route.ts`)         | The caller is **not your own React UI**: third-party webhooks (Stripe), OAuth callbacks (NextAuth), a mobile app or external integration, file/stream responses, endpoints that need a specific HTTP contract (raw body, custom status codes, CORS, caching headers).     |
| **Server Action** (`'use server'`)                | A **mutation** triggered from your own UI (forms, buttons): create, update or delete, login-adjacent flows, checkout. You get type-safe calls, progressive enhancement, built-in CSRF protection (Origin check), and you can `revalidateTag`/`redirect` in the same call. |
| **Direct server data access** (no API, no action) | **Reads** for pages: call `lib/server/*` functions from Server Components. No HTTP hop, no JSON serialisation of Mongoose docs, cacheable with tags.                                                                                                                      |

Important caveat: **a Server Action is still a public HTTP endpoint**. Every action must call `requireUser()`/`requireAdmin()` and zod-parse its input, exactly like a route. Moving code to actions doesn't fix SEC-xx by itself.

## Route-by-route decision

### ✅ Keep as Route Handlers

| Route                                                    | Why                                                                                                                                                         |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `api/auth/[...nextauth]`                                 | Required by NextAuth (OAuth callbacks, CSRF, session endpoints).                                                                                            |
| `api/payments/webhook`                                   | Called by Stripe; needs the raw body for signature verification. Rename to `api/stripe/webhook`. Call email and order services **directly** (not via HTTP). |
| _(optional)_ `api/products` GET, `api/products/[id]` GET | Only if you want a public read API (mobile app, a dissertation demo of REST). Otherwise delete: pages read the DB directly.                                 |
| _(optional)_ `api/cart/validate`                         | If the cart page wants live price/stock validation without a form submit. Could also be a Server Action.                                                    |
| Sentry `tunnelRoute: /monitoring`                        | Configured by the Sentry plugin, not a file. Keep it.                                                                                                       |

### 🔁 Convert to Server Actions

| Current route(s)                                                                    | New action                                                                            | Notes                                                                                                                                                         |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST api/user` (register)                                                          | `registerAction(formData)` in `app/(auth)/register/actions.ts`                        | shared `passwordSchema`; rate-limit                                                                                                                           |
| `POST api/auth/forgot-password`                                                     | `requestPasswordReset(formData)`                                                      | rate-limit; same response for every email                                                                                                                     |
| `PUT/GET api/auth/reset-password`                                                   | `resetPassword(formData)`; token check in the page's Server Component                 | hash token; `sanitizeFilter`                                                                                                                                  |
| `POST api/order` + `POST api/payments/create-intent`                                | **one** `placeOrder(formData)` in `app/(shop)/checkout/actions.ts`                    | server computes prices + shipping, atomic stock decrement, creates order `awaiting_payment`, creates the Stripe session from DB data, `redirect(session.url)` |
| `POST api/product/[id]/reserve-stock`, `release-stock`, `stock-sync`, `check-stock` | removed (BL-01), or `validateCart(items)` action                                      | no public stock mutation                                                                                                                                      |
| `POST api/review`                                                                   | `createReview(productId, formData)`                                                   | require verified purchase; update denormalised rating; `revalidateTag('product:'+id)`                                                                         |
| `DELETE api/review/[id]`                                                            | `deleteReview(id)`                                                                    | compare `userId`                                                                                                                                              |
| `POST api/newsletter/subscribe`                                                     | `subscribeNewsletter(formData)`                                                       | real storage + double opt-in                                                                                                                                  |
| `POST api/product/book`, `flower`, `stationary` + `PUT/DELETE …/[id]`               | `createProduct`, `updateProduct`, `archiveProduct` in `app/admin/products/actions.ts` | one action set with a discriminated-union schema (ARC-02)                                                                                                     |
| `PUT api/product/[id]` (subcategories)                                              | part of `updateProduct`                                                               |                                                                                                                                                               |
| `POST/PATCH/DELETE api/subcategory*`                                                | `createSubcategory`, `updateSubcategory`, `deleteSubcategory` (server-side `$pull`)   |                                                                                                                                                               |
| `PUT/DELETE api/user/[id]`                                                          | `updateUser`, `deactivateUser`                                                        | guard last admin                                                                                                                                              |
| `PUT/DELETE api/order/[id]`                                                         | `updateOrderStatus` (sends shipping emails), `cancelOrder`                            | no hard delete                                                                                                                                                |
| `PUT api/admin/settings/[id]`, `POST api/admin/settings`, `POST …/import`           | `updateSettingsSection(section, data)`, `importSettings(json)`                        | `revalidateTag('settings')`                                                                                                                                   |
| `GET api/admin/settings/export`                                                     | could stay a Route Handler (file download) **or** an action returning JSON            | either is fine                                                                                                                                                |

### 📖 Replace with direct reads in Server Components

| Current route                                                                                          | Replacement                                                                              |
| ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `GET api/product`, `api/product/[id]`, `api/product/[id]/reviews`, `api/review` GET, `api/product/book | flower                                                                                   | stationary` GET | `catalog.getProducts(filter)`, `catalog.getProductById(id)`, `catalog.getReviews(id, page)` |
| `GET api/subcategory`                                                                                  | `catalog.getSubcategories(type)`                                                         |
| `GET api/order`, `api/order/[id]`                                                                      | `orders.getMyOrders()`, `orders.getOrderForViewer(id, token)`                            |
| `GET api/user`, `api/user/[id]`, `api/user/checkout-data`                                              | `users.list()` (admin), `users.getCheckoutPrefill()`                                     |
| `GET api/admin/stats*`, `recent-orders`, `top-products`                                                | `analytics.*` called from `app/admin/page.tsx` (aggregation pipelines, paid orders only) |
| `GET api/admin/settings`, `api/settings`, middleware `/api/shop-settings`                              | `settings.getSettings()` / `getPublicSettings()`                                         |

### 🗑️ Delete

`api/address`, `api/address/[id]`, `api/product` POST (debug), `api/settings` (whole file), `api/admin/settings/history` (mock; replace with a real `SettingsVersion` read), `api/admin/settings/[id]` DELETE, `api/send-order-email` (becomes an internal function), `api/sentry-example-api` + `app/sentry-example-page`, `app/payment/page.tsx`.

## Example: checkout as a Server Action

```ts
// app/(shop)/checkout/actions.ts
'use server';
import { placeOrderSchema } from '@/lib/shared/schemas/checkout';
import { getOptionalUser } from '@/lib/server/auth/guards';
import { placeOrder } from '@/lib/server/orders/placeOrder';
import { redirect } from 'next/navigation';

export async function placeOrderAction(_: unknown, formData: FormData) {
  const parsed = placeOrderSchema.safeParse(Object.fromEntries(formData)); // items: [{productId, quantity}]
  if (!parsed.success) return { fieldErrors: z.flattenError(parsed.error).fieldErrors };

  const user = await getOptionalUser();
  const { checkoutUrl } = await placeOrder(parsed.data, user); // prices, shipping, stock, Stripe – all server-side
  redirect(checkoutUrl);
}
```

```tsx
// app/(shop)/checkout/CheckoutForm.tsx
'use client'
const [state, action, pending] = useActionState(placeOrderAction, null)
<form action={action}> … <button disabled={pending}>Pay</button> </form>
```

## Migration order

1. Create `lib/server/auth/guards.ts` and `lib/server/*` services (so routes and actions share logic).
2. Patch the security holes **in the existing routes first** (quick wins), then migrate.
3. Migrate reads (pages → Server Components) per page; delete the now-unused GET routes.
4. Migrate mutations domain by domain: auth → checkout → reviews → admin products → admin orders → settings.
5. Delete the dead routes listed above. Keep a short `docs/api.md` describing the remaining public HTTP surface (NextAuth, Stripe webhook, optional read API).
