# 03 – Settings system audit

> You flagged this area as wrong; it is the most structurally broken part of the app. The short version: **settings are stored in one place, read through five different paths with four different default objects, and almost nothing in the storefront actually consumes them.**

## Map of the current system

```
                         MongoDB: shopsettings (N documents possible!)
                                       │
   ┌───────────────┬──────────────────┼────────────────────┬───────────────────────┐
   │               │                  │                    │                       │
GET /api/admin/  GET /api/settings  app/page.tsx         middleware.ts          app/maintenance
settings         (module cache 5m,  unstable_cache 2h    fetch /api/shop-settings  fetch /api/shop-settings
(public, creates  own defaults,      own defaults          ❌ route doesn't exist   ❌ route doesn't exist
 doc on GET)      UNUSED)            (50/5 shipping)       ❌ never runs anyway
   │
   ├──► contexts/ShopSettingsContext  (client fetch on every page load)
   │        ├─ MaintenanceWrapper  (spinner gate for the WHOLE app)
   │        ├─ useCurrency, Header, Footer, FeatureGuard, admin pages
   │        └─ updateSettings() → PUT /api/shop-settings ❌ 404
   │
   └──► app/stores/SettingsStore (zustand, admin form only)
            └─ saveSettings() → PUT /api/admin/settings/[id]
                                   (no cache invalidation anywhere)
```

Types for the same object are defined **three times**: [contexts/ShopSettingsContext.tsx:6-66](../../contexts/ShopSettingsContext.tsx#L6-L66), `app/types/index.ts` (`ShopSettings`), and `z.infer` in [shoppingSettingsSchema.ts:158](../../lib/validators/shoppingSettingsSchema.ts#L158). The Mongoose schema is a fourth definition.

## Findings

### 🟠 SET-01 – Multiple sources of truth with conflicting defaults

| Default source                                                                                        | primary color | free-shipping threshold / cost | tagline                                                                        |
| ----------------------------------------------------------------------------------------------------- | ------------- | ------------------------------ | ------------------------------------------------------------------------------ |
| [ShopSettings model](../../lib/models/ShopSettings.ts)                                                | `#9a6a63`     | 100 / 15                       | –                                                                              |
| [SettingsStore.ts:41-105](../../app/stores/SettingsStore.ts#L41-L105)                                 | `#9a6a63`     | 100 / 15                       | `''`                                                                           |
| [app/page.tsx:232-270](../../app/page.tsx#L232-L270)                                                  | `#9c6b63`     | **50 / 5**                     | "Where Stories and Blooms Unite"                                               |
| [api/settings/route.ts:33-68](../../app/api/settings/route.ts#L33-L68)                                | –             | –                              | + fields that don't exist in the schema (`heroTitle`, `instagramFeedEnabled`…) |
| [maintenance/page.tsx:21-31](../../app/maintenance/page.tsx#L21-L31)                                  | `#9a6a63`     | –                              | "Our Store"                                                                    |
| [api/admin/settings/route.ts:16-28](../../app/api/admin/settings/route.ts#L16-L28) (auto-created doc) | model default | model default                  | –                                                                              |

Which defaults a visitor sees depends on which code path rendered the component.

### 🟠 SET-02 – "Singleton" is not enforced

- `POST /api/admin/settings` creates a **new** document every time ([route.ts:58](../../app/api/admin/settings/route.ts#L58)). `SettingsStore.saveSettings` POSTs whenever `_id` is missing.
- Every reader uses `findOne({})`, which returns an arbitrary document when several exist.
- `DELETE /api/admin/settings/[id]` exists. After a delete, the next public GET silently re-creates defaults.
- Import upserts with `findOneAndUpdate({}, …)`, again "the first one".

**Fix:** a fixed key (`{ key: 'shop' }` with a unique index) and only `getSettings()` / `updateSettings()` functions. No create or delete API.

### 🟠 SET-03 – The "admin" endpoint is public, and has side effects on GET

`GET /api/admin/settings` has no auth, returns the full document (including SEO and tracking IDs, `updatedBy` user id), and **writes** to the DB if no document exists. The public storefront context depends on it, so it can't be locked down without breaking the site.
**Fix:** split into `getPublicSettings()` (a picked DTO) and `getAdminSettings()` (requires admin).

### 🟠 SET-04 – Maintenance mode is broken in four ways

1. **Middleware never checks it:** `config.matcher` is only `/admin/:path*` ([middleware.ts:71-78](../../middleware.ts#L71-L78)), and `checkMaintenanceMode` returns early for `/admin` ([middleware.ts:8](../../middleware.ts#L8)). So the check runs on zero routes.
2. Even if it ran, it fetches `/api/shop-settings` (no such route), and Mongoose can't run in the Edge middleware anyway.
3. The only working mechanism is client-side ([MaintenanceWrapper.tsx:25](../../app/components/MaintenanceWrapper.tsx#L25)). HTML, RSC payloads and **all APIs stay fully usable** (curl and orders still work), and the page flashes.
4. **Admin lockout:** the wrapper covers `/login`, so once maintenance is on, an admin who isn't already logged in sees the maintenance page and **cannot log in to turn it off**. The only exit is editing the DB.

Also: [maintenance/page.tsx:47](../../app/maintenance/page.tsx#L47) renders its own `<html><body>` _inside_ the root layout (invalid nesting / hydration errors). [MaintenanceToggle.tsx](../../app/admin/settings/components/MaintenanceToggle.tsx) calls `updateSettings` → `PUT /api/shop-settings` (404) and isn't rendered anywhere (dead code).

### 🟠 SET-05 – Saving settings doesn't propagate

After `PUT /api/admin/settings/[id]`:

- The homepage uses `unstable_cache(['shop-settings'], {revalidate: 7200, tags:['settings']})`, but **nothing ever calls `revalidateTag('settings')`**, so the homepage shows old settings for up to 2 hours.
- `ShopSettingsContext` isn't refreshed. The admin's own header and footer stay stale until reload.
- `/api/settings` keeps a per-instance 5-minute module cache (unused, but would be stale too).

### 🟠 SET-06 – Most settings have no effect

| Setting                                   | Effect today                                                                                                                         |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `shippingSettings.*`                      | ❌ checkout and Stripe use hardcoded 100/15 (BL-08)                                                                                  |
| `shippingSettings.enableLocalPickup`      | ❌ pickup always offered                                                                                                             |
| `paymentMethods` (stripe/paypal/bank/cod) | ❌ only Stripe exists; the others are selectable but not implemented                                                                 |
| `currency`                                | ⚠️ admin labels only, no conversion; Stripe is always EUR (BL-09)                                                                    |
| `timezone`                                | ❌ unused                                                                                                                            |
| `colors.*`                                | ⚠️ set as CSS variables client-side, but only **2 files** use `var(--color-primary)` while **57 files** hardcode `#9a6a63`/`#9c6b63` |
| `logo.favicon`                            | ❌ layout uses the static `/flowering_stories_logo.png`                                                                              |
| `logo.footerLogo`                         | ❌ not editable in the form                                                                                                          |
| `features.enableReviews`                  | ❌ never checked                                                                                                                     |
| `features.enableWishlist`                 | ❌ no wishlist exists                                                                                                                |
| `features.enableNotifications`            | ❌ unused                                                                                                                            |
| `features.enableNewsletter`               | ✅ homepage + footer                                                                                                                 |
| `features.maintenanceMode`                | ⚠️ client-only, see SET-04                                                                                                           |
| `seo.metaTitle/Description/keywords`      | ⚠️ homepage only; other pages don't use them                                                                                         |
| `seo.googleAnalytics/facebookPixel`       | ❌ never injected                                                                                                                    |
| `businessHours`                           | ⚠️ edited; check whether the footer displays them, otherwise unused                                                                  |
| `contact.*`, `socialMedia.*`              | ✅ footer / maintenance                                                                                                              |

### 🟡 SET-07 – The admin form has split state, so "unsaved changes" is unreliable

[SettingsForm.tsx:58-107](../../app/admin/settings/components/SettingsForm.tsx#L58-L107): `shopName`, `description`, `currency`, `tagline` and `businessHours` live in the zustand store, while colors, contact, social, SEO, shipping, features and payment methods live in **local `useState` copies**. These are re-synced by an effect keyed on `[settings.shopName, settings._id]` ([:172](../../app/admin/settings/components/SettingsForm.tsx#L172)).

- `hasUnsavedChanges()` compares only the store, so edits on the Colors, Contact, SEO, Shipping or Features tabs **don't trigger the unsaved-changes warning**, and pressing Back silently discards them.
- `handleSave` pushes local state into the store, then `await setTimeout(100)` before saving ([:184-201](../../app/admin/settings/components/SettingsForm.tsx#L184-L201)). This is a race-prone hack.
- Validation errors from the server come back per field (`issues[]`), but the UI shows only one generic string.
- `hasUnsavedChanges` uses `JSON.stringify` comparison, so key order matters.

### 🟡 SET-08 – Legacy / wrong store actions

- `setPaymentMethod` writes `paymentMethod` (singular, legacy) ([SettingsStore.ts:131-133](../../app/stores/SettingsStore.ts#L131-L133)), which the server strips.
- `setFreeShipping(enabled)` sets the threshold to `100` or `0` ([:135-143](../../app/stores/SettingsStore.ts#L135-L143)). A threshold of 0 means **everything ships free**, so the semantics are inverted.
- The currency select type excludes `GBP`, but the option is shown ([SettingsForm.tsx:416-422](../../app/admin/settings/components/SettingsForm.tsx#L416-L422)).

### 🟡 SET-09 – History and Revert are fake

[history/route.ts:17-30](../../app/api/admin/settings/history/route.ts#L17-L30) returns hardcoded mock data. "Revert" calls `/api/admin/settings/revert/:id` ([SettingsHistory.tsx:58](../../app/admin/settings/components/SettingsHistory.tsx#L58)), which doesn't exist. The UI presents this as a working feature.

### 🟡 SET-10 – Backup/import edge cases

- Export includes `_id`, timestamps and `updatedBy`. Import accepts them because the schema allows `_id`, but strips nothing before `findOneAndUpdate` (the `_id` mismatch can throw).
- Import replaces everything with no preview or diff, and no automatic backup of the current version.

### 🟢 SET-11 – Other

- Per-admin in-memory rate limit of 20 saves/hour ([settings/[id]/route.ts:12-31](../../app/api/admin/settings/%5Bid%5D/route.ts#L12-L31)) can block a legitimate admin during setup and doesn't work across instances.
- After the zod 4 upgrade, `errorMap` is invalid ([shoppingSettingsSchema.ts:102](../../lib/validators/shoppingSettingsSchema.ts#L102)) and fails typecheck.
- The zod and Mongoose definitions drift (e.g. zod allows `paymentMethod`/`freeShipping`; the model doesn't).
- `maintenance/page.tsx` injects colors via `dangerouslySetInnerHTML`. They're validated as hex today, but keep that guarantee if you change the schema.

---

## Proposed redesign

### Principles

1. **One read path, server-side:** `lib/settings/getSettings.ts`, cached with tag `settings`.
2. **One write path:** a Server Action per section, validated with zod, ending with `revalidateTag('settings')`.
3. **One type:** derived from the zod schema (`z.infer`). The Mongoose schema mirrors it. No other interfaces.
4. **Settings are passed down, not fetched by the client.** The root layout (Server Component) reads them and passes the **public DTO** into a client provider as `initialSettings`. No spinner, no client fetch.
5. **Only expose settings that do something.** Hide or remove `paymentMethods` (until a second provider exists), `timezone`, `enableWishlist` and `enableNotifications` until implemented.

### Shape

```ts
// lib/settings/schema.ts
export const generalSchema  = z.object({ shopName, description, tagline })
export const brandingSchema = z.object({ logo, colors })
export const shippingSchema = z.object({ freeShippingThresholdCents, shippingCostCents, enableLocalPickup })
export const featuresSchema = z.object({ enableReviews, enableNewsletter, maintenanceMode })
export const contactSchema  = z.object({ email, phone, address, socialMedia, businessHours })
export const seoSchema      = z.object({ metaTitle, metaDescription, keywords })
export const settingsSchema = generalSchema.merge(brandingSchema)… // single source of type
export type Settings = z.infer<typeof settingsSchema>
export const publicSettingsSchema = settingsSchema.omit({ /* internal */ })

// lib/settings/service.ts  (server-only)
export const getSettings = unstable_cache(async () => {
  const doc = await ShopSettings.findOneAndUpdate(
    { key: 'shop' }, { $setOnInsert: DEFAULTS }, { upsert: true, new: true, lean: true })
  return settingsSchema.parse(doc)        // guarantees shape
}, ['settings'], { tags: ['settings'] })

// app/admin/settings/actions.ts
'use server'
export async function updateShipping(input: unknown) {
  await requireAdmin()
  const data = shippingSchema.parse(input)
  await ShopSettings.updateOne({ key: 'shop' }, { $set: { shipping: data } })
  await SettingsVersion.create({ section: 'shipping', data, by: admin.id }) // real history
  revalidateTag('settings')
}
```

### Maintenance mode (working version)

- Store the flag in the settings doc **and** mirror it into something the Edge middleware can read cheaply: Vercel Edge Config, or a signed cookie, or simply check in the root layout server-side.
- The simplest correct option: in `app/(shop)/layout.tsx` (Server Component), `if (settings.maintenanceMode && session?.user.role !== 'admin') return <Maintenance/>`. Put `/login`, `/api/auth`, `/admin` and `/maintenance` **outside** the `(shop)` route group so the admin can always log in.
- APIs and Server Actions that mutate (checkout) also check the flag.

### Admin form

- One form library (react-hook-form + `zodResolver`), **one form per tab**, each saving its own section via its action. "Dirty" state comes from the form library (`formState.isDirty`). No zustand store is needed for settings at all.
- Uploads: signed Cloudinary upload, then save the URL. Disable save while uploading (already done).
- History: a `SettingsVersion` collection (section, before, after, by, at). Revert = apply `before`.

### Migration steps

1. Add `key: 'shop'` to the existing doc, delete extras, add a unique index.
2. Create `lib/settings/*`. Replace `app/page.tsx` `getShopSettings`, `/api/settings`, `/api/admin/settings` GET, and `ShopSettingsContext` fetch with `getSettings()` + provider `initialSettings`.
3. Make checkout/pricing read shipping from `getSettings()` (fixes BL-08).
4. Replace the form and store with per-section actions. Delete `SettingsStore`, `MaintenanceToggle`, the history mock, and `/api/admin/settings/[id]` DELETE.
5. Fix maintenance as described above. Delete the middleware maintenance code.
