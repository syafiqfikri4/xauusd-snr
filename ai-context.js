// Top-down context for the AI: what D1, H4 and H1 looked like at each chart candle.
// Only higher-timeframe candles that had already CLOSED at that moment are used, so the study never sees the future.
// Pure functions, runs in the browser and in node. Education only, not financial advice.
(function (root) {
  'use strict';
  const SEC = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D: 86400 };

  function ema(B, n) {
    const out = new Array(B.length).fill(NaN), k = 2 / (n + 1);
    let prev = NaN, sum = 0;
    for (let i = 0; i < B.length; i++) {
      if (i < n) { sum += B[i].c; if (i === n - 1) { prev = sum / n; out[i] = prev; } }
      else { prev = B[i].c * k + prev * (1 - k); out[i] = prev; }
    }
    return out;
  }
  function atr(B, n) {
    const out = new Array(B.length).fill(NaN);
    let prev = NaN, sum = 0;
    for (let i = 0; i < B.length; i++) {
      const b = B[i], tr = i === 0 ? b.h - b.l : Math.max(b.h - b.l, Math.abs(b.h - B[i - 1].c), Math.abs(b.l - B[i - 1].c));
      if (i < n) { sum += tr; if (i === n - 1) { prev = sum / n; out[i] = prev; } }
      else { prev = (prev * (n - 1) + tr) / n; out[i] = prev; }
    }
    return out;
  }
  // trend of a timeframe at its bar k: 1 up, -1 down, 0 flat (close vs EMA50 and EMA50 slope)
  function trendAt(P, k) {
    if (k < 3 || isNaN(P.e[k]) || isNaN(P.e[k - 3])) return 0;
    const c = P.B[k].c, e = P.e[k], s = e - P.e[k - 3];
    return c > e && s > 0 ? 1 : c < e && s < 0 ? -1 : 0;
  }
  function prep(B) {
    if (!B || !B.length) return null;
    const P = { B, e: ema(B, 50), a: atr(B, 14), brk: new Int8Array(B.length), pl: [], ph: [] };
    // closed beyond the previous 20 candles' range
    for (let k = 20; k < B.length; k++) {
      let hh = -1e18, ll = 1e18;
      for (let j = k - 20; j < k; j++) { if (B[j].h > hh) hh = B[j].h; if (B[j].l < ll) ll = B[j].l; }
      P.brk[k] = B[k].c > hh ? 1 : B[k].c < ll ? -1 : 0;
    }
    // swing points (3 candles each side), listed by the bar where they are confirmed
    const N = 3;
    for (let k = 2 * N; k < B.length; k++) {
      const c = k - N; let lo = true, hi = true;
      for (let j = c - N; j <= c + N; j++) {
        if (j === c) continue;
        if (B[j].l <= B[c].l) lo = false;
        if (B[j].h >= B[c].h) hi = false;
      }
      if (lo) P.pl.push({ k, v: B[c].l });
      if (hi) P.ph.push({ k, v: B[c].h });
    }
    return P;
  }

  // ctx: {D: bars, H4: bars, H1: bars}. Returns one state object per chart bar.
  function build(chart, chartTf, ctx) {
    const P = { D: prep(ctx.D), H4: prep(ctx.H4), H1: prep(ctx.H1) };
    const ptr = { D: -1, H4: -1, H1: -1 }, sec = SEC[chartTf] || 300;
    const out = new Array(chart.length);
    for (let i = 0; i < chart.length; i++) {
      const ref = chart[i].t + sec; // the chart candle's close time
      const k = {};
      for (const tf of ['D', 'H4', 'H1']) {
        const p = P[tf]; if (!p) { k[tf] = -1; continue; }
        while (ptr[tf] + 1 < p.B.length && p.B[ptr[tf] + 1].t + SEC[tf] <= ref) ptr[tf]++;
        k[tf] = ptr[tf];
      }
      const c = chart[i].c, s = {};
      s.d = k.D >= 0 ? trendAt(P.D, k.D) : 0;
      s.h4 = k.H4 >= 0 ? trendAt(P.H4, k.H4) : 0;
      s.h1 = k.H1 >= 0 ? trendAt(P.H1, k.H1) : 0;
      if (k.H1 >= 2) { const b = P.H1.brk; s.brk1 = b[k.H1] || b[k.H1 - 1] || b[k.H1 - 2]; s.pull1 = Math.abs(c - P.H1.e[k.H1]) <= 0.5 * P.H1.a[k.H1]; } else { s.brk1 = 0; s.pull1 = false; }
      if (k.H4 >= 0) {
        const a4 = P.H4.a[k.H4], kk = k.H4;
        let sup = NaN, res = NaN;
        for (let j = P.H4.pl.length - 1; j >= 0; j--) { const q = P.H4.pl[j]; if (q.k > kk) continue; if (kk - q.k > 120) break; if (q.v <= c + 0.3 * a4 && (isNaN(sup) || q.v > sup)) sup = q.v; }
        for (let j = P.H4.ph.length - 1; j >= 0; j--) { const q = P.H4.ph[j]; if (q.k > kk) continue; if (kk - q.k > 120) break; if (q.v >= c - 0.3 * a4 && (isNaN(res) || q.v < res)) res = q.v; }
        s.sup4 = sup; s.res4 = res; s.a4 = a4;
      } else { s.sup4 = NaN; s.res4 = NaN; s.a4 = NaN; }
      if (k.D >= 0) { s.pdh = P.D.B[k.D].h; s.pdl = P.D.B[k.D].l; } else { s.pdh = NaN; s.pdl = NaN; }
      out[i] = s;
    }
    return out;
  }

  // a simple picture of every timeframe right now, for the TF map
  function snapshot(byTf) {
    const out = {};
    for (const tf of ['D', 'H4', 'H1', 'M15', 'M5']) {
      const B = byTf[tf]; if (!B || B.length < 60) continue;
      const P = prep(B), k = B.length - 1;
      out[tf] = { trend: trendAt(P, k), ema: P.e[k], c: B[k].c, brk: P.brk[k] || P.brk[k - 1] || P.brk[k - 2], cl: B.slice(-60).map((b) => b.c), em: P.e.slice(-60) };
    }
    return out;
  }

  const api = { build, snapshot, prep, trendAt, SEC };
  if (typeof module !== 'undefined') module.exports = api; else root.AIContext = api;
})(this);
