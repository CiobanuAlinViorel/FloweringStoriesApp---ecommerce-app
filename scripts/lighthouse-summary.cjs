// Usage: node lh-summary.cjs <reportsDir>
const fs = require('fs');
const path = require('path');
const dir = process.argv[2];
const pages = ['home', 'listing', 'product'];
const ffs = ['mobile', 'desktop'];
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
const fmtMs = (v) => (v >= 1000 ? (v / 1000).toFixed(1) + ' s' : Math.round(v) + ' ms');

const out = { env: null, tables: {}, details: {} };
for (const ff of ffs) {
  out.tables[ff] = [];
  for (const page of pages) {
    const runs = [];
    for (let i = 1; i <= 5; i++) {
      const f = path.join(dir, ff, `${page}-run${i}.report.json`);
      if (!fs.existsSync(f)) continue;
      const r = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (r.runtimeError) {
        console.error('runtimeError', f, r.runtimeError.code);
        continue;
      }
      const a = r.audits;
      if (!out.env)
        out.env = {
          lighthouse: r.lighthouseVersion,
          ua: r.environment?.hostUserAgent,
          fetchTime: r.fetchTime,
          benchmarkIndex: r.environment?.benchmarkIndex,
        };
      runs.push({
        run: i,
        perf: Math.round(r.categories.performance.score * 100),
        a11y: Math.round(r.categories.accessibility.score * 100),
        bp: Math.round(r.categories['best-practices'].score * 100),
        seo: Math.round(r.categories.seo.score * 100),
        fcp: a['first-contentful-paint'].numericValue,
        lcp: a['largest-contentful-paint'].numericValue,
        tbt: a['total-blocking-time'].numericValue,
        cls: a['cumulative-layout-shift'].numericValue,
        si: a['speed-index'].numericValue,
        ttfb: a['server-response-time']?.numericValue,
        bytes: a['total-byte-weight']?.numericValue,
        requests: a['network-requests']?.details?.items?.length,
        unusedJs: a['unused-javascript']?.details?.overallSavingsBytes,
        lcpEl:
          a['largest-contentful-paint-element']?.details?.items?.[0]?.items?.[0]?.node?.snippet ??
          a['largest-contentful-paint-element']?.details?.items?.[0]?.node?.snippet,
        clsEls: (a['layout-shifts']?.details?.items ?? []).slice(0, 3).map((x) => x.node?.snippet),
      });
    }
    if (!runs.length) continue;
    // median run = run whose perf score is the median (Lighthouse's own convention)
    const m = median(runs.map((r) => r.perf));
    const mr = runs.find((r) => r.perf === m);
    const row = {
      page,
      n: runs.length,
      medianRun: mr.run,
      perf: m,
      perfRange: `${Math.min(...runs.map((r) => r.perf))}–${Math.max(...runs.map((r) => r.perf))}`,
      fcp: fmtMs(median(runs.map((r) => r.fcp))),
      lcp: fmtMs(median(runs.map((r) => r.lcp))),
      tbt: fmtMs(median(runs.map((r) => r.tbt))),
      cls: median(runs.map((r) => r.cls)).toFixed(3),
      si: fmtMs(median(runs.map((r) => r.si))),
      ttfb: fmtMs(median(runs.map((r) => r.ttfb ?? 0))),
      a11y: median(runs.map((r) => r.a11y)),
      bp: median(runs.map((r) => r.bp)),
      seo: median(runs.map((r) => r.seo)),
    };
    out.tables[ff].push(row);
    out.details[`${ff}/${page}`] = {
      bytesKB: Math.round(mr.bytes / 1024),
      requests: mr.requests,
      unusedJsKB: Math.round((mr.unusedJs ?? 0) / 1024),
      lcpEl: mr.lcpEl,
      clsEls: mr.clsEls,
    };
  }
}
console.log(JSON.stringify(out, null, 2));
