// AI setup discovery for the SnR Gold monitor.
// Looks at every closed candle, describes it with simple chart "building blocks" (zone touch, sweep, wick, engulfing,
// EMA50 pullback, breakout, momentum, session...), tries combinations of 2-3 blocks for BUY and SELL, and keeps only the
// combinations that made money on the older 75% of candles AND on the newest 25% it did not learn from.
// Pure functions, runs in the browser and in node. Education only, not financial advice.
(function (root) {
  'use strict';

  // trig = the candle event that fires the setup; every setup needs at least one
  const BLOCKS = [
    { id: 'zA', ms: 'zone besar', en: 'main zone' },
    { id: 'zB', ms: 'zone kecil', en: 'small zone' },
    { id: 'fresh', ms: 'zone baru', en: 'fresh zone' },
    { id: 'flip', ms: 'zone flip (retest)', en: 'flipped zone (retest)' },
    { id: 'sweep', ms: 'sweep & reclaim', en: 'sweep & reclaim', trig: 1 },
    { id: 'wick', ms: 'wick panjang', en: 'long wick', trig: 1 },
    { id: 'engulf', ms: 'engulfing', en: 'engulfing', trig: 1 },
    { id: 'strong', ms: 'candle kuat', en: 'strong candle', trig: 1 },
    { id: 'emaTouch', ms: 'pullback EMA50', en: 'EMA50 pullback', trig: 1 },
    { id: 'brk', ms: 'pecah high/low 10 candle', en: '10-candle breakout', trig: 1 },
    { id: 'inBrk', ms: 'pecah inside bar', en: 'inside-bar break', trig: 1 },
    { id: 'emaWith', ms: 'ikut trend EMA50', en: 'with EMA50 trend' },
    { id: 'emaAgainst', ms: 'lawan EMA50', en: 'against EMA50' },
    { id: 'fastIn', ms: 'harga datang laju', en: 'price came in fast' },
    { id: 'momWith', ms: 'momentum ikut arah', en: 'momentum with you' },
    { id: 'asia', ms: 'sesi Asia', en: 'Asia session' },
    { id: 'london', ms: 'sesi London', en: 'London session' },
    { id: 'ny', ms: 'sesi New York', en: 'New York session' },
    { id: 'big', ms: 'candle besar', en: 'big candle' },
    // top-down blocks from D1 / H4 / H1 (ai-context.js)
    { id: 'd1With', ms: 'D1 ikut arah', en: 'D1 with you' },
    { id: 'd1Against', ms: 'D1 lawan arah', en: 'D1 against you' },
    { id: 'h4With', ms: 'H4 ikut arah', en: 'H4 with you' },
    { id: 'h4Against', ms: 'H4 lawan arah', en: 'H4 against you' },
    { id: 'h1Brk', ms: 'H1 baru pecah struktur', en: 'H1 just broke structure' },
    { id: 'h1Pull', ms: 'pullback ke EMA50 H1', en: 'pullback to H1 EMA50' },
    { id: 'h4Lvl', ms: 'di level swing H4', en: 'at an H4 swing level' },
    { id: 'pdSweep', ms: 'sweep high/low semalam', en: 'sweep of yesterday high/low', trig: 1 },
    { id: 'align3', ms: 'D1+H4+H1 sependapat', en: 'D1+H4+H1 agree' },
  ];
  const IDX = {}; BLOCKS.forEach((b, k) => (IDX[b.id] = k));
  const TRIG = BLOCKS.reduce((m, b, k) => (b.trig ? m | (1 << k) : m), 0);
  const SESS = (1 << IDX.asia) | (1 << IDX.london) | (1 << IDX.ny);
  const bit = (id) => 1 << IDX[id];
  // pairs that never go together in one setup
  const CLASH = [bit('zA') | bit('zB'), bit('emaWith') | bit('emaAgainst'), bit('d1With') | bit('d1Against'), bit('h4With') | bit('h4Against'),
    bit('align3') | bit('d1With'), bit('align3') | bit('d1Against'), bit('align3') | bit('h4With'), bit('align3') | bit('h4Against')];
  const clash = (m) => CLASH.some((c) => (m & c) === c);

  function hourMyt(t) { return new Date((t + 8 * 3600) * 1000).getUTCHours(); }

  // bitmask of blocks for bar i, side 1 = BUY, -1 = SELL (SELL is the mirror of BUY)
  function blocks(B, atr, ema, rec, i, side, cx) {
    if (i < 12) return 0;
    const b = B[i], p = B[i - 1], A = atr[i], E = ema[i];
    if (!(A > 0)) return 0;
    const up = side === 1;
    // mirror prices so one set of BUY rules serves both sides
    const H = (x) => (up ? x.h : -x.l), L = (x) => (up ? x.l : -x.h), O = (x) => (up ? x.o : -x.o), C = (x) => (up ? x.c : -x.c);
    const rng = b.h - b.l || 1e-9;
    let m = 0;
    const set = (id) => { m |= 1 << IDX[id]; };
    const zr = rec && rec[i] ? (up ? rec[i].s : rec[i].r) : null;
    if (zr) {
      const zHi = up ? zr.hi : -zr.lo, zLo = up ? zr.lo : -zr.hi;
      const touch = L(b) <= zHi + 0.1 * A && L(b) >= zLo - A && C(b) >= zLo - 0.2 * A;
      if (touch) {
        set(zr.src === 1 ? 'zA' : 'zB');
        if (zr.test === 0) set('fresh');
        if (zr.flip >= 1) set('flip');
        if (L(b) < zLo && C(b) > zLo) set('sweep');
      }
    }
    const body = Math.abs(b.c - b.o);
    const lowWick = (Math.min(O(b), C(b)) - L(b)), clv = (C(b) - L(b)) / rng;
    if (lowWick >= 0.45 * rng && clv >= 0.5) set('wick');
    if (C(b) > O(b) && C(p) < O(p) && C(b) >= O(p) && O(b) <= C(p)) set('engulf');
    if (C(b) > O(b) && clv >= 0.75 && body >= 0.55 * rng) set('strong');
    const Ee = up ? E : -E, E3 = up ? ema[i - 3] : -ema[i - 3];
    if (E > 0 && L(b) <= Ee + 0.1 * A && C(b) > Ee && C(b) > O(b)) set('emaTouch');
    let hh = -1e18; for (let k = i - 10; k < i; k++) hh = Math.max(hh, H(B[k]));
    if (C(b) > hh) set('brk');
    const q = B[i - 2];
    if (H(p) <= H(q) && L(p) >= L(q) && C(b) > H(p)) set('inBrk');
    if (E > 0) { if (C(b) > Ee && Ee > E3) set('emaWith'); if (C(b) < Ee) set('emaAgainst'); }
    if (C(p) - C(B[i - 4]) <= -0.8 * A) set('fastIn');
    if (C(b) - C(B[i - 3]) >= 0.5 * A) set('momWith');
    const h = hourMyt(b.t);
    if (h >= 7 && h < 15) set('asia'); else if (h >= 15 && h < 20) set('london'); else if (h >= 20 || h < 2) set('ny');
    if (rng >= 1.3 * A) set('big');
    const x = cx && cx[i];
    if (x) {
      if (x.d === side) set('d1With'); else if (x.d === -side) set('d1Against');
      if (x.h4 === side) set('h4With'); else if (x.h4 === -side) set('h4Against');
      if (x.brk1 === side) set('h1Brk');
      if (x.pull1 && x.h1 === side) set('h1Pull');
      const lv = up ? x.sup4 : x.res4;
      if (lv === lv && Math.abs((up ? b.l : b.h) - lv) <= 0.3 * x.a4) set('h4Lvl');
      if (up ? (b.l < x.pdl && b.c > x.pdl) : (b.h > x.pdh && b.c < x.pdh)) set('pdSweep');
      if (x.d === side && x.h4 === side && x.h1 === side) set('align3');
    }
    return m;
  }

  // entry at the close, SL beyond the last 2 candles (0.6-2 ATR), TP 1R, spread paid. null = not enough bars yet
  function plan(B, atr, i, side) {
    const b = B[i], p = B[i - 1], A = atr[i];
    if (!p || !(A > 0)) return null;
    let sl = side === 1 ? Math.min(b.l, p.l) - 0.15 * A : Math.max(b.h, p.h) + 0.15 * A;
    let risk = Math.abs(b.c - sl);
    if (risk < 0.6 * A) { risk = 0.6 * A; sl = b.c - side * risk; }
    if (risk > 2 * A) return null;
    return { en: b.c, sl, tp: b.c + side * risk, risk };
  }
  function result(B, atr, i, side, spread) {
    if (i + 41 > B.length) return null;
    const P = plan(B, atr, i, side);
    if (!P) return undefined;
    const cost = spread / P.risk;
    for (let k = i + 1; k <= i + 40; k++) {
      const x = B[k];
      if (side === 1 ? x.l <= P.sl : x.h >= P.sl) return -1 - cost;
      if (side === 1 ? x.h >= P.tp : x.l <= P.tp) return 1 - cost;
    }
    return (B[i + 40].c - P.en) * side / P.risk - cost;
  }

  function nameOf(mask, lang) {
    const out = [];
    for (let k = 0; k < BLOCKS.length; k++) if (mask & (1 << k)) out.push(BLOCKS[k]);
    out.sort((a, b) => (b.trig || 0) - (a.trig || 0));
    return out.map((b) => (lang === 'ms' ? b.ms : b.en)).join(' + ');
  }

  function stats(list) {
    const n = list.length; let w = 0, r = 0;
    for (const v of list) { if (v > 0) w++; r += v; }
    return { n, w: n ? w / n : 0, r: n ? r / n : 0 };
  }

  // occurrences of a setup (mask) for one side, at least `gap` bars apart
  function occurrences(M, mask, from, to, gap) {
    const out = []; let last = -1e9;
    for (let i = from; i < to; i++) if ((M[i] & mask) === mask) { if (i - last >= gap) { out.push(i); last = i; } }
    return out;
  }

  // the search. data: {B, atr, ema, rec, spread}. Returns {found: [...], tried, perDay}
  function discover(data, opt) {
    const o = Object.assign({ minTrain: 30, minTest: 10, trainR: 0.1, testR: 0.05, keep: 6, gap: 3 }, opt || {});
    const { B, atr, ema, rec, spread, cx } = data;
    const N = B.length, cut = Math.floor(N * 0.75);
    const M = { 1: new Uint32Array(N), '-1': new Uint32Array(N) }, R = { 1: new Float32Array(N), '-1': new Float32Array(N) };
    for (const side of [1, -1]) {
      for (let i = 0; i < N; i++) {
        const r = result(B, atr, i, side, spread);
        if (r == null) { R[side][i] = NaN; continue; }  // also undefined (no valid plan)
        R[side][i] = r;
        M[side][i] = blocks(B, atr, ema, rec, i, side, cx);
      }
    }
    // candidate masks: 1-2 triggers + up to 2 context blocks, max 3 blocks, at most one session
    const nb = BLOCKS.length, masks = [];
    for (let a = 0; a < nb; a++) for (let b = a + 1; b < nb; b++) {
      const m2 = (1 << a) | (1 << b);
      if ((m2 & TRIG) && !clash(m2)) masks.push(m2);
      for (let c = b + 1; c < nb; c++) {
        const m3 = m2 | (1 << c);
        if (!(m3 & TRIG)) continue;
        const ss = m3 & SESS; if (ss & (ss - 1)) continue;
        if (clash(m3)) continue;
        masks.push(m3);
      }
    }
    const cand = [];
    for (const side of [1, -1]) {
      const Ms = M[side], Rs = R[side];
      for (const mask of masks) {
        const occ = occurrences(Ms, mask, 12, cut, o.gap).filter((i) => !isNaN(Rs[i]));
        if (occ.length < o.minTrain) continue;
        const tr = stats(occ.map((i) => Rs[i]));
        if (tr.r < o.trainR || tr.w < 0.5) continue;
        const h = occ.length >> 1, h1 = stats(occ.slice(0, h).map((i) => Rs[i])), h2 = stats(occ.slice(h).map((i) => Rs[i]));
        if (h1.r <= 0 || h2.r <= 0) continue; // must work in both halves of the learning data
        cand.push({ side, mask, train: tr, occ, score: tr.r * Math.sqrt(tr.n) });
      }
    }
    cand.sort((a, b) => b.score - a.score);
    const found = [];
    for (const c of cand.slice(0, 60)) {
      const occT = occurrences(M[c.side], c.mask, cut, N, o.gap).filter((i) => !isNaN(R[c.side][i]));
      const te = stats(occT.map((i) => R[c.side][i]));
      if (te.n < o.minTest || te.r < o.testR) continue;
      // skip near-duplicates of a setup already kept
      const set = new Set(c.occ);
      if (found.some((f) => f.side === c.side && (f.occ.filter((i) => set.has(i)).length / Math.min(f.occ.length, c.occ.length)) > 0.4)) continue;
      found.push(Object.assign(c, { test: te, all: stats(c.occ.concat(occT).map((i) => R[c.side][i])) }));
      if (found.length >= o.keep) break;
    }
    const days = new Set(B.map((b) => Math.floor((b.t + 8 * 3600) / 86400))).size || 1;
    return {
      tried: masks.length * 2, passedTrain: cand.length, days,
      found: found.map((f) => ({
        id: (f.side === 1 ? 'B' : 'S') + f.mask.toString(36), side: f.side, mask: f.mask,
        ms: nameOf(f.mask, 'ms'), en: nameOf(f.mask, 'en'),
        train: f.train, test: f.test, all: f.all, perDay: +((f.occ.length + Math.round(f.test.n)) / days).toFixed(2),
      })),
      M, R,
    };
  }

  // live check on the chart bars: every bar where a setup fired
  function scan(data, setup, from) {
    const { B, atr, ema, rec, cx } = data, out = [];
    let last = -1e9;
    for (let i = Math.max(12, from || 0); i < B.length; i++) {
      if ((blocks(B, atr, ema, rec, i, setup.side, cx) & setup.mask) !== setup.mask) continue;
      if (i - last < 3) continue;
      last = i;
      const P = plan(B, atr, i, setup.side);
      if (P) out.push(Object.assign({ i, t: B[i].t, side: setup.side, id: setup.id }, P));
    }
    return out;
  }

  const api = { BLOCKS, blocks, plan, result, discover, scan, nameOf, stats, occurrences };
  if (typeof module !== 'undefined') module.exports = api; else root.AIDiscover = api;
})(this);
