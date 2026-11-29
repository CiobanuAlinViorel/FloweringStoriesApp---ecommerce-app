# New features

Put one file per feature idea here (e.g. `wishlist.md`, `customer-account.md`). Link each feature to the audit issues it depends on or resolves, so fixes and features can be planned together.

## Template

```md
# <Feature name>

**Status:** idea | planned | in progress | done
**Related audit issues:** BL-12, SET-06, … (see ../audit/)
**Depends on:** <other features / refactors that must land first>

## Problem / goal

## User stories

## Scope (in / out)

## Data model changes

## Server (services, actions, routes)

## UI

## Tests (unit / integration / e2e)

## Open questions
```

## Features already implied by the audit

These are partially present in the code or settings, but missing or fake today:

| Feature                                                        | Evidence in code                                         | Audit refs             |
| -------------------------------------------------------------- | -------------------------------------------------------- | ---------------------- |
| Customer account (orders, profile, addresses, password change) | `GET /api/order` per-user, `passwordChangeSchema` unused | BL-12, UX-07           |
| Wishlist                                                       | `User.favoriteProducts`, `features.enableWishlist`       | BL-12, SET-06          |
| Real newsletter (storage, double opt-in, unsubscribe)          | `api/newsletter/subscribe` logs only                     | BL-13                  |
| Shipping / delivery notification emails                        | `Order.email.shippingNotificationSent`                   | BL-14                  |
| Settings version history + revert                              | mock `history` route, Revert button                      | SET-09                 |
| Verified-purchase reviews + moderation                         | `Review.isVerifiedPurchase` never set                    | BL-11                  |
| Additional payment methods (COD / bank transfer)               | `paymentMethods` enum                                    | SET-06, Q3             |
| Analytics / tracking injection with cookie consent             | `seo.googleAnalytics`, `seo.facebookPixel`               | SET-06, UX-15          |
| Static content pages (About, FAQ, Blog, Events, legal)         | footer links → 404                                       | UX broken links, UX-15 |
| Flower freshness / expiry handling                             | `Flower.expiryDate`, `freshness`, `lifespan`             | BL-16                  |
| Search across all products                                     | `FlowerSearch` only                                      | UX-13                  |
