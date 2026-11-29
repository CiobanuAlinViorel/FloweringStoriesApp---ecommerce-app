# Flowering Stories – Documentation

This folder holds the technical audit of the app (as of **2026-11-28**, branch `main` @ `6448121` plus uncommitted dependency bumps) and space for new-feature planning.

## Structure

| Folder / file                                                                        | Content                                                                    |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| [audit/01-security.md](audit/01-security.md)                                         | Authentication, authorization, data exposure, injection, payments security |
| [audit/02-business-logic.md](audit/02-business-logic.md)                             | Orders, payments, stock, shipping, reviews, emails, user accounts          |
| [audit/03-settings-system.md](audit/03-settings-system.md)                           | Why the settings system is broken + proposed redesign                      |
| [audit/04-rendering-performance.md](audit/04-rendering-performance.md)               | Main page / SSR problems, caching, N+1 queries, bundle                     |
| [audit/05-ux-ui-forms.md](audit/05-ux-ui-forms.md)                                   | Broken links, form validation, UX flows, accessibility                     |
| [audit/06-architecture.md](audit/06-architecture.md)                                 | Code structure, duplication, data model, tooling, dependencies             |
| [audit/07-api-routes-vs-server-actions.md](audit/07-api-routes-vs-server-actions.md) | What stays an API route, what becomes a Server Action, what gets deleted   |
| [audit/08-testing-qa.md](audit/08-testing-qa.md)                                     | Jest vs Vitest, test structure, what to test first                         |
| [audit/09-open-questions.md](audit/09-open-questions.md)                             | Decisions that need your input                                             |
| [before-baseline.md](before-baseline.md)                                             | E0: Lighthouse / Core Web Vitals "before" baseline (method + results)      |
| [features/](features/README.md)                                                      | Space for new feature ideas (to analyse together with the audit)           |

## Severity legend

| Level           | Meaning                                                                                |
| --------------- | -------------------------------------------------------------------------------------- |
| 🔴 **Critical** | Money loss, data leak, or account takeover possible today. Fix before any real deploy. |
| 🟠 **High**     | Core feature is broken or produces wrong data.                                         |
| 🟡 **Medium**   | Wrong or risky behaviour in less common paths; significant tech debt.                  |
| 🟢 **Low**      | Cleanup, consistency, polish.                                                          |

Every issue has an ID (`SEC-xx`, `BL-xx`, `SET-xx`, `REN-xx`, `UX-xx`, `ARC-xx`, `TST-xx`). Use the ID to reference it in commits and feature docs.

## Top 15 – fix these first

| #   | ID     | Issue                                                                                                      | Severity |
| --- | ------ | ---------------------------------------------------------------------------------------------------------- | -------- |
| 1   | SEC-01 | The client sends the prices. A buyer can pay €0.01 for any product.                                        | 🔴       |
| 2   | SEC-02 | `/api/address` is fully public: anyone can list every customer address, or edit and delete them.           | 🔴       |
| 3   | SEC-03 | Stock endpoints have no auth: anyone can set stock, drain inventory, or inflate it.                        | 🔴       |
| 4   | SEC-04 | Any order (name, email, address, items) is readable by anyone who has its ID.                              | 🔴       |
| 5   | SEC-05 | Admin stats and recent orders are public and leak customer PII.                                            | 🔴       |
| 6   | SEC-06 | NoSQL injection in reset-password lets an attacker reset another user's password.                          | 🔴       |
| 7   | BL-01  | Stock is reserved on add-to-cart and never expires, so abandoned carts permanently remove stock.           | 🟠       |
| 8   | BL-03  | Orders are created before payment. Unpaid orders count as sales, revenue and "pending" work.               | 🟠       |
| 9   | SET-01 | Settings have 4+ sources of truth with different defaults. Admin changes mostly have no effect.            | 🟠       |
| 10  | SET-04 | Maintenance mode never works server-side, and it locks the admin out of `/login`.                          | 🟠       |
| 11  | REN-01 | Every page server-renders only a spinner (`MaintenanceWrapper`), which hurts SEO and LCP.                  | 🟠       |
| 12  | REN-03 | Homepage "Featured" algorithm produces `NaN` scores, and 2 of 3 collection links are 404.                  | 🟠       |
| 13  | BL-08  | Shipping is calculated in 3 places with different rules, and the order total ≠ the amount charged.         | 🟠       |
| 14  | ARC-04 | The zod 3 → 4 bump (uncommitted) breaks typecheck in 5 validators, and Stripe has an API version mismatch. | 🟠       |
| 15  | TST-01 | Zero tests exist, and the Jest config cannot even run (missing mocks, version mismatch).                   | 🟠       |

## Suggested order of work

1. **Stop the bleeding (security):** SEC-01…SEC-08. Most fixes are small: add a `requireAdmin()` / `requireUser()` helper and compute prices server-side.
2. **Fix the purchase flow:** BL-01…BL-10. Redesign stock reservation, create the order in a single server-side step, and make the webhook the source of truth.
3. **Rebuild settings:** follow the redesign in [03-settings-system.md](audit/03-settings-system.md#proposed-redesign).
4. **Rendering:** remove the client spinner gate and render product pages on the server.
5. **Architecture and tests:** consolidate the duplicated code, migrate mutations to Server Actions, and add Vitest + Playwright.
