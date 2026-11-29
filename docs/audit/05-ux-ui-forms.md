# 05 – UX / UI & form logic audit

## Broken navigation (404s)

| Link                             | Where                                                                                                                                                          | Fix                                       |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| `/books`                         | [app/page.tsx:328](../../app/page.tsx#L328) (homepage collection card)                                                                                         | `/products/books`                         |
| `/products/stationeries`         | [app/page.tsx:335](../../app/page.tsx#L335), [Header.tsx:224](../../app/components/Header.tsx#L224), [products/page.tsx:946](../../app/products/page.tsx#L946) | `/products/stationery`                    |
| `/about`                         | [app/page.tsx:457](../../app/page.tsx#L457), [Footer.tsx:87](../../app/components/Footer.tsx#L87)                                                              | create the page, or remove the link       |
| `/blog`, `/events`, `/faq`       | [Footer.tsx:115-143](../../app/components/Footer.tsx#L115-L143)                                                                                                | create the pages, or remove the links     |
| `/support`                       | [forgot-password/page.tsx:169](../../app/forgot-password/page.tsx#L169)                                                                                        | `mailto:` the contact email from settings |
| `/api/orders/:id`                | [admin/orders/page.tsx:248,272](../../app/admin/orders/page.tsx#L248)                                                                                          | `/api/order/:id` (see BL-07)              |
| `/api/admin/settings/revert/:id` | [SettingsHistory.tsx:58](../../app/admin/settings/components/SettingsHistory.tsx#L58)                                                                          | doesn't exist (SET-09)                    |

There's no `not-found.tsx`, so 404s show the default Next page without the shop layout.

## Form logic

### 🟠 UX-01 – Register: client and server password rules disagree

[register/page.tsx:36](../../app/register/page.tsx#L36) and `minLength={6}` accept 6 characters, but the server requires **8 + uppercase + lowercase + digit** ([api/user/route.ts:31-33](../../app/api/user/route.ts#L31-L33)). A user typing `abcdef` passes the client check and then gets **"Invalid data"**. The server's detailed `details` field is ignored by the page ([register/page.tsx:61](../../app/register/page.tsx#L61)). Reset-password uses 6 characters again (SEC-11).
**Fix:** one shared `passwordSchema` imported by both client and server, show per-rule hints, and map server `fieldErrors` to inputs.

### 🟠 UX-02 – Checkout form

[app/checkout/page.tsx](../../app/checkout/page.tsx):

- Validation is hand-written and duplicates (badly) the zod `customerSchema`/`addressSchema`, which exist but are not used client-side. There is no phone format check and no postal-code format check, and `country` is free text.
- The server doesn't validate the address at all: `address` is destructured out **before** `orderSchema.safeParse` ([order/route.ts:20-29](../../app/api/order/route.ts#L20-L29)).
- `router.push('/cart')` is called **during render** when the cart is empty ([checkout/page.tsx:148-151](../../app/checkout/page.tsx#L148-L151)). This is a side effect in render, and it also fires briefly during hydration before the cart loads from localStorage, so a direct visit to `/checkout` can bounce to `/cart` even when the cart has items.
- `createAccount` is in the form state but does nothing.
- Errors use `alert('Something went wrong')`, and the server's message (e.g. "Insufficient stock for X") is discarded. 9 `alert()` calls exist across the app.
- Shown shipping ≠ charged shipping at exactly €100 (BL-08).
- The pickup option is shown even if the admin disabled it.
- No order summary confirmation step, and no terms/GDPR consent checkbox (needed for EU e-commerce).
- Newsletter opt-in is pre-filled from the profile and silently re-saved.

### 🟡 UX-03 – Login

- The `callbackUrl` is ignored: after login the user always goes to `/` ([login/page.tsx:31](../../app/login/page.tsx#L31)), even when they were redirected from `/admin` or `/checkout`.
- Register redirects with `?message=Registration successful…`, but the login page never reads that param, so the user gets no confirmation that registration worked.
- With the generic "Invalid email or password" (good) the server-side enumeration still exists (SEC-10).
- No "show password" toggle, no loading state on the Google button.

### 🟡 UX-04 – Add to cart / quantity

- [AddToCartSection.tsx:58](../../app/components/AddToCartSection.tsx#L58) adds a quantity of N by calling `addItem` **N times in a loop**, which means N HTTP reserve calls and N toasts.
- `maxStock` is inconsistent: a new item gets `maxStock = stock − 1` ([CartStore.ts:168](../../app/stores/CartStore.ts#L168)), while the sync sets `maxStock = serverStock + quantity` ([CartStore.ts:403-407](../../app/stores/CartStore.ts#L403-L407)). So the "+" button limit and the "(n available)" label change after a background sync. With stock 3 you can initially only reach quantity 2.
- The cart lives in localStorage only: no cross-device cart, and a logged-in user's cart is lost when they log in on another browser.
- The guest cart isn't merged into the user cart at login (it is just hidden).

### 🟡 UX-05 – Admin forms

- `ProductFormModal.tsx` is **1103 lines**. It handles 3 product types with separate endpoints and refresh hacks (`await new Promise(r => setTimeout(r, 100))`, then a double fetch at [ProductFormModal.tsx:570-590](../../app/admin/components/ProductFormModal.tsx#L570-L590)).
- Field rules are inconsistent with the server: e.g. stationery dimensions are max 100 (units unspecified), ISBN must be exactly 13 characters (rejects ISBN-10 and hyphenated forms), flower `color` must be at least 3 characters.
- Validation messages are mixed Romanian/English (`"Autorul este obligatoriu."`, `"Doar adminii pot crea produse"`) while the UI is English.
- Bulk order delete shows success even when every request fails (BL-07).
- Delete-category runs N browser-side PUTs. A partial failure leaves the data inconsistent.
- Settings: the unsaved-changes guard misses most tabs (SET-07).

### 🟢 UX-06 – Reviews form

- After submit, `window.location.reload()` runs after 2 s instead of updating in place.
- It posts `user`, `userEmail` and `userId` that the server ignores (confusing contract).
- No indication of whether the user already reviewed the product until submit fails.

## UX flows that are missing or misleading

| #     | Issue                                                                                                                                           |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| UX-07 | **No customer account area**: no "My orders", no profile, no addresses, no password change.                                                     |
| UX-08 | The success page never shows order details (BL-04). The cancel page says the order wasn't placed (it was).                                      |
| UX-09 | The newsletter says "Successfully subscribed!", but nothing is stored (BL-13).                                                                  |
| UX-10 | Admin settings "History" shows fake data and "Revert" fails (SET-09).                                                                           |
| UX-11 | Payment methods PayPal/Bank/COD can be enabled in the admin but don't exist in checkout.                                                        |
| UX-12 | Maintenance mode can lock the admin out of login (SET-04).                                                                                      |
| UX-13 | No search results page. `FlowerSearch` exists only for flowers.                                                                                 |
| UX-14 | Out-of-stock items stay visible on the cached homepage for up to 1 h (REN-03).                                                                  |
| UX-15 | No legal pages (Terms, Privacy, Cookies, Returns). These are required for an EU shop, and cookie consent is required for Vercel Analytics / GA. |

## Consistency / visual

- Brand color appears as both `#9a6a63` and `#9c6b63` (two slightly different browns) across 57 files, plus a hover `#7a4f43`. Define Tailwind theme tokens (`bg-primary`, `text-primary`) in `globals.css` via `@theme`, mapped to CSS variables, so the settings colors actually work.
- Three different toast styles (REN-10).
- Mixed languages in user-facing API errors (Romanian) vs UI (English).
- Loading states differ per page (spinner component vs inline divs vs skeletons).

## Accessibility quick wins

- Icon-only buttons (quantity +/−, cart, close modals) need `aria-label`.
- Custom modals (`DeleteConfirm*`, settings unsaved warning) lack focus trap / `role="dialog"` / Esc handling. `@headlessui/react` is already installed, so use its `Dialog`.
- The star-rating input should be a radio group with labels.
- Color contrast: `text-[#9a6a63]/70` on `#f6eeec` is likely below 4.5:1. Check it with a contrast tool.
- Form errors should be linked with `aria-describedby`, and the first invalid field should receive focus on submit.
