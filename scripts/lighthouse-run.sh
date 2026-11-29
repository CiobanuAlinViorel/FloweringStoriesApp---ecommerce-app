#!/usr/bin/env bash
# Lighthouse baseline runner (ticket E0). See docs/before-baseline.md.
# Usage (from repo root, Git Bash):
#   BASE=https://flowering-stories-app-ecommerce-app.vercel.app \
#   OUT=docs/baseline/lighthouse/before \
#   PRODUCT_ID=6840197602560a64a9ac96d3 \
#   bash scripts/lighthouse-run.sh
# Then: node scripts/lighthouse-summary.cjs "$OUT" > "$OUT/summary.json"
set -u
export CHROME_PATH="${CHROME_PATH:-$LOCALAPPDATA/ms-playwright/chromium-1255/chrome-win64/chrome.exe}"
BASE="${BASE:-https://flowering-stories-app-ecommerce-app.vercel.app}"
OUT="${OUT:-docs/baseline/lighthouse/before}"
PRODUCT_ID="${PRODUCT_ID:-6840197602560a64a9ac96d3}"
RUNS="${RUNS:-5}"
mkdir -p "$OUT/mobile" "$OUT/desktop"
declare -A PAGES=( [home]="/" [listing]="/products/flowers" [product]="/products/$PRODUCT_ID" )
for page in home listing product; do
  url="$BASE${PAGES[$page]}"
  curl -s -o /dev/null "$url"   # warm-up so run 1 isn't a cold CDN/serverless start
  for run in $(seq 1 "$RUNS"); do
    for ff in mobile desktop; do
      extra=""; [ "$ff" = desktop ] && extra="--preset=desktop"
      npx --yes lighthouse@13.6.0 "$url" $extra \
        --only-categories=performance,accessibility,best-practices,seo \
        --output=html --output=json --output-path="$OUT/$ff/$page-run$run" \
        --chrome-flags="--headless=new" --quiet \
        && echo "ok $ff $page $run" || echo "FAIL $ff $page $run"
    done
  done
done
echo ALL_DONE
