// Zone Jurnal: JS port of pine/Zone_Jurnal_v1_9.pine (same rules, checked against it on real XAUUSD M5 candles).
// H1 zones built from M5 candles: Swing (yellow), FVG (blue), Fibo 61.8-78.6 (purple). Score n/3 = kinds of zone that overlap.
// Confirm (C): after price enters a zone, an M5 candle closes beyond the high/low of the previous 6 candles.
// Only closed candles are used, so marks do not disappear. IN TESTING: not proven profitable.
// The demo account (demo.js) can auto-trade the M5 confirms; the M1 early sign is never traded.
(function () {
'use strict';
const PIP = 0.1, LIFE = 1440, WARM = 2400, HIST = 5000, KEEP = 8000;
const COL = { 1: '#ffb52e', 2: '#3d9bff', 3: '#b57bff', buy: '#c8ff3d', sell: '#ff4fd8', wait: '#ffffff', brk: '#ff8a80' };
const NAME = { 1: 'Swing', 2: 'FVG', 3: 'Fibo' };

// ---------- engine ----------
// how many kinds of zone overlap zone z (itself included), among the zones in `list` alive at bar `now`
function score(list, z, now) {
  const lo = Math.min(z.n, z.f) - 0.5 * z.u, hi = Math.max(z.n, z.f) + 0.5 * z.u, kinds = new Set([z.k]);
  for (const q of list) if (q.d === z.d && now - q.b <= LIFE && Math.max(q.n, q.f) >= lo && Math.min(q.n, q.f) <= hi) kinds.add(q.k);
  return kinds.size;
}
// bars: closed M5 candles {t (s), o, h, l, c}; next: the forming candle, if any (only its time and open are used)
function run(bars, O, next) {
  const sp = O.spread * PIP, half = O.exit === 'half', use = { 1: O.swing, 2: O.fvg, 3: O.fibo };
  const signals = [], breaks = [], trades = [], all = [], wait = new Map(), trend = [];
  let zones = [], tr = null, ema = NaN, id = 0;
  let H = [], cur = null, pC = NaN, atr = NaN, nH = 0, lastHi = null, lastLo = null;
  const N = bars.length;
  const enter = (g, open, i) => { // test trade at the open of the candle after the confirm
    const e = open * g.side + (g.side > 0 ? sp : 0), sl = g.f * g.side - 2.5 * g.u, r = e - sl;
    if (r >= 0.5 * g.u) tr = { side: g.side, sc: g.sc, i, t: g.t, e, sl, tp: e + r, r, half: false };
  };
  for (let p = 0; p < N; p++) {
    const B = bars[p], A = bars[p - 1], nx = bars[p + 1] || next || { t: B.t + 300, o: null };
    // 1. the open test trade
    if (tr) {
      const xe = tr.side > 0 ? 0 : sp, L = (tr.side > 0 ? B.l : -B.h) - xe, Hh = (tr.side > 0 ? B.h : -B.l) - xe;
      let res = null;
      if (L <= tr.sl) res = tr.half ? 1.5 : tr.sl - tr.e;
      else if (Hh >= tr.tp) res = tr.half ? 1.5 + 0.5 * (tr.tp - tr.e) : half ? 0.5 * Math.min(3, tr.r) + 0.5 * (tr.tp - tr.e) : tr.tp - tr.e;
      else if (half && !tr.half && Hh >= tr.e + 3) { tr.half = true; tr.sl = tr.e; if (L <= tr.sl) res = 1.5; }
      if (res == null && p - tr.i >= 2880) res = (tr.half ? 1.5 : 0) + (tr.half ? 0.5 : 1) * (B.c * tr.side - xe - tr.e);
      if (res != null) { tr.res = res / PIP; tr.end = B.t; trades.push(tr); tr = null; }
    }
    // 2. zones touched, confirmed, broken
    let mx = NaN, mn = NaN, g = null, brk = 0, w = 0;
    if (p >= 6) { mx = -Infinity; mn = Infinity; for (let j = 1; j <= 6; j++) { mx = Math.max(mx, bars[p - j].h); mn = Math.min(mn, bars[p - j].l); } }
    const up = !A || isNaN(ema) ? 0 : A.c > ema ? 1 : A.c < ema ? -1 : 0;
    for (const z of zones) if (z.s === 0 && p > z.b && (z.d > 0 ? B.l + sp : -B.h) <= z.n * z.d) {
      const ok = p > WARM && (!O.trend || up === z.d);
      z.s = ok ? 1 : 2; z.e = ok ? p : 0; z.sc = score(zones, z, p); if (!ok) z.used = p;
    }
    for (let i = zones.length - 1; i >= 0; i--) {
      const z = zones[i], s = z.d, nr = z.n * s, fr = z.f * s, L = s > 0 ? B.l : -B.h, Hh = s > 0 ? B.h : -B.l, C = B.c * s;
      const dead = L <= fr - 2.5 * z.u;
      if (z.s === 1) {
        if (dead || (p > z.e && Hh >= nr + 3 * z.u) || C >= nr + 3 * z.u || p - z.e >= LIFE) { z.s = 2; z.used = p; }
        else {
          if (L <= nr) w = s;
          if (C > (s > 0 ? mx : -mn) && C > nr) {
            z.s = 2; z.used = p;
            if (z.sc >= O.minSc && (!g || z.sc > g.sc || (z.sc === g.sc && z.k < g.k))) g = { t: B.t, i: p, c: B.c, side: s, sc: z.sc, k: z.k, n: z.n, f: z.f, zt: z.t, u: z.u };
          }
        }
      }
      if (C < fr && A && A.c * s >= fr && z.e > 0) brk = s;
      if (p > z.b && (dead || (z.s !== 1 && p - z.b > LIFE))) { z.gone = p; zones.splice(i, 1); }
    }
    if (w) wait.set(B.t, w);
    if (brk) breaks.push({ t: B.t, side: brk });
    // 3. test trade entry at the next open
    if (g) { signals.push(g); if (!tr && nx.o != null) enter(g, nx.o, p + 1); }
    // 4. trend and H1 candles built from M5
    ema = isNaN(ema) ? B.c : ema + (B.c - ema) * 2 / 2401;
    trend.push(B.c > ema ? 1 : -1);
    const bh = Math.max(B.o, B.c), bl = Math.min(B.o, B.c);
    if (!cur) cur = { t: B.t, h: B.h, l: B.l, bh, bl };
    else { if (B.h > cur.h) { cur.h = B.h; cur.bh = bh; } if (B.l < cur.l) { cur.l = B.l; cur.bl = bl; } }
    if (Math.floor(nx.t / 3600) === Math.floor(B.t / 3600)) continue;
    const u = B.c / 1500, pc = isNaN(pC) ? B.c : pC, tv = Math.max(cur.h, pc) - Math.min(cur.l, pc), atr0 = atr;
    atr = isNaN(atr) ? tv : atr + (tv - atr) / 14; pC = B.c; nH++;
    H.push(cur); cur = null; if (H.length > 7) H.shift();
    if (H.length < 7) continue;
    const nz = [], m = H[4], add = (k, d, n, f, t) => { if (use[k]) nz.push({ k, d, n, f, t }); };
    let sH = true, sL = true, pH = true, pL = true;
    for (let j = 0; j < 7; j++) {
      if (j >= 2) { sH = sH && m.h >= H[j].h; sL = sL && m.l <= H[j].l; }
      pH = pH && H[3].h >= H[j].h; pL = pL && H[3].l <= H[j].l;
    }
    if (sH) add(1, -1, m.bh, m.h, m.t);
    if (sL) add(1, 1, m.bl, m.l, m.t);
    if (H[6].l - m.h >= u) add(2, 1, H[6].l, m.h, m.t);
    if (m.l - H[6].h >= u) add(2, -1, H[6].h, m.l, m.t);
    const j3 = nH - 3;
    if (pH) {
      const ex = H[3].h;
      if (lastLo && nH > 30) { const r = ex - lastLo.p; if (lastLo.n < j3 && r >= 3 * atr0) add(3, 1, ex - 0.618 * r, ex - 0.786 * r, lastLo.t); }
      lastHi = { p: ex, n: j3, t: H[3].t };
    }
    if (pL) {
      const ex = H[3].l;
      if (lastHi && nH > 30) { const r = lastHi.p - ex; if (lastHi.n < j3 && r >= 3 * atr0) add(3, -1, ex + 0.618 * r, ex + 0.786 * r, lastHi.t); }
      lastLo = { p: ex, n: j3, t: H[3].t };
    }
    for (const q of nz) { // size limits, then keep the zone
      const s = q.d;
      if (Math.abs(q.n - q.f) < u) { if (q.k === 1) q.n = q.f + s * u; else q.f = q.n - s * u; }
      if (Math.abs(q.n - q.f) > 6 * u + 1e-6 || (q.k === 1 && !((B.c - q.n) * s > 0))) continue;
      const out = B.c * s >= q.n * s + (s > 0 ? sp : 0) + 0.5 * u;
      const z = { id: ++id, k: q.k, d: s, n: q.n, f: q.f, t: q.t, b: p, u, s: out ? 0 : 2, e: 0, sc: 0, used: out ? null : p, gone: null };
      zones.push(z); all.push(z);
    }
  }
  const rec = { 1: { n: 0, w: 0, p: 0 }, 2: { n: 0, w: 0, p: 0 }, 3: { n: 0, w: 0, p: 0 } };
  for (const q of trades) { const r = rec[q.sc]; r.n++; if (q.res > 0) r.w++; r.p += q.res; }
  return { signals, breaks, trades, wait, trend, all, rec, open: tr, n: N, ready: N > WARM, up: N ? trend[N - 1] : 0, zones: zones.map((z) => Object.assign({}, z, { now: score(zones, z, N - 1) })) };
}
// M1 early sign: the same confirm rule on M1 candles, inside zones the M5 engine knows at that moment (win rate not tested)
function early(m5, R, m1, O) {
  const out = { signals: [], wait: new Map() }, sp = O.spread * PIP, touched = new Set(), done = new Set();
  let k = -1; // last M5 candle closed when the M1 candle closes
  for (let i = 6; i < m1.length; i++) {
    const B = m1[i], cut = Math.floor((B.t + 60) / 300) * 300;
    while (k + 1 < m5.length && m5[k + 1].t < cut) k++;
    if (k <= WARM) continue;
    let mx = -Infinity, mn = Infinity, best = null;
    for (let j = 1; j <= 6; j++) { mx = Math.max(mx, m1[i - j].h); mn = Math.min(mn, m1[i - j].l); }
    for (const z of R.all) {
      if (z.b > k || (z.used != null && z.used <= k) || (z.gone != null && z.gone <= k) || (O.trend && R.trend[k] !== z.d)) continue;
      const s = z.d, inZ = (s > 0 ? B.l + sp : -B.h) <= z.n * s;
      if (inZ) touched.add(z.id);
      if (!touched.has(z.id) || done.has(z.id)) continue;
      if (inZ) out.wait.set(B.t, s);
      if (B.c * s > (s > 0 ? mx : -mn) && B.c * s > z.n * s) {
        done.add(z.id);
        const sc = score(R.all.filter((q) => q.b <= k && (q.gone == null || q.gone > k)), z, k);
        if (sc >= O.minSc && (!best || sc > best.sc)) best = { t: B.t, side: s, sc };
      }
    }
    if (best) out.signals.push(best);
  }
  return out;
}
if (typeof module !== 'undefined' && module.exports) { module.exports = { run, early }; return; }

// ---------- app side ----------
const $ = (id) => document.getElementById(id);
const DEF = { on: true, swing: true, fvg: true, fibo: true, nShow: 2, minSc: 1, trend: true, paint: true, lines: true, m1: true, alerts: true, exit: '1r', spread: 2.5, lot: 0.01, bal: 100 };
const load = () => { try { return JSON.parse(localStorage.getItem('snr.zj')) || {}; } catch (e) { return {}; } };
const O = Object.assign({}, DEF, load());
const save = () => { try { localStorage.setItem('snr.zj', JSON.stringify(O)); } catch (e) {} };
let m5 = [], src = '', full = false, fetching = null, nextTry = 0, failed = '';
let R = null, E = null, runKey = '', paint = new Map(), seen = null;
const A = () => window.APP;
const srcKey = () => (A().demo ? 'demo' : A().S.src + ':' + A().S.env);
const closedOf = (l) => l.filter((b) => b.done !== false);
function mergeIn(rows) {
  if (!rows.length) return;
  const m = new Map(); for (const b of m5) m.set(b.t, b); for (const b of rows) m.set(b.t, b);
  m5 = [...m.values()].sort((a, b) => a.t - b.t).slice(-KEEP);
}
// load M5 history once for each price source, then only the newest candles
function feed() {
  const key = srcKey();
  if (key !== src) { src = key; m5 = []; full = false; nextTry = 0; failed = ''; R = E = null; runKey = ''; seen = null; }
  const now = Date.now() / 1000, last = m5.length ? m5[m5.length - 1].t : 0;
  if (fetching) return fetching;
  if (A().replay || now < nextTry || (full && now < last + 600)) return null;
  nextTry = now + 20;
  fetching = fetchM5(key, now, last).finally(() => { fetching = null; });
  return fetching.then(() => { if (key !== srcKey() || A().replay) return; const n = lastSig(); A().refresh(); if (lastSig() !== n && window.Demo) window.Demo.onCompute(false); });
}
const lastSig = () => (R && R.signals.length ? R.signals[R.signals.length - 1].t : 0);
async function fetchM5(key, now, last) {
  try {
    const rows = await A().get('M5', full ? Math.min(HIST, Math.ceil((now - last) / 300) + 3) : HIST);
    if (key === srcKey()) { mergeIn(closedOf(rows)); full = true; failed = ''; if (m5.length && m5[m5.length - 1].t === last) nextTry = now + 60; }
  } catch (e) { failed = e.message || String(e); nextTry = now + 60; }
}
// for the demo: the newest M5 candles are loaded and the engine has run on them
async function ready() { if (A().replay || idle()) return; await feed(); compute(); }
// M5 confirms of the last 3 days, in the form demo.js trades: enter at the candle close, TP as far as SL
const LANE = { mode: 'Zone Jurnal', tf: 'M5', max: 1, key: 'lnZ' };
function entries() {
  if (!R || !R.ready || A().replay || src !== srcKey()) return [];
  const from = Date.now() / 1000 - 3 * 86400, out = [];
  for (const g of R.signals) {
    const sl = g.f - g.side * 2.5 * g.u, rk = (g.c - sl) * g.side;
    if (g.t < from || rk < 0.5 * g.u) continue;
    out.push({ key: 'zj:M5:' + g.t + ':' + g.side, lane: LANE, mode: LANE.mode, t: g.t + 300, side: g.side, price: g.c, sl, tp: g.c + g.side * rk, slPips: rk / PIP, sc: g.sc, noBe: true, setup: 'Zone Jurnal ' + g.sc + '/3', tf: 'M5' });
  }
  return out;
}
// runs before the chart is drawn; cheap when no new M5 candle has closed
// hidden and not traded by the demo: nothing to load or compute
const idle = () => !O.on && !(window.Demo && Demo.state && Demo.state.set.lnZ);
function compute() {
  const a = A(); if (!a) return;
  if (idle()) { R = E = null; runKey = ''; paint = new Map(); card(); return; }
  feed();
  const tf = a.S.tf, view = a.view, lastV = view[view.length - 1];
  if (tf === 'M5' && full && !a.replay) mergeIn(closedOf(view).slice(-50));
  let bars = m5, next = null;
  if (a.replay && lastV) { const end = lastV.t + SnR.TF_SEC[tf]; bars = m5.filter((b) => b.t + 300 <= end); }
  else if (tf === 'M5' && lastV && lastV.done === false) next = lastV;
  const L = bars[bars.length - 1], key = [src, bars.length, L && L.t, next && next.t, tf, a.replay, view.length && view[0].t, tf === 'M1' && closedOf(view).length, JSON.stringify(O)].join('|');
  if (key === runKey) { card(); return; }   // the engine also runs when the drawing is hidden: the demo may trade it
  runKey = key;
  R = bars.length > 50 ? run(bars, O, next) : null;
  E = R && tf === 'M1' && O.m1 ? early(bars, R, closedOf(view), O) : null;
  paint = new Map();
  if (R && O.on && O.paint && tf === 'M5') { R.wait.forEach((s, t) => paint.set(t, COL.wait)); for (const s of R.signals) paint.set(s.t, s.side > 0 ? COL.buy : COL.sell); }
  if (R && O.on && O.paint && tf === 'M1') {
    if (E) { E.wait.forEach((s, t) => paint.set(t, COL.wait)); for (const s of E.signals) paint.set(s.t, s.side > 0 ? COL.buy : COL.sell); }
    for (const s of R.signals) paint.set(s.t + 240, s.side > 0 ? COL.buy : COL.sell);
  }
  // alert only for a confirm on the M5 candle that has just closed
  if (R && !a.replay) {
    const g = R.signals[R.signals.length - 1];
    if (seen != null && g && g.t > seen && O.on && O.alerts && Date.now() / 1000 - g.t < 900) a.notify('Zone Jurnal: ' + (g.side > 0 ? 'BUY' : 'SELL') + ' confirm ' + g.sc + '/3 on M5 (in testing)', g.side > 0 ? '#1f8f84' : '#c0392b', 'zj-' + g.t);
    seen = L.t;
  }
  card();
}
const demoOn = () => { const d = window.Demo && window.Demo.state; return !!(d && d.set.auto && d.set.lnZ); };
function card() {
  const el = $('zjCard'), a = A(); el.hidden = !O.on; $('zjEye').classList.toggle('off', !O.on); $('zjEye').setAttribute('aria-pressed', String(O.on));
  if (!O.on) return;
  const esc = a.esc, row = (l, v, c) => `<div class="row"><span>${l}</span><span${c ? ' class="' + c + '"' : ''}>${v}</span></div>`;
  let h = '<div class="sigHead"><h3 style="margin:0">Zone Jurnal</h3><span class="tag" style="background:#6b4d12;color:#ffe2a3">IN TESTING</span></div>';
  if (!R || !R.ready) {
    el.innerHTML = h + `<p class="small" style="margin:8px 0 0">${failed ? 'Cannot load M5 candles: ' + esc(failed) : !full ? 'Loading M5 candles…' : 'Not enough M5 history here yet (' + (R ? R.n : 0).toLocaleString('en-US') + ' of ' + WARM.toLocaleString('en-US') + ' candles needed for the H1 trend).'}</p>`;
    return;
  }
  const g = R.signals[R.signals.length - 1], q = R.open;
  h += '<div style="height:8px"></div>' + row('H1 trend', R.up > 0 ? 'Up' : 'Down', R.up > 0 ? 'pos' : 'neg');
  h += row('Last confirm', g ? (g.side > 0 ? 'BUY ' : 'SELL ') + g.sc + '/3 · ' + a.tMy(g.t + 300) : 'None yet');
  if (q) {
    const usd = q.r * 100 * O.lot, pc = usd / O.bal * 100;
    h += row('Test trade', (q.side > 0 ? 'BUY ' : 'SELL ') + a.fmt(q.e * q.side)) + row('SL · TP', a.fmt(q.sl * q.side) + ' · ' + a.fmt(q.tp * q.side)) +
      row('Risk, lot ' + esc(O.lot), '$' + usd.toFixed(2) + ' (' + Math.round(pc) + '% of $' + esc(O.bal) + ')', pc > 2 ? 'neg' : '');
  } else h += row('Test trade', 'None open');
  h += '<table style="margin-top:4px"><tr><th>Overlap</th><th>Trades</th><th>Win</th><th>Pips</th></tr>' + [1, 2, 3].map((s) => { const r = R.rec[s]; return `<tr><td>${s}/3</td><td>${r.n}</td><td>${r.n ? Math.round(r.w * 100 / r.n) + '%' : '-'}</td><td class="${r.p >= 0 ? 'pos' : 'neg'}">${r.n ? (r.p > 0 ? '+' : '') + Math.round(r.p) : '-'}</td></tr>`; }).join('') + '</table>';
  h += '<p class="hint" style="margin:6px 0 0">Not proven profitable. In 2004-2025 tests, 1/3 lost money and 3/3 was only slightly positive. ' + (demoOn() ? 'The demo account trades these M5 confirms (Demo account > Settings).' : 'The demo account does not trade it.') + '</p>';
  el.innerHTML = h;
}
// c: { ctx, X(time), Y(price), right, tag, font, rgba, bars, tf }
function draw(c) {
  if (!O.on || !R || !c.bars.length) return;
  const { ctx, X, Y, right } = c, px = c.bars[c.bars.length - 1].c, lastX = X(c.bars[c.bars.length - 1].t);
  if (lastX == null) return;
  const sec = SnR.TF_SEC[c.tf], end = Math.min(right - 2, X(c.bars[c.bars.length - 1].t + 12 * sec));
  const names = [];
  for (const d of [1, -1]) {
    const near = R.zones.filter((z) => z.d === d).sort((a, b) => Math.abs(px - a.n) - Math.abs(px - b.n)).slice(0, O.nShow);
    for (const z of near) {
      const y1 = Y(Math.max(z.n, z.f)), y2 = Y(Math.min(z.n, z.f)); if (y1 == null || y2 == null) continue;
      const x = Math.max(-2, X(z.t)), used = z.s === 2, col = COL[z.k], hh = Math.max(2, y2 - y1);
      if (end <= x) continue;
      ctx.fillStyle = c.rgba(col, used ? 0.06 : 0.17); ctx.fillRect(x, y1, end - x, hh);
      ctx.strokeStyle = c.rgba(col, used ? 0.4 : 0.95); ctx.lineWidth = 1; ctx.setLineDash(used ? [3, 4] : []); ctx.strokeRect(x + 0.5, y1 + 0.5, end - x - 1, hh - 1); ctx.setLineDash([]);
      names.push({ x: Math.max(x, 0), y: (y1 + y2) / 2, col, used, t: NAME[z.k] + (d > 0 ? ' BUY ' : ' SELL ') + z.now + '/3' + (used ? ' used' : '') });
    }
  }
  // names inside the right end of the box, moved apart when boxes are close
  ctx.font = c.font(11, 600); names.sort((a, b) => a.y - b.y); let py = -1e9;
  for (const n of names) {
    n.y = Math.max(n.y, py + 14); py = n.y;
    const w = ctx.measureText(n.t).width;
    ctx.globalAlpha = n.used ? 0.6 : 1; ctx.fillStyle = 'rgba(19,23,34,0.72)'; ctx.fillRect(end - w - 9, n.y - 7, w + 7, 14);
    ctx.fillStyle = n.col; ctx.fillText(n.t, end - w - 5, n.y + 4); ctx.globalAlpha = 1;
  }
  // confirm and broken-zone marks, on the candle that holds that M5 candle
  const at = (t) => { let lo = 0, hi = c.bars.length - 1; if (t < c.bars[0].t || t > c.bars[hi].t + sec) return null; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (c.bars[m].t <= t) lo = m; else hi = m - 1; } return c.bars[lo]; };
  const mark = (t, side, txt, bg, fg, below) => { const b = at(t); if (!b) return; const x = X(b.t); if (x == null || x < -40 || x > right + 40) return; const y = below ? Y(b.l) : Y(b.h); if (y != null) c.tag(x, below ? y + 3 : y - 3, txt, bg, fg, below ? 'up' : 'down'); };
  const inM5 = c.tf === 'M1' ? 240 : 0;
  if (c.tf === 'M1' || c.tf === 'M5') {
    for (const s of R.breaks) mark(s.t + inM5, s.side, 'Zone broken', c.rgba(COL.brk, 0.85), '#0d1016', s.side > 0);
    if (E) for (const s of E.signals) mark(s.t, s.side, 'M1 ' + s.sc + '/3', c.rgba(s.side > 0 ? COL.buy : COL.sell, 0.45), '#fff', s.side > 0);
  }
  // on H1 and H4 the M5 labels would cover each other, so only the zones are drawn there
  if (sec <= 900) for (const s of R.signals) mark(s.t + inM5, s.side, (s.side > 0 ? 'BUY' : 'SELL') + ' ✓ ' + s.sc + '/3', s.side > 0 ? COL.buy : COL.sell, '#0d1016', s.side > 0);
  // open test trade
  const q = R.open, inDemo = window.Demo && window.Demo.state.open.some((x) => x.mode === LANE.mode);   // the demo draws its own trade
  if (q && O.lines && !inDemo) for (const [p, col, t] of [[q.tp, '#26a69a', 'TP'], [q.e, '#d7dbe3', 'Entry'], [q.sl, '#ef5350', 'SL']]) {
    const y = Y(p * q.side), x0 = Math.max(0, X(q.t + 300)); if (y == null) continue;
    ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(end, y); ctx.stroke();
    ctx.font = c.font(11, 600); ctx.fillStyle = col; ctx.fillText(t + ' ' + (p * q.side).toFixed(2), Math.max(x0, 0) + 4, y - 4);
  }
}
// ---------- settings ----------
const BOX = ['swing', 'fvg', 'fibo', 'trend', 'paint', 'lines', 'm1', 'alerts'], VAL = ['nShow', 'minSc', 'exit', 'spread', 'lot', 'bal'];
const fill = (o) => { for (const k of BOX) $('z_' + k).checked = !!o[k]; for (const k of VAL) $('z_' + k).value = String(o[k]); };
const num = (id, d, lo, hi) => { const v = parseFloat($(id).value); return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; };
function init() {
  $('zjOpen').addEventListener('click', () => { fill(O); if (!$('zjDlg').open) $('zjDlg').showModal(); });
  $('zjEye').addEventListener('click', () => { O.on = !O.on; save(); A().refresh(); });
  $('zjCancel').addEventListener('click', () => $('zjDlg').close());
  $('zjDefaults').addEventListener('click', () => fill(DEF));
  $('zjForm').addEventListener('submit', (e) => {
    e.preventDefault();
    for (const k of BOX) O[k] = $('z_' + k).checked;
    Object.assign(O, { nShow: Math.round(num('z_nShow', 2, 1, 10)), minSc: +$('z_minSc').value, exit: $('z_exit').value, spread: num('z_spread', 2.5, 0, 50), lot: num('z_lot', 0.01, 0.01, 100), bal: num('z_bal', 100, 1, 1e7) });
    save(); $('zjDlg').close(); A().refresh();
  });
}
init();
window.ZJ = { run, early, compute, draw, tick: () => (idle() ? null : feed()), ready, entries, color: (t) => paint.get(t) || null, get on() { return O.on; }, get state() { return { m5: m5.length, R, E, full, failed }; } };
if (window.APP && window.APP.bars.length) window.APP.refresh();
})();
