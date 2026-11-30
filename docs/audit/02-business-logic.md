# 02 – Business logic audit

> Scope: cart → checkout → payment → order lifecycle, stock, shipping, pricing, reviews, accounts, emails, newsletter.

## Current purchase flow (as implemented)

```
Add to cart ──► POST /reserve-stock  (DB stock −1 immediately, no expiry)
     │
Checkout form ──► POST /api/order           (order "pending", payment "processing",
     │                                        prices from client, address created,
     │                                        user profile overwritten)
     └──────────► POST /api/payments/create-intent  (Stripe session from client prices,
                                                     shipping hardcoded 100/15)
Stripe ──► /success?session_id&order  (clears cart; nothing verified)
       └─► webhook checkout.session.completed → payment.status=succeeded, email
Cancel ──► /cancel  ("order not placed" – but it was)
```

## 🟠 BL-01 – Stock reservation on add-to-cart never expires

[app/stores/CartStore.ts:129-189](../../app/stores/CartStore.ts#L129-L189) decrements DB stock on every add/increase. The cart lives only in `localStorage`. If the user closes the tab, clears storage, changes device, or simply never buys, **that stock is lost forever**. Switching user ([CartStore.ts:93-113](../../app/stores/CartStore.ts#L93-L113)) hides the previous cart, and its reservation stays. With 1 item in stock, one visitor adding it to the cart makes it "out of stock" for everyone indefinitely.

The order API trusts that the reservation happened ([order/route.ts:113-115](../../app/api/order/route.ts#L113-L115)), and payment never decrements stock.

**Fix options (pick one, see open question Q1):**

1. **No reservation (recommended for this size of shop):** the cart is just intent. At checkout, decrement atomically: `findOneAndUpdate({_id, stock:{$gte:q}}, {$inc:{stock:-q}})` inside a transaction for all items. Restore stock on `checkout.session.expired` / cancel.
2. **Time-boxed reservation:** a `Reservation {product, qty, cartId, expiresAt}` collection with a TTL index. Available = stock − active reservations.

## 🟠 BL-02 – Prices, discounts and totals come from the client

See SEC-01. Also: money is stored as floats (`price: Number`, `lineAmount`). `0.1+0.2` errors accumulate, and `Math.round(x*100)` is applied only at the Stripe boundary.
**Fix:** store `priceCents: Int`, `discountPercent: Int`, and snapshot `unitPriceCents`, `name`, `image` on `OrderItem` (product data can change or be deleted later).

## 🟠 BL-03 – Order is created before payment, and unpaid orders pollute everything

[checkout/page.tsx:248-287](../../app/checkout/page.tsx#L248-L287) creates the order first, then the Stripe session. A cancelled or abandoned payment leaves an order with `status: "pending"` + `payment.status: "processing"` forever. Every retry creates **another** order and another `Address`. Consequences:

- The admin dashboard "pending orders" ([admin/stats/route.ts:13](../../app/api/admin/stats/route.ts#L13)) counts unpaid orders as work to do.
- **Top products** ([top-products/route.ts:19-49](../../app/api/admin/top-products/route.ts#L19-L49)) aggregate **all** `OrderItem`s, including unpaid ones, as "sold" and "revenue".
- Charts count all orders.
- [cancel/page.tsx:44](../../app/cancel/page.tsx#L44) tells the user "Your order has not been placed", which is false.

**Fix:** introduce an explicit order state machine:

```
draft/awaiting_payment ──(webhook paid)──► paid ──► processing ──► shipped ──► delivered
        │                                    │
        └──(session expired/cancel)──► cancelled (stock restored)     └──► refunded
```

Analytics count only `paid+` orders. Run a periodic cleanup (or rely on Stripe `checkout.session.expired`, default 24h; you can set `expires_at` to 30 min).

## 🟠 BL-04 – Success page proves nothing, and it never shows the order

- [success/page.tsx:27-50](../../app/success/page.tsx#L27-L50) shows "success" and **clears the cart** for any URL containing `session_id` and `order`. It never verifies the session with Stripe. It clears the cart even when loading fails.
- It expects `data.success && data.order` ([success/page.tsx:55-62](../../app/success/page.tsx#L55-L62)), but `GET /api/order/[id]` returns the transformed order object **without** a `success` key, so `order` is never set and the details never render.

**Fix:** the success page is a Server Component. It calls `stripe.checkout.sessions.retrieve(session_id)`, checks `payment_status === 'paid'` and `metadata.orderId`, then renders from the DB.

## 🟠 BL-05 – Webhook is incomplete

[app/api/payments/webhook/route.ts](../../app/api/payments/webhook/route.ts):

- Keeps `status: "pending"` after payment, so there is no way to tell paid from unpaid in the order status.
- Doesn't compare `amount_total` with the order total (see SEC-01).
- Doesn't handle `checkout.session.expired`, `checkout.session.async_payment_failed`, or `charge.refunded`.
- The `payment_intent.payment_failed` branch never matches (metadata isn't on the PaymentIntent) and writes an enum value that doesn't exist.
- No idempotency (store processed `event.id`).

## 🟠 BL-06 – Orders referencing deleted products crash

Deleting a product ([product/book/[id]/route.ts:174-180](../../app/api/product/book/%5Bid%5D/route.ts#L174-L180) and the same for flower/stationary) leaves `OrderItem.product` pointing at nothing. [order/[id]/route.ts:62-70](../../app/api/order/%5Bid%5D/route.ts#L62-L70) does `item.product._id.toString()`, which throws a TypeError, so the **order page returns 500** for any order containing a deleted product. Reviews of deleted products also stay orphaned.
**Fix:** soft-delete products (`archivedAt`) + snapshot product data in `OrderItem` (BL-02).

## 🟠 BL-07 – Admin order delete is broken; customers can delete their own orders

- [admin/orders/page.tsx:248](../../app/admin/orders/page.tsx#L248) and [:272](../../app/admin/orders/page.tsx#L272) call `/api/orders/${id}` (plural), but the route is `/api/order/[id]`, so the call always 404s. Bulk delete then **removes the rows from the UI anyway** (it doesn't check responses), so the admin thinks the orders are gone.
- [order/[id]/route.ts:113-120](../../app/api/order/%5Bid%5D/route.ts#L113-L120) lets the **order owner** delete their order (an accounting/legal record).
- Deleting an order doesn't delete its `OrderItem`s / `Address`, and doesn't restore stock.

**Fix:** orders are never hard-deleted. Use `cancelled` + optional `archivedAt`, admin only.

## 🟠 BL-08 – Shipping rules exist in 3+ places, and the order total ≠ the charge

| Location                                                                                                                              | Threshold / cost                              |
| ------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| [checkout/page.tsx:144](../../app/checkout/page.tsx#L144) (what the user sees)                                                        | `> 100` free, else 15                         |
| [create-intent/route.ts:139](../../app/api/payments/create-intent/route.ts#L139) (what Stripe charges; `useSettings` is never passed) | `>= 100` free, else 15                        |
| [ShopSettings model](../../lib/models/ShopSettings.ts#L51-L52) default                                                                | 100 / 15                                      |
| [app/page.tsx:246-249](../../app/page.tsx#L246-L249) default                                                                          | **50 / 5**                                    |
| Admin settings form                                                                                                                   | edits the DB, which nothing reads at checkout |

- At exactly €100.00 the UI charges €15 but Stripe charges €0 (`>` vs `>=`).
- `Order.totalAmount` = sum of items **without shipping** ([order/route.ts:123](../../app/api/order/route.ts#L123)), but Stripe charges items + shipping, and the webhook then overwrites `payment.amount`, so `totalAmount` ≠ `payment.amount`.
- `enableLocalPickup=false` is ignored: pickup is always offered.

**Fix:** one pure function `calculateTotals(items, settings, deliveryMethod)` in `lib/pricing.ts`, used by the checkout UI (preview) and the server (truth). Unit-test it first.

## 🟠 BL-09 – Currency setting is cosmetic

Settings allow RON/USD/EUR/GBP, but Stripe is hardcoded to `"eur"` ([create-intent/route.ts:65,145](../../app/api/payments/create-intent/route.ts#L65)), the emails hardcode `€`, and most storefront pages hardcode `€` (product pages, filters, cart). `useCurrency` is used only in the admin pages and the header. Switching to RON relabels admin numbers with `lei` **without conversion**.
**Fix:** decide on a single currency (EUR) and remove the option, or treat currency as a store-level constant that is set once and used everywhere, including Stripe.

## 🟡 BL-10 – Checkout overwrites the customer's profile

[order/route.ts:93-102](../../app/api/order/route.ts#L93-L102): for logged-in users, every checkout overwrites `firstName`, `lastName`, `phone`, `newsletter` and the default `address` with whatever was typed (e.g. a gift recipient's name). A new `Address` document is created per attempt.
**Fix:** a "Save as my default details" checkbox, an address book, and separate shipping recipient fields on the order.

## 🟡 BL-11 – Reviews

- Anyone logged in can review anything without buying it. `isVerifiedPurchase` is never set.
- `updateProductRating` ([review/route.ts:185-200](../../app/api/review/route.ts#L185-L200)) writes `averageRating` / `reviewCount` fields that **don't exist** in `ProductSchema`. Strict mode drops them, so it does nothing, and every listing recomputes ratings with N+1 queries instead.
- `Product.reviews[]` is never updated when a review is created, so code that relies on it (homepage featured, `getBestseller`) sees empty arrays.
- `DELETE /api/review/[id]` compares `review.user` (the **display name string**) with `session.user.id` ([review/[id]/route.ts:19](../../app/api/review/%5Bid%5D/route.ts#L19)), so owners can never delete their own reviews. No UI calls it anyway.
- `GET /api/review` aggregates with `$match: { product: productId }` using a **string**. Aggregation doesn't cast, so the rating stats are always empty ([review/route.ts:149-158](../../app/api/review/route.ts#L149-L158)).
- `POST /api/review` uses `getServerSession()` **without** `authOptions` ([review/route.ts:13](../../app/api/review/route.ts#L13)). It works by accident, but none of the app's callbacks apply.
- The `enableReviews` setting is never checked (UI or API).
- There is no moderation, no edit, no report.

## 🟡 BL-12 – Accounts

- No customer account area: no order history, no profile edit, no address book, no password change (a `passwordChangeSchema` exists, but no route uses it). `GET /api/order` supports per-user orders, but there's no UI.
- `emailVerified` is never used for credential users; there's no verification email.
- `isActive` is never enforced.
- Guest orders are not linked when the guest later registers with the same email.
- `favoriteProducts` exists on the User model, and `enableWishlist` exists in settings, but there is **no wishlist feature**.
- `genre` uses `man/woman/other` in one schema ([user/[id]/route.ts:44](../../app/api/user/%5Bid%5D/route.ts#L44)) and `male/female/other` in another ([userSchema.ts:8](../../lib/validators/userSchema.ts#L8)).

## 🟡 BL-13 – Newsletter pretends to work

[newsletter/subscribe/route.ts:6-33](../../app/api/newsletter/subscribe/route.ts#L6-L33) only `console.log`s the email, yet the user sees "Successfully subscribed!". There's no storage, no double opt-in, and no unsubscribe, which is a GDPR issue. Checkout saves `newsletter: true` on the user, but nothing reads it.

## 🟡 BL-14 – Emails

- Only the order confirmation is implemented. `shippingNotificationSent` / `deliveryNotificationSent` exist in the model, but nothing sends them when the admin changes the status.
- The confirmation template hardcodes `contact@floweringstories.com` and `€` instead of reading settings.
- Two different transports: forgot-password uses `EMAIL_HOST:587`, while order email uses `service: 'gmail'`.
- When SMTP fails, forgot-password returns 500 **only for existing users**, which leaks whether an account exists.

## 🟡 BL-15 – Homepage merchandising logic is wrong

- `getFeaturedProductsBayesian(productEntries, 4, 0)` ([app/page.tsx:185](../../app/page.tsx#L185)): `product.reviews` are unpopulated ObjectIds, so `r.rating` is `undefined` and `Number(undefined)` is `NaN`. With `minReviews=0` and `v=0` it computes `0/0`, so **every score is NaN**, and "Featured" = the 4 newest in-stock products.
- `getBestseller` ranks by number of reviews, not sales.
- Description is mapped from `product.description`, but the field is `Description` ([app/page.tsx:154](../../app/page.tsx#L154)), so it's always empty.

## 🟢 BL-16 – Data model oddities that affect logic

- `Product.Description` is capitalised; everything else is camelCase.
- `Stationary` has its own `price` (duplicated with Product). "Stationary" (= not moving) is used instead of "stationery" in model names, routes and the enum, while the UI route is `/products/stationery`.
- `Flower.expiryDate` / `freshness` / `lifespan` are never used (expired flowers stay purchasable).
- `Order.customer` is written ([order/route.ts:132-137](../../app/api/order/route.ts#L132-L137)), but the schema has no `customer` field, so strict mode drops it and **the phone number is lost for every order**. `clientName` is read in several places but never written.
- `Subcategory` delete doesn't `$pull` the id from products server-side. The admin UI does N separate PUTs from the browser ([DeleteConfirmCatModal.tsx:40-60](../../app/admin/components/DeleteConfirmCatModal.tsx#L40-L60)).
- `Subcategory` name uniqueness is checked only on create, not on update, and with no DB index.
