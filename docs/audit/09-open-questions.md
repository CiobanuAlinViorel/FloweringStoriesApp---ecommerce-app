# 09 – Open questions (need your decision)

These choices change how several issues get fixed. Write your answer under each question, and the fix plans can be finalised from there.

### Q1 – Stock reservation model (BL-01)

- **A (recommended):** no reservation. The cart is intent only, and stock is decremented atomically when the order is placed, then restored if the Stripe session expires or is cancelled.
- **B:** time-boxed reservation (e.g. 15 min) with a TTL collection.
- **C:** keep reserve-on-add (current), but add expiry.

> Answer: We can change the logic in this way: we can include cart and cartItems documents in the structure , connect them with the orders and their lines. For being effective we will add an expiry - to remove the change that a product is consumed for a longer period

### Q2 – Currency (BL-09)

Is the shop EUR-only? If yes, remove the currency setting. If multi-currency is a dissertation feature, it needs a price-per-currency or FX design.

> Answer: Because we are in Romania, and the shop is in English, I consider that the best is to keep just one currency - euro.

### Q3 – Payment methods (SET-06)

Will PayPal, bank transfer or cash-on-delivery be implemented? If not, remove them from settings. COD and bank transfer are cheap to add (no gateway), but they need an order state for "awaiting manual payment".

> Answer: I m sure that will be removed these, because I don't consider adding them here.

### Q4 – Product data model (ARC-02)

Are you OK migrating to a single `products` collection (discriminators or an embedded `details`)? It requires a one-off data migration script. It removes the `refId` double-ID problem.

> Answer: If the actual system can't be redesigned although we can use the same but in transactions.

### Q5 – Public REST API

Does the dissertation need a documented REST API (e.g. for evaluation or a future mobile app)? If yes, keep read-only `GET /api/products*` routes, cleaned and documented (OpenAPI). If no, pages read the DB directly and those routes are deleted.

> Answer: No, it is not needed.

### Q6 – Auth library

NextAuth v4 is in maintenance. Options: stay on v4 (fine for the dissertation), or move to Auth.js v5 / Better Auth. Moving while fixing SEC-08…SEC-11 would avoid doing the work twice.

> Answer: I m sure about moving to v5;

### Q7 – Facebook login

It's configured in code, but its env vars aren't documented. Keep it (it needs verified-email handling) or remove it?

> Answer: I will remove it.

### Q8 – Reviews policy

Only verified purchasers? Moderation before publish? Can users edit or delete their reviews?

> Answer: The response is yes for all.

### Q9 – Order deletion

Is it OK to replace hard delete with `cancelled`/`archived` statuses (recommended for accounting)?

> Answer: Yes, you are right, is more benefical to have archived some of the things than really deleted

### Q10 – Language

Should the UI stay English-only? Or do you need RO + EN (next-intl)? It affects all user-facing strings, including API error messages, which are currently mixed RO/EN.

> Answer: I will prefer to be only in English

### Q11 – Uncommitted dependency upgrade (ARC-04)

Do you want to finish the zod 4 / Sentry 11 / nodemailer 10 / pnpm migration first (fix the 7 TS errors), or revert to the committed versions and upgrade later in a dedicated branch?

> Answer: Because I started this, we will have to work to this migration
