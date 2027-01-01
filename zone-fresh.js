// Zone Fresh: Syafiq's own setup, the only one the app uses by default since v41. IN TESTING, not proven profitable.
// 1) H1 swing candle (the SnR bar: higher / lower than 5 candles on each side) = H1 zone, the full candle.
//    The M5 candle that made that high / low inside the hour = M5 zone.
// 2) Entry at the first touch of the M5 zone while it is fresh: price has closed outside it and never came back.
// 3) Cut loss only when an H1 candle CLOSES as a breakout: more than half of its body is outside the H1 zone and the body
//    is longer than the wick after it (on the close side).
// 4) Same-direction zones that overlap while a setup is still running count as one setup.
// 5) No entry from 1 hour before to 2 hours after NFP, CPI and FOMC.
// run() is a pure function (also used by node for the tests). Prices are signed by direction: p * d, d = 1 BUY, -1 SELL.
(function () {
'use strict';
const PIP = 0.1, H = 3600, N = 5, MAXZ = 30, LIFE = 2880, NB = 3600, NA = 7200;

// ---------- big news: NFP and CPI 08:30 New York, FOMC 14:00 New York (bls.gov and federalreserve.gov schedules) ----------
const CAL = {
  NFP: '20250110 20250207 20250307 20250404 20250502 20250606 20250703 20250801 20250905 20251120 20251216 20260109 20260211 20260306 20260403 20260508 20260605 20260702 20260807 20260904 20261002 20261106 20261204 20270108 20270205 20270305 20270402 20270507 20270604 20270702 20270806 20270903 20271008 20271105 20271203',
  CPI: '20250115 20250212 20250312 20250410 20250513 20250611 20250715 20250812 20250911 20251024 20251218 20260113 20260213 20260311 20260410 20260512 20260610 20260714 20260812 20260911 20261014 20261110 20261210 20270113 20270211 20270310 20270413 20270512 20270610 20270714 20270811 20270914 20271014 20271110 20271210',
  FOMC: '20250129 20250319 20250507 20250618 20250730 20250917 20251029 20251210 20260128 20260318 20260429 20260617 20260729 20260916 20261028 20261209 20270127 20270317 20270428 20270609 20270728 20270915 20271027 20271117',
};
// New York summer time: second Sunday of March to first Sunday of November
function nyTime(d, hh, mm) {
  const y = +d.slice(0, 4), m = +d.slice(4, 6), day = +d.slice(6, 8), sun = (mo, k) => 1 + (7 - new Date(Date.UTC(y, mo, 1)).getUTCDay()) % 7 + 7 * (k - 1);
  const v = m * 100 + day, dst = v >= 300 + sun(2, 2) && v < 1100 + sun(10, 1);
  return Date.UTC(y, m - 1, day, hh + (dst ? 4 : 5), mm) / 1000;
}
const NEWS = [];
for (const k of Object.keys(CAL)) for (const d of CAL[k].split(' ')) NEWS.push({ t: k === 'FOMC' ? nyTime(d, 14, 0) : nyTime(d, 8, 30), name: k });
NEWS.sort((a, b) => a.t - b.t);
const newsAt = (t) => NEWS.find((n) => t >= n.t - NB && t < n.t + NA) || null;
const nextNews = (t) => NEWS.find((n) => n.t + NA > t) || null;

// breakout of the far edge (signed) by a closed H1 candle against a zone of direction d
function broke(d, far, b) {
  const C = b.c * d, B = b.o * d - C, L = d > 0 ? b.l : -b.h;
  return B > 0 && B > C - L && Math.min(b.o * d, far) - C > 0.5 * B;
}
// closed M5 candles -> closed H1 candles (only hours that have ended)
function hours(B) {
  const out = []; let q = null;
  B.forEach((b, i) => {
    const k = b.t - b.t % H;
    if (!q || q.t !== k) { q = { t: k, o: b.o, h: b.h, l: b.l, c: b.c, a: i, b: i + 1 }; out.push(q); } else { if (b.h > q.h) q.h = b.h; if (b.l < q.l) q.l = b.l; q.c = b.c; q.b = i + 1; }
  });
  return out;
}
const sessOf = (t) => { const h = new Date((t + 8 * H) * 1000).getUTCHours(); return h >= 7 && h < 15 ? 'Asia' : h >= 15 && h < 20 ? 'London' : h >= 20 || h < 2 ? 'New York' : 'Late'; };

// B: closed M5 candles {t,o,h,l,c}; o: { tp: pips, after: also trade the return to a broken zone, news: skip big news };
// live: the M5 candle still forming (a touch counts at once; nothing else does)
function run(B, o, live) {
  o = Object.assign({ tp: 30, after: false, news: true }, o || {});
  let hi = 0;
  const Q = hours(B), zones = [], sigs = [], skips = [], cuts = [], act = [], bars = [];
  const n = B.length, lastEnd = n ? B[n - 1].t + 300 : 0;
  // an hour is closed when a later candle exists or its last M5 candle is in
  const closed = (k) => k < Q.length - 1 || (Q.length && lastEnd >= Q[k].t + H);
  const piv = (i, d) => { const v = (x) => (d < 0 ? x.h : -x.l), p = v(Q[i]); for (let j = 1; j <= N; j++) if (!(p > v(Q[i - j])) || !(p >= v(Q[i + j]))) return false; return true; };
  const near = (z) => (z.d > 0 ? z.h5 : -z.l5), far = (z) => (z.d > 0 ? z.lo : -z.hi);
  function touch(z, b, q) {
    z.cnt++; z.arm = false; z.used = b.t;
    if (z.cnt > 1 || (z.brk && !o.after)) return;
    const d = z.d, nw = o.news ? newsAt(b.t) || newsAt(b.t + 299) : null;
    const s = { t: b.t, q, d, e: Math.min(near(z), b.o * d) * d, lim: near(z) * d, far: far(z) * d, hi: z.hi, lo: z.lo, h5: z.h5, l5: z.l5, zt: z.t, z5: z.t5, brk: z.brk, st: 0, mfe: 0, mae: 0, live: q >= n };
    s.size = (z.hi - z.lo) / z.hi * 100; s.age = (b.t - z.t) / H; s.sess = sessOf(b.t);
    const old = Q[Math.max(0, hi - 24)]; s.trend = (b.o - old.o) * d > 0 ? 'with' : 'against';
    if (nw) { s.news = nw.name; skips.push(s); return; }
    if (act.some((a) => a.d === d && Math.min(a.hi, z.hi) >= Math.max(a.lo, z.lo))) { s.same = true; skips.push(s); return; }
    sigs.push(s); act.push(s);
  }
  for (let q = 0; q < n; q++) {
    const b = B[q];
    while (Q[hi].b <= q) hi++;
    // exits decided by earlier candles only, then this candle
    const hit = [];
    for (const z of zones) {
      if (!z.arm) { if (z.cnt === 0 && b.c * z.d > near(z)) z.arm = true; } else if ((z.d > 0 ? b.l : -b.h) <= near(z)) hit.push(z);
    }
    if (hit.length > 1) hit.sort((x, y) => near(y) - near(x));   // the edge that price reaches first counts first
    for (const z of hit) touch(z, b, q);
    const end = Q[hi].b - 1 === q && closed(hi), h1 = Q[hi];
    for (let j = act.length - 1; j >= 0; j--) {
      const s = act[j], e = s.e * s.d, up = (s.d > 0 ? b.h : -b.l) - e, dn = (s.d > 0 ? b.l : -b.h) - e;
      if (q > s.q) s.mfe = Math.max(s.mfe, up / PIP);
      s.mae = Math.min(s.mae, dn / PIP);
      if (q > s.q && up >= o.tp * PIP - 1e-9) { s.st = 1; s.tx = b.t + 300; s.pips = o.tp; } else if (end && broke(s.d, s.far * s.d, h1)) { s.st = 2; s.tx = b.t + 300; s.x = b.c; s.pips = (b.c * s.d - e) / PIP; } else if (q - s.q >= LIFE) { s.st = 3; s.tx = b.t + 300; s.pips = (b.c * s.d - e) / PIP; }
      if (s.st) act.splice(j, 1);
    }
    if (!end) continue;
    for (let j = zones.length - 1; j >= 0; j--) {
      const z = zones[j];
      if (!broke(z.d, far(z), h1)) continue;
      cuts.push({ t: b.t + 300, d: z.d, hi: z.hi, lo: z.lo, c: b.c });
      if (z.brk) zones.splice(j, 1); else { z.d = -z.d; z.brk = b.t + 300; z.arm = true; z.cnt = 0; z.used = 0; }
    }
    const i = hi - N;
    if (i >= N) for (const d of [-1, 1]) {
      if (!piv(i, d)) continue;
      const s = Q[i]; let m = s.a; bars.push({ t: s.t, d, y: d < 0 ? s.h : s.l });
      for (let y = s.a; y < s.b; y++) if (d < 0 ? B[y].h > B[m].h : B[y].l < B[m].l) m = y;
      const z = { d, t: s.t, hi: s.h, lo: s.l, h5: B[m].h, l5: B[m].l, t5: B[m].t, brk: 0, arm: false, cnt: 0, used: 0, known: b.t + 300 };
      for (let y = m + 1; y <= q; y++) if (!z.arm) { if (z.cnt === 0 && B[y].c * d > near(z)) z.arm = true; } else if ((d > 0 ? B[y].l : -B[y].h) <= near(z)) { z.cnt++; z.arm = false; z.used = B[y].t; }
      zones.push(z);
    }
    while (zones.length > MAXZ) zones.shift();
  }
  if (live && n) {
    const hit = zones.filter((z) => z.arm && z.cnt === 0 && (z.d > 0 ? live.l : -live.h) <= near(z)).sort((x, y) => near(y) - near(x));
    for (const z of hit) touch(z, live, n);
  }
  return { sigs, skips, cuts, bars, zones, act, n, hours: Q.length, last: lastEnd };
}
// fresh zones (never touched again), same-direction overlaps merged into one, nearest to the price first
function fresh(R, px, max, after) {
  const L = R.zones.filter((z) => z.cnt === 0 && z.arm && (after || !z.brk)).map((z) => ({ z, d: z.d, near: z.d > 0 ? z.h5 : z.l5 }));
  L.sort((a, b) => Math.abs(a.near - px) - Math.abs(b.near - px));
  const out = [];
  for (const x of L) if (!out.some((y) => y.d === x.d && Math.min(y.z.hi, x.z.hi) >= Math.max(y.z.lo, x.z.lo))) out.push(x);
  return out.slice(0, max);
}
// finished setups in pips before spread, one result per exit: closed at +10/30/50/100/200 pips or at the H1 breakout close
const TPS = [10, 30, 50, 100, 200];
function grade(B, R) {
  const Q = hours(B), out = []; let k = 0;
  for (const s of R.sigs) {
    if (s.q >= B.length) continue;
    while (Q[k].b <= s.q) k++;
    const e = s.e * s.d, p = TPS.map(() => null); let j = k, mfe = 0, cut = null, q = s.q;
    for (; q < B.length && q <= s.q + LIFE; q++) {
      const b = B[q]; while (Q[j].b <= q) j++;
      if (q > s.q) { mfe = Math.max(mfe, ((s.d > 0 ? b.h : -b.l) - e) / PIP); TPS.forEach((v, i) => { if (p[i] == null && mfe >= v - 1e-6) p[i] = v; }); if (p[4] != null) break; }
      const end = Q[j].b - 1 === q && (j < Q.length - 1 || b.t + 300 >= Q[j].t + H);
      if ((end && broke(s.d, s.far * s.d, Q[j])) || q === s.q + LIFE) { cut = (b.c * s.d - e) / PIP; break; }
    }
    if (cut == null && p[4] == null) continue;      // still running at the end of the data
    TPS.forEach((v, i) => { if (p[i] == null) p[i] = Math.round(cut); });
    out.push({ t: s.t, d: s.d, size: +s.size.toFixed(3), age: Math.round(s.age), trend: s.trend, sess: s.sess, p });
  }
  return out;
}
// ATR 14 and EMA 50 of M5 candles
function lines(B) {
  const atr = [], ema = []; let a = 0, e = 0;
  B.forEach((b, i) => { const p = i ? B[i - 1].c : b.o, tr = Math.max(b.h, p) - Math.min(b.l, p); a = i < 14 ? (a * i + tr) / (i + 1) : (a * 13 + tr) / 14; e = i ? e + (b.c - e) * 2 / 51 : b.c; atr.push(a); ema.push(e); });
  return { atr, ema };
}
// the setup in the same shape as the SnR signals, so the panels and the AI Lab can read it
function signals(B, R, tp) {
  const { atr, ema } = lines(B);
  const list = R.sigs.map((s) => ({ zf: true, raw: s, t: s.t, i: s.q, side: s.d, en: s.e, sl: s.far, tp1: s.e + s.d * tp * PIP, zoneLo: s.l5, zoneHi: s.h5, zoneTf: 'M5', fresh: !s.brk, lvl: 0, slPips: Math.abs(s.e - s.far) / PIP,
    why: s.q > 0 && (s.e - ema[Math.min(s.q, B.length) - 1]) * s.d < 0 ? ['against EMA50'] : [], result: s.st ? { r: Math.round(s.pips), win: s.pips > 0, t: s.tx } : null }));
  return { B, atr, ema, signals: list, closed: list.filter((s) => s.result), trades: list.filter((s) => !s.result) };
}
const core = { signals, run, grade, TPS, fresh, hours, broke, newsAt, nextNews, NEWS, sessOf };
if (typeof module !== 'undefined' && module.exports) { module.exports = core; return; }
window.ZoneCore = core;

// ---------- app part ----------
const $ = (id) => document.getElementById(id), A = () => window.APP;
const HIST = 5000, KEEP = 8000, COL = { h1: '#a78bfa', m5: '#f5d142', buy: '#26a69a', sell: '#ef5350', cut: '#ff6b6b', ok: '#4cc9b0', off: '#7d7a72' };
const T = (ms, en) => (window.AI && AI.t ? AI.t(ms, en) : en);
const LS = { get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage full */ } } };
const DEF = { on: true, nShow: 5, tp: 30, news: true, after: false, bars: true, marks: true, alerts: true };
let O = Object.assign({}, DEF, LS.get('snr.zf', {}));
const save = () => LS.set('snr.zf', O);
let V = null, m5 = [], src = '', full = false, nextTry = 0, fetching = null, failed = '', R = null, runKey = '', told = null, used = [];
const srcKey = () => (A().demo ? 'demo' : A().S.src + ':' + A().S.env);
const demoSet = () => (window.Demo && Demo.state ? Demo.state.set : null);
const idle = () => { const s = demoSet(); return !O.on && !(s && s.lnF); };
function mergeIn(rows) {
  if (!rows.length) return;
  const m = new Map(); for (const b of m5) m.set(b.t, b); for (const b of rows) m.set(b.t, b);
  m5 = [...m.values()].sort((a, b) => a.t - b.t).slice(-KEEP);
}
// M5 history once for each price source, then only the newest candles
function feed() {
  const key = srcKey();
  if (key !== src) { src = key; m5 = []; full = false; nextTry = 0; failed = ''; R = null; runKey = ''; told = null; }
  const now = Date.now() / 1000, last = m5.length ? m5[m5.length - 1].t : 0;
  if (fetching) return fetching;
  if (A().replay || idle() || now < nextTry || (full && now < last + 600)) return null;
  nextTry = now + 20;
  fetching = (async () => {
    try {
      const rows = await A().get('M5', full ? Math.min(HIST, Math.ceil((now - last) / 300) + 3) : HIST);
      if (key === srcKey()) { mergeIn(rows.filter((b) => b.done !== false)); full = true; failed = ''; if (m5.length && m5[m5.length - 1].t === last) nextTry = now + 60; }
    } catch (e) { failed = e.message || String(e); nextTry = now + 60; }
  })().finally(() => { fetching = null; });
  return fetching.then(() => { if (key !== srcKey() || A().replay) return; A().refresh(); if (window.ZoneAI) ZoneAI.tick(); if (m5.length && m5[m5.length - 1].t !== last) { A().panel(); if (window.Demo) Demo.onCompute(false); if (window.AI) AI.onCompute(!last); } });
}
async function ready() { if (A().replay || idle()) return; await feed(); compute(); }
// candles after the last stored M5 candle, built from the live M1 candles: the finished ones and the one still forming
function liveBars() {
  const a = A(), L = m5[m5.length - 1]; if (!L || a.replay) return [];
  const from = L.t + 300, view = a.view, tf = a.S.tf, out = [];
  const rows = tf === 'M5' ? view : tf === 'M1' ? view.slice(-75) : (a.m1 || []);
  if (!rows.length || (tf !== 'M5' && rows[0].t > from)) return [];
  const px = view.length ? view[view.length - 1].c : null;
  for (const b of rows) {
    if (b.t < from) continue;
    const k = b.t - b.t % 300, q = out[out.length - 1];
    if (q && q.t === k) { q.h = Math.max(q.h, b.h); q.l = Math.min(q.l, b.l); q.c = b.c; } else out.push({ t: k, o: b.o, h: b.h, l: b.l, c: b.c, done: tf === 'M5' ? b.done : undefined });
  }
  const q = out[out.length - 1];
  if (q && px != null && tf !== 'M5' && tf !== 'M1' && Date.now() / 1000 < q.t + 300) { q.h = Math.max(q.h, px); q.l = Math.min(q.l, px); q.c = px; }
  return out;
}
const reach = (z, b) => z.arm && z.cnt === 0 && (z.d > 0 ? b.l <= z.h5 : b.h >= z.l5);
function compute() {
  const a = A(); if (!a) return;
  feed();
  if (idle()) { R = V = null; runKey = ''; card(); return; }
  const tf = a.S.tf, view = a.view, lastV = view[view.length - 1];
  let bars = m5, live = null;
  if (a.replay && lastV) { const end = lastV.t + SnR.TF_SEC[tf]; bars = m5.filter((b) => b.t + 300 <= end); } else {
    const lb = liveBars(), f = lb.pop();
    if (lb.length) bars = m5.concat(lb);
    if (f) { if (f.done === true) bars = bars.concat([f]); else live = f; }
  }
  const L = bars[bars.length - 1], touched = live && R ? R.zones.filter((z) => reach(z, live)).length : 0;
  const key = [src, bars.length, L && L.t, a.replay, JSON.stringify(O), live ? live.t : 0, touched].join('|');
  if (key === runKey && !touched) { card(); return; }
  runKey = key;
  R = bars.length > 100 ? run(bars, O, live) : null; used = bars; V = R ? signals(bars, R, O.tp) : null;
  if (R && !a.replay) tell();
  card();
}
// alerts: a new entry touch and a new cut loss, once each
function tell() {
  const ids = R.sigs.map((s) => 'e' + s.zt + ':' + s.d).concat(R.sigs.filter((s) => s.st === 2).map((s) => 'c' + s.zt + ':' + s.d)), a = A(), now = Date.now() / 1000;
  if (told) for (const s of R.sigs) {
    const sd = s.d > 0 ? 'BUY ' : 'SELL ', e = 'e' + s.zt + ':' + s.d, c = 'c' + s.zt + ':' + s.d;
    if (!told.has(e) && now - s.t < 900 && O.on && O.alerts) a.notify('Zone Fresh: ' + sd + a.fmt(s.e) + ' · ' + T('harga sentuh zone M5', 'price touched the M5 zone') + ' · cut loss ' + T('bila H1 tutup pecah ', 'when H1 closes broken past ') + a.fmt(s.far), s.d > 0 ? '#1f8f84' : '#c0392b', 'zf-' + e + s.t);
    if (s.st === 2 && !told.has(c) && now - s.tx < 1800 && O.on && O.alerts) a.notify('Zone Fresh: CUT LOSS ' + sd + a.fmt(s.e) + ' · ' + T('H1 tutup pecah di ', 'H1 closed broken at ') + a.fmt(s.x) + ' (' + Math.round(s.pips) + ' pips)', '#7f1d1d', 'zf-' + c + s.t);
  }
  told = new Set(ids);
}
function tick() {
  const px = A().view.length ? A().view[A().view.length - 1].c : 0;
  if (R && O.on) for (const s of R.act) { const fl = Math.round((px - s.e) * s.d / PIP); for (const el of document.querySelectorAll('[data-zfp="' + s.t + '"]')) { el.textContent = (fl >= 0 ? '+' : '') + fl + ' pips'; el.className = fl >= 0 ? 'pos' : 'neg'; } }
  const f = feed(); if (f || idle() || !R) return f;
  const lb = liveBars(), L = lb[lb.length - 1];
  if (L && R.zones.some((z) => reach(z, L))) { compute(); A().panel(); A().redraw(); if (window.Demo) Demo.onCompute(false); }
  return f;
}
// ---------- for the demo account ----------
const LANE = { mode: 'Zone Fresh', tf: 'M5', max: 4, key: 'lnF' };
function entries() {
  if (!R || A().replay || src !== srcKey()) return [];
  const from = Date.now() / 1000 - 3 * 86400;
  return R.sigs.filter((s) => s.t >= from).map((s) => ({ key: 'zf:M5:' + s.zt + ':' + s.t + ':' + s.d, lane: LANE, mode: LANE.mode, t: s.t, side: s.d, price: s.e, sl: s.far, tp: s.e + s.d * O.tp * PIP,
    slPips: Math.abs(s.e - s.far) / PIP, h1cut: true, limit: true, noBe: true, setup: 'Zone Fresh', tf: 'M5', why: window.ZoneAI ? ZoneAI.skip(s) : null }));
}
// first H1 candle that closed as a breakout at or after time t (the cut loss of a trade), or null
function cutAt(side, far, t) {
  const L = used.length ? used[used.length - 1].t + 300 : 0;
  for (const q of hours(used.filter((b) => b.t >= t - t % H))) if (L >= q.t + H && broke(side, far * side, q)) return { t: q.t + H, c: q.c };
  return null;
}
// ---------- card ----------
const pips = (v) => Math.round(Math.abs(v) / PIP);
function card() {
  const el = $('zfCard'), a = A(); if (!el) return;
  el.hidden = !O.on; $('zfEye').classList.toggle('off', !O.on); $('zfEye').setAttribute('aria-pressed', String(O.on));
  if (!O.on) return;
  let h = '<div class="sigHead"><h3 style="margin:0">Zone Fresh</h3><span class="tag" style="background:#6b4d12;color:#ffe2a3">' + T('DALAM UJIAN', 'IN TESTING') + '</span></div>';
  if (!R) { el.innerHTML = h + `<p class="small" style="margin:8px 0 0">${failed ? T('Candle M5 tak dapat dimuat: ', 'Cannot load M5 candles: ') + a.esc(failed) : T('Memuat candle M5…', 'Loading M5 candles…')}</p>`; return; }
  const row = (l, v, c) => `<div class="row"><span>${l}</span><span${c ? ' class="' + c + '"' : ''}>${v}</span></div>`;
  const px = a.view.length ? a.view[a.view.length - 1].c : 0, F = fresh(R, px, 99, O.after);
  const s1 = F.find((x) => x.d < 0), b1 = F.find((x) => x.d > 0);
  h += '<div style="height:8px"></div>' + row(T('Zone SELL dekat', 'Nearest SELL zone'), s1 ? a.fmt(s1.near) + ' · ' + pips(s1.near - px) + ' pips' : '-', 'neg') + row(T('Zone BUY dekat', 'Nearest BUY zone'), b1 ? a.fmt(b1.near) + ' · ' + pips(b1.near - px) + ' pips' : '-', 'pos');
  for (const s of R.act.slice(-3)) {
    const fl = (px - s.e) * s.d / PIP;
    h += `<div style="border:1px solid var(--line);border-radius:10px;padding:7px 9px;margin:7px 0;font-size:13px;line-height:1.5"><b class="${s.d > 0 ? 'pos' : 'neg'}">${s.d > 0 ? 'BUY' : 'SELL'} ${a.fmt(s.e)}</b> · ${a.tMy(s.t)} · <span data-zfp="${s.t}" class="${fl >= 0 ? 'pos' : 'neg'}">${fl >= 0 ? '+' : ''}${Math.round(fl)} pips</span><br><span class="small">${T('Cut loss bila candle H1 tutup pecah ', 'Cut loss when an H1 candle closes broken past ')}${a.fmt(s.far)}</span></div>`;
  }
  if (!R.act.length) h += row(T('Setup berjalan', 'Running setup'), T('Tiada', 'None'));
  const last = R.sigs.filter((s) => s.st).pop();
  if (last) h += row(T('Setup terakhir', 'Last setup'), (last.d > 0 ? 'BUY ' : 'SELL ') + a.tMy(last.t).split(' ')[0] + ' · ' + (last.st === 1 ? '+' + O.tp : Math.round(last.pips)) + ' pips', last.pips > 0 ? 'pos' : 'neg');
  const nw = nextNews(Date.now() / 1000), nowN = newsAt(Date.now() / 1000);
  h += row(nowN ? T('News besar sekarang', 'Big news now') : T('News seterusnya', 'Next big news'), nw ? nw.name + ' ' + a.tMy(nw.t) : T('Kalendar habis: kemas kini app', 'Calendar ended: update the app'), nowN || !nw ? 'neg' : '');
  if (window.ZoneAI) h += ZoneAI.cardHtml(O);
  const d = demoSet();
  h += '<p class="hint" style="margin:6px 0 0">' + T('Belum terbukti untung. ', 'Not proven profitable. ') + (d && d.auto && d.lnF ? T('Akaun demo trade setup ini sahaja.', 'The demo account trades this setup.') : T('Akaun demo tak trade setup ini sekarang.', 'The demo account is not trading it now.')) + '</p>';
  el.innerHTML = h;
}
// ---------- drawing ----------
// c: { ctx, X(time), Y(price), right, h, tag, font, rgba, bars, tf }
function draw(c) {
  if (!O.on || !R || !c.bars.length) return;
  const { ctx, X, Y, right } = c, n = c.bars.length - 1, sec = SnR.TF_SEC[c.tf], px = c.bars[n].c, t0 = c.bars[0].t, tl = c.bars[n].t, lx = X(tl);
  if (lx == null) return;
  const end = Math.min(right - 2, X(tl + 14 * sec));
  const box = (x0, x1, a, b, col, fa, sa, dash) => {
    const y1 = Y(Math.max(a, b)), y2 = Y(Math.min(a, b)); if (y1 == null || y2 == null || x1 <= 0 || x0 >= right) return;
    const x = Math.max(-2, x0), hh = Math.max(2, y2 - y1); if (x1 <= x) return;
    ctx.fillStyle = c.rgba(col, fa); ctx.fillRect(x, y1, x1 - x, hh);
    ctx.strokeStyle = c.rgba(col, sa); ctx.lineWidth = 1; ctx.setLineDash(dash || []); ctx.strokeRect(x + 0.5, y1 + 0.5, x1 - x - 1, hh - 1); ctx.setLineDash([]);
  };
  // big news windows: no entry inside
  if (O.news) for (const w of NEWS) {
    if (w.t + NA < t0 || w.t - NB > tl + 60 * sec) continue;
    const x0 = X(w.t - NB), x1 = X(w.t + NA); if (x0 == null || x1 == null || x1 < 0 || x0 > right) continue;
    ctx.fillStyle = 'rgba(160,160,170,0.13)'; ctx.fillRect(x0, 0, Math.max(3, x1 - x0), c.h);
    if (sec <= 900) { ctx.font = c.font(11, 600); ctx.fillStyle = '#c9c6bd'; ctx.fillText(w.name + ' · skip', Math.max(4, x0 + 4), c.h - 24); }
  }
  // SnR bars (palang): the chart's own small bars, and thicker H1 bars on smaller timeframes
  if (O.bars) {
    const own = !A().S.snrOn && A().S.shSR !== false && A().res ? A().res.srBars : [], x = (i) => { const b = c.bars[i]; return b ? X(b.t) : null; }, sp = (X(tl) - X(tl - 20 * sec)) / 20 || 6;
    for (const b of own) { const m = x(b.i), y = Y(b.y); if (m == null || y == null || m < -20 || m > right + 20) continue; ctx.strokeStyle = c.rgba(b.up ? COL.buy : COL.sell, 0.9); ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(m - sp, y); ctx.lineTo(m + sp, y); ctx.stroke(); }
    if (sec < 3600) for (const b of R.bars) {
      const x0 = X(b.t), x1 = X(b.t + 3600), y0 = Y(b.y); if (b.t < t0 || x0 == null || x1 == null || y0 == null || x1 < 0 || x0 > right) continue;
      const col = b.d > 0 ? COL.buy : COL.sell, y = y0 + (b.d > 0 ? 9 : -9);
      ctx.strokeStyle = col; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(Math.max(x1, x0 + 8), y); ctx.stroke();
      ctx.font = c.font(11, 700); ctx.fillStyle = col; ctx.textAlign = 'center'; ctx.fillText('H1', (x0 + Math.max(x1, x0 + 8)) / 2, b.d > 0 ? y + 14 : y - 6); ctx.textAlign = 'left';
    }
  }
  // nearest fresh zones + zones of running setups
  const names = [];
  for (const q of fresh(R, px, O.nShow, O.after)) {
    const z = q.z, col = z.d > 0 ? COL.buy : COL.sell;
    box(X(z.t), end, z.hi, z.lo, COL.h1, 0.12, 0.75); box(X(z.t5), end, z.h5, z.l5, COL.m5, 0.22, 0.9);
    names.push({ y: Y(q.near), col, t: (z.d > 0 ? 'BUY ' : 'SELL ') + q.near.toFixed(2) + (z.brk ? T(' · lepas breakout', ' · after breakout') : ' · fresh') });
  }
  const list = R.sigs.slice(-25), at = (t) => { let lo = 0, hi = n; if (t < t0 || t > tl + sec) return null; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (c.bars[m].t <= t) lo = m; else hi = m - 1; } return c.bars[lo]; };
  for (const s of list) {
    const run_ = !s.st, x1 = run_ ? end : X(s.tx); if (x1 == null) continue;
    box(X(s.zt), x1, s.hi, s.lo, COL.h1, run_ ? 0.12 : 0.06, run_ ? 0.75 : 0.35); box(X(s.z5), x1, s.h5, s.l5, COL.m5, run_ ? 0.22 : 0.1, run_ ? 0.9 : 0.45);
    if (run_ && A().S.shLines !== false) for (const [p, col, txt, dash] of [[s.e, '#FFEB3B', 'ENTRY ', []], [s.e + s.d * O.tp * PIP, '#00E676', 'TP +' + O.tp + ' ', [5, 4]]]) {
      const y = Y(p), x0 = Math.max(0, X(s.t)); if (y == null) continue;
      ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.setLineDash(dash); ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(end, y); ctx.stroke(); ctx.setLineDash([]); names.push({ y, col, t: txt + p.toFixed(2) });
    }
    if (run_) {
      const y = Y(s.far), x0 = Math.max(0, X(s.t)); if (y == null) continue;
      ctx.strokeStyle = COL.cut; ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]); ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(end, y); ctx.stroke(); ctx.setLineDash([]);
      names.push({ y, col: COL.cut, t: T('Cut loss: H1 tutup pecah ', 'Cut loss: H1 closes past ') + s.far.toFixed(2) });
    }
  }
  ctx.font = c.font(11, 600); names.sort((a, b) => a.y - b.y); let py = -1e9;
  for (const q of names) {
    if (q.y == null) continue; q.y = Math.max(q.y, py + 15); py = q.y;
    const w = ctx.measureText(q.t).width;
    ctx.fillStyle = 'rgba(25,24,22,0.82)'; ctx.fillRect(right - w - 10, q.y - 8, w + 8, 15); ctx.fillStyle = q.col; ctx.fillText(q.t, right - w - 6, q.y + 4);
  }
  if (!O.marks || sec > 3600) return;
  const mark = (t, price, below, txt, bg, fg) => { const b = at(t); if (!b) return; const x = X(b.t); if (x == null || x < -40 || x > right + 40) return; const y = below ? Y(b.l) : Y(b.h); if (y != null) c.tag(x, below ? y + 3 : y - 3, txt, bg, fg, below ? 'up' : 'down'); };
  for (const s of R.skips.slice(-25)) if (s.news) mark(s.t, s.e, s.d > 0, s.news + ': skip', COL.off, '#fff');
  const xs = sec >= 3600;
  const D = window.Demo && !A().replay ? Demo.state : { open: [], closed: [] }, same = (L, s) => L.some((x) => x.mode === LANE.mode && x.side === s.d && Math.abs(x.t - s.t) < 300);   // the demo marks its own trades
  const lastV = V && V.signals[V.signals.length - 1], ai = lastV && window.AI ? AI.signalInfo(lastV) : null;
  // candle 1 check of the AI study, next to the newest entries (M5 chart)
  if (V && window.AI && sec === 300) for (const v of V.signals.slice(-25)) {
    const k = AI.signalInfo(v), b = k && k.c1 != null ? at(v.t + 300) : null; if (!b) continue;
    const x = X(b.t), y = v.side > 0 ? Y(b.h) - 8 : Y(b.l) + 16; ctx.font = c.font(13, 700); ctx.fillStyle = k.c1 ? '#00E676' : '#ff6b6b'; ctx.textAlign = 'center'; ctx.fillText(k.c1 ? '✓' : '✗', x, y); ctx.textAlign = 'left';
  }
  for (const s of list) {
    if (!same(D.open, s)) mark(s.t, s.e, s.d > 0, (s.d > 0 ? 'BUY' : 'SELL') + (xs ? '' : ' ' + s.e.toFixed(2)) + (ai && lastV.raw === s ? ' · AI ' + ai.up + '/' + ai.n + (ai.skip ? ' skip' : '') + (ai.news ? ' · 📰 ' + ai.news : '') : ''), s.d > 0 ? COL.buy : COL.sell, '#fff');
    if (same(D.closed, s)) continue;
    if (s.st === 1 && !xs) mark(s.tx - 300, 0, s.d < 0, '✓ +' + O.tp, COL.ok, '#10201d');
    if (s.st === 2) mark(s.tx - 300, 0, s.d < 0, 'Cut loss ' + Math.round(s.pips), '#7f1d1d', '#ffd9d6');
  }
}
// a setting changed: new zones, panels and AI study
function again() { A().refresh(); A().panel(); if (window.AI) AI.onCompute(true); }
// ---------- settings ----------
const fill = (o) => { $('zf_nShow').value = o.nShow; $('zf_tp').value = String(o.tp); for (const k of ['bars', 'news', 'after', 'marks', 'alerts']) $('zf_' + k).checked = !!o[k]; $('zf_snr').checked = !!A().S.snrOn; $('zf_zj').checked = !!(window.ZJ && ZJ.on); };
$('zfOpen').addEventListener('click', () => { fill(O); if (!$('zfDlg').open) $('zfDlg').showModal(); });
$('zfEye').addEventListener('click', () => { O.on = !O.on; save(); A().refresh(); });
$('zfCancel').addEventListener('click', () => $('zfDlg').close());
$('zfDefaults').addEventListener('click', () => fill(DEF));
$('zfForm').addEventListener('submit', (e) => {
  e.preventDefault();
  for (const k of ['bars', 'news', 'after', 'marks', 'alerts']) O[k] = $('zf_' + k).checked;
  O.nShow = Math.max(1, Math.min(20, Math.round(+$('zf_nShow').value) || 5)); O.tp = +$('zf_tp').value || 30;
  save(); told = null; $('zfDlg').close();
  if ($('zf_snr').checked !== !!A().S.snrOn) $('snrEye').click();
  if (window.ZJ && $('zf_zj').checked !== !!ZJ.on) $('zjEye').click();
  again();
});
for (const id of ['zfOpen', 'zfEye']) for (const ev of ['pointerdown', 'pointerup', 'touchstart', 'mousedown']) $(id).addEventListener(ev, (e) => e.stopPropagation());
window.ZF = { get view() { return V; }, compute, draw, tick, ready, entries, cutAt, newsAt, get on() { return O.on; }, get opt() { return O; }, setTp(v) { O.tp = v; save(); again(); }, get state() { return { m5, R, full, failed }; } };
if (window.APP && window.APP.bars.length) window.APP.refresh();
})();
