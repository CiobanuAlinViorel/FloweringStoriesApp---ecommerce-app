# E0 – "Before" baseline: Lighthouse / Core Web Vitals

Goal: measure the **current app, before any refactor**, so chapter 4 can compare "before" vs "after" with numbers.
Pages: **home**, **listing**, **product**. Form factors: **mobile + desktop**. Lighthouse reports (HTML + JSON) are kept **locally only** in `docs/baseline/lighthouse/before/` (git-ignored). This document is the versioned record of the results.

> Related audit items: REN-01 (site server-renders a spinner), REN-02 (theme FOUC), REN-04 (client-only listings, N+1), REN-05 (product page fetches its own API) – see [audit/04-rendering-performance.md](audit/04-rendering-performance.md).

**Status: ✅ done on 2026-11-29**. Results in §5, observations in §6.

---

## 1. What exactly is "before"?

| Item                              | Value                                                                                                                  |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Code measured                     | commit **`6448121`** ("Added Readme.md"), the last commit before the refactor work (Next 15.5, npm)                    |
| Where it runs                     | **live Vercel production**: <https://flowering-stories-app-ecommerce-app.vercel.app/>                                  |
| Proof that production = `6448121` | GitHub Deployments API: the latest `Production` deployment is `6448121`, created 2026-08-15T20:25:41Z                  |
| Why not the working tree          | it already contains the pnpm migration, Next 16, mongoose 9, zod 4 … (tickets F4, Q1). Those changes count as "after". |
| Database content at measurement   | 15 products (7 books, 4 flowers, 4 stationery)                                                                         |

Measuring production (not a local build) gives real Vercel CDN, edge region and serverless behaviour, which is what users get. The "after" run must also be measured **on a Vercel deployment** (production or a preview URL) with the same database content.

> Alternative (not used): run `6448121` locally with `git worktree add ../fs-baseline 6448121 && cd ../fs-baseline && npm ci && npm run build && npm run start`. Only use this if the "after" is also measured locally.

---

## 2. Pages measured

| Key       | URL                                                   | Why                        |
| --------- | ----------------------------------------------------- | -------------------------- |
| `home`    | `/`                                                   | landing page, REN-01/02/03 |
| `listing` | `/products/flowers`                                   | category listing, REN-04   |
| `product` | `/products/6840197602560a64a9ac96d3` ("Rose bouquet") | product detail, REN-05     |

**Use the same product id (`6840197602560a64a9ac96d3`) in the "after" run.**

---

## 3. Measurement settings (keep identical for "after")

| Setting     | Value                                                                                                                               |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Tool        | Lighthouse CLI **13.6.0** (pinned: `npx lighthouse@13.6.0`)                                                                         |
| Browser     | Playwright Chromium, HeadlessChrome **159.0.0.0** (`CHROME_PATH=$LOCALAPPDATA/ms-playwright/chromium-1255/chrome-win64/chrome.exe`) |
| Mobile      | Lighthouse default: emulated Moto G Power, simulated slow 4G, 4× CPU slowdown                                                       |
| Desktop     | `--preset=desktop`                                                                                                                  |
| Categories  | performance, accessibility, best-practices, seo                                                                                     |
| Runs        | **5 per page per form factor** (30 total), **median** reported                                                                      |
| Warm-up     | one `curl` per page before run 1, so the first run doesn't measure a cold serverless start                                          |
| Machine     | Windows 11 Pro, Node 26.10.0, Lighthouse `benchmarkIndex` ≈ 1909                                                                    |
| Date / time | 2026-11-29, ~14:57–15:10 UTC                                                                                                        |

**Median method:** the performance score is the median of the 5 scores, and each metric (FCP, LCP, …) is the median of its own 5 values. The "median run" column is the run whose score equals the median. Open that HTML report to see a representative run.

---

## 4. How to reproduce

From the repo root (Git Bash):

```bash
BASE=https://flowering-stories-app-ecommerce-app.vercel.app \
OUT=docs/baseline/lighthouse/before \
PRODUCT_ID=6840197602560a64a9ac96d3 \
bash scripts/lighthouse-run.sh                       # ~12 min, prints "ok <ff> <page> <run>"

node scripts/lighthouse-summary.cjs docs/baseline/lighthouse/before \
  > docs/baseline/lighthouse/before/summary.json     # medians + details
```

- [scripts/lighthouse-run.sh](../scripts/lighthouse-run.sh) does the 5 × 3 × 2 runs and writes `<ff>/<page>-run<N>.report.{html,json}`.
- [scripts/lighthouse-summary.cjs](../scripts/lighthouse-summary.cjs) computes the medians for §5 and the details for §6.
- For **"after"**: same command with `OUT=docs/baseline/lighthouse/after` and `BASE=<new deployment URL>`.

### Why no INP?

INP (Interaction to Next Paint) is a **field** metric that needs real users. In a lab run, **TBT** (Total Blocking Time) is the stand-in for responsiveness. The site has too little traffic for CrUX / PageSpeed Insights field data.

---

## 5. Results (median of 5 runs)

Raw numbers: `docs/baseline/lighthouse/before/summary.json` (local, git-ignored).

### Mobile

| Page    | Perf   | (range) | FCP    | LCP          | TBT          | CLS   | Speed Index | TTFB  | A11y | Best pr. | SEO | Median run |
| ------- | ------ | ------- | ------ | ------------ | ------------ | ----- | ----------- | ----- | ---- | -------- | --- | ---------- |
| home    | **53** | 48–55   | 961 ms | 🔴 **4.2 s** | 🔴 **5.1 s** | 0.000 | 4.6 s       | 34 ms | 87   | 96       | 100 | run3       |
| listing | **58** | 57–61   | 955 ms | 🔴 **4.2 s** | 🔴 **1.5 s** | 0.000 | 4.0 s       | 34 ms | 85   | 96       | 100 | run1       |
| product | **66** | 65–74   | 939 ms | 🟠 **3.1 s** | 🔴 **2.3 s** | 0.000 | 2.6 s       | 33 ms | 85   | 100      | 100 | run4       |

### Desktop

| Page    | Perf   | (range) | FCP    | LCP    | TBT           | CLS   | Speed Index | TTFB  | A11y | Best pr. | SEO | Median run |
| ------- | ------ | ------- | ------ | ------ | ------------- | ----- | ----------- | ----- | ---- | -------- | --- | ---------- |
| home    | **76** | 66–89   | 287 ms | 918 ms | 🔴 **477 ms** | 0.000 | 1.9 s       | 33 ms | 92   | 96       | 100 | run2       |
| listing | **80** | 76–85   | 288 ms | 933 ms | 🟠 **400 ms** | 0.005 | 1.5 s       | 34 ms | 88   | 96       | 100 | run2       |
| product | **76** | 71–98   | 280 ms | 760 ms | 🔴 **539 ms** | 0.003 | 1.4 s       | 33 ms | 85   | 100      | 100 | run4       |

Thresholds (Google "good" band): **LCP ≤ 2.5 s · CLS ≤ 0.1 · INP ≤ 200 ms** (lab proxy: TBT ≤ 200 ms). 🔴 = poor, 🟠 = needs improvement (Lighthouse scoring curves).

### Page weight (median run)

| Page    | Mobile: transfer / requests | Desktop: transfer / requests | Unused JS (est.) |
| ------- | --------------------------- | ---------------------------- | ---------------- |
| home    | 646 KB / 42                 | 768 KB / 62                  | 54 KB            |
| listing | 646 KB / 49                 | 634 KB / 61                  | 54 KB            |
| product | 585 KB / 41                 | 652 KB / 53                  | 54 KB            |

---

## 6. Observations (for chapter 4)

1. **JavaScript is the main bottleneck, not the network.** TTFB is ~33 ms everywhere (Vercel CDN cache HIT) and FCP is < 1 s, yet mobile TBT is 1.5–5.1 s. Main-thread work on mobile is **7.4 s (home)**, 3.9 s (listing), 4.2 s (product). The largest share is "Unattributable" script time (4.5 s on home), plus two shared Next/React chunks (~1.0–1.4 s each). This fits REN-01: the page ships a client shell (spinner) and then builds the content on the client.
2. **The server sends a spinner.** All three pages contain `animate-spin` in the raw server HTML (REN-01). The `/products/flowers` HTML is only **~10 KB and contains no product names**, so the listing is fully client-rendered (REN-04). Search engines and the first paint see no products.
3. **The LCP elements show the client-rendering cost:**
   - home: the hero `<img alt="Flowering Stories hero image…">`. LCP breakdown: TTFB 121 ms, resource load delay 640 ms, load 97 ms, **element render delay 1286 ms**. The image arrives quickly but waits for JS before it is painted. No `fetchpriority="high"` on the preload.
   - listing: the `<h1>` "Premium Flowers Collection". The product cards come later, after a client fetch, so LCP is a heading and not product content.
   - product: the product `<img alt="Rose bouquet">`. The LCP-discovery check fails: no `fetchpriority="high"`. The product data is loaded through the page's own API (REN-05).
4. **CLS is good (≤ 0.005).** The theme-colour flash (REN-02) changes colours, not layout, so CLS doesn't show it. Document it with a screenshot or video if needed. Desktop listing/product have tiny shifts on `<main>` and the product info card.
5. **Mobile vs desktop:** desktop LCP is fine (< 1 s) and scores are 76–80. The problem shows up on mid-range phones (4× CPU slowdown): every page fails LCP and TBT on mobile.
6. **Accessibility 85–92**, with the same failing audits on every page: `button-name` (icon buttons without labels), `link-name`, `color-contrast`, and `heading-order` (listing, product) → UX tickets. **SEO 100 / Best practices 96–100** (Lighthouse's SEO audit only checks meta tags and crawlability, not whether content is server-rendered, see point 2).
7. **Variance:** mobile scores are stable (range ≤ 9 points). Desktop home/product vary more (66–89, 71–98), so compare **medians**, not single runs.

**Targets for "after"** (suggested for chapter 4): mobile LCP ≤ 2.5 s and TBT ≤ 200–300 ms on all three pages, product names in the server HTML of listing/product, A11y ≥ 95.

---

## 7. Checklist

- [x] Confirm production runs `6448121` (GitHub Deployments API)
- [x] Product id chosen: `6840197602560a64a9ac96d3`
- [x] 5 × mobile + 5 × desktop runs for home, listing, product (30/30 succeeded)
- [x] Reports saved locally under `docs/baseline/lighthouse/before/` (~40 MB HTML + JSON + `summary.json`), git-ignored via `.gitignore`
- [x] Median tables (§5) and observations (§6) filled in
- [ ] Commit this file + scripts (`E0: before baseline`), reports stay out of git
- [ ] "After" run: same command with `OUT=docs/baseline/lighthouse/after` on the refactored deployment
