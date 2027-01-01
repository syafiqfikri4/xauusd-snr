// XAUUSD SnR monitor: OANDA candles + SnR Gold v10.1 engine + Lightweight Charts.
{
'use strict';
const $ = (id) => document.getElementById(id);
const OFF = 8 * 3600; // chart shows Malaysia time
const GRAN = { M1: 'M1', M5: 'M5', M15: 'M15', M30: 'M30', H1: 'H1', H4: 'H4', D: 'D' };
const HOSTS = { practice: 'https://api-fxpractice.oanda.com', live: 'https://api-fxtrade.oanda.com' };

// ---------- settings ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
};
let S = Object.assign({ tf: 'M5', mode: 'Scalping', env: 'practice', proxy: '', showRisk: 2, acctBal: 1000, riskPct: 1, maxOpen: 5, exitMode: 'High win rate', spreadUsd: 0.3, nShow: 2, notif: false, chartType: 'candles', grid: 'fine', chartH: 0, sideW: 0, bg: 'tv', tables: false, src: 'oanda', tlNum: 3, tlExt: 30, tlLook: 300, shZones: true, shSR: true, shTL: true, shLines: true, snrOn: true }, store.get('snr.settings', {}));
let token = store.get('snr.token', '');
let cap = store.get('snr.cap', { id: '', key: '', pw: '' });
let ct = store.get('snr.ct', { cid: '', sec: '', tok: '' });
let demo = false;
const save = () => store.set('snr.settings', S);
if (!S.v22) { S.tables = false; S.v22 = 1; save(); } // info box moved to the side panel

// v41: the app follows one setup, Zone Fresh. SnR Gold and Zone Jurnal v1 are hidden, not deleted: their eye buttons bring them back
if (!S.v41) { S.snrOn = false; S.v41 = 1; save(); const zj = store.get('snr.zj', {}); zj.on = false; store.set('snr.zj', zj); }

if (S.auxOn === undefined) { S.auxOn = true; save(); }   // v42: trendlines + EMA50 have their own eye button

// ---------- state ----------
let allBars = [];   // live chart TF data, incl. forming bar
let bars = [];      // what the chart shows (all live bars, or bars up to the replay point)
let replay = null;  // { idx, timer, speed }
let htf = {};       // TF -> closed bars
let res = null;
let lastClosedT = 0;
let seenSig = new Set();
let firstRun = true;
let pollTimer = null, htfTimer = null, busy = false, errCount = 0;

// ---------- chart ----------
// TradingView dark theme colours (as on the TradingView iPad app); 'black' keeps the old black background
const THEMES = { claude: { bg: '#262624', text: '#C2C0B6', border: '#3D3D3A', grid: '250,249,245', ga: 0.06 }, tv: { bg: '#131722', text: '#B2B5BE', border: '#2A2E39', grid: '42,46,57', ga: 1 }, black: { bg: '#000000', text: '#9e9e9e', border: '#262626', grid: '255,255,255', ga: 0.08 } };
const TH = () => THEMES[S.bg] || THEMES.tv;
// v32: Claude look is the new default (once); the old gold look stays in Settings > App theme
if (!S.theme) { S.theme = 'claude'; S.bg = 'claude'; }
document.documentElement.className = 'th-' + S.theme;
const FONT = '-apple-system,BlinkMacSystemFont,"Trebuchet MS",Roboto,Ubuntu,sans-serif';
const F = (px, wt) => (wt || 400) + ' ' + px + 'px ' + FONT;
const LWC = window.LightweightCharts;
const chart = LWC.createChart($('chart'), {
  autoSize: true,
  layout: { background: { type: 'solid', color: 'rgba(0,0,0,0)' }, textColor: TH().text, fontSize: 12, fontFamily: FONT, attributionLogo: false },
  grid: { vertLines: { visible: false }, horzLines: { visible: false } },
  rightPriceScale: { borderColor: TH().border },
  timeScale: { borderColor: TH().border, timeVisible: true, secondsVisible: false, rightOffset: 30 },
  crosshair: { mode: 0, vertLine: { color: '#758696', labelBackgroundColor: '#2A2E39' }, horzLine: { color: '#758696', labelBackgroundColor: '#2A2E39' } },
  localization: { priceFormatter: (p) => p.toFixed(2) },
});
const PF = { type: 'price', precision: 2, minMove: 0.01 };
function makeSeries(type) {
  if (type === 'line') return chart.addLineSeries({ color: '#e7eaf0', lineWidth: 2, priceFormat: PF });
  if (type === 'area') return chart.addAreaSeries({ lineColor: '#6f9cff', topColor: 'rgba(111,156,255,0.35)', bottomColor: 'rgba(111,156,255,0.02)', lineWidth: 2, priceFormat: PF });
  if (type === 'bars') return chart.addBarSeries({ upColor: '#26a69a', downColor: '#ef5350', thinBars: false, priceFormat: PF });
  if (type === 'hollow') return chart.addCandlestickSeries({ upColor: 'rgba(0,0,0,0)', downColor: '#ef5350', borderUpColor: '#26a69a', borderDownColor: '#ef5350', wickUpColor: '#26a69a', wickDownColor: '#ef5350', priceFormat: PF });
  return chart.addCandlestickSeries({ upColor: '#089981', downColor: '#F23645', borderVisible: false, wickUpColor: '#089981', wickDownColor: '#F23645', priceFormat: PF });
}
let cs = makeSeries(S.chartType);
// display data for the chosen chart type (Heikin Ashi is display only; signals use real prices)
function zjPaint(d, t) { const c = window.ZJ && window.ZJ.color(t); if (c) d.color = d.wickColor = d.borderColor = c; }   // Zone Jurnal: candle in a zone / confirmed
function seriesData(list) {
  const ty = S.chartType;
  if (ty === 'line' || ty === 'area') return list.map((b) => ({ time: b.t + OFF, value: b.c }));
  if (ty === 'ha') {
    const out = []; let po = 0, pc = 0;
    list.forEach((b, i) => {
      const c = (b.o + b.h + b.l + b.c) / 4, o = i ? (po + pc) / 2 : (b.o + b.c) / 2;
      out.push({ time: b.t + OFF, open: o, high: Math.max(b.h, o, c), low: Math.min(b.l, o, c), close: c }); zjPaint(out[out.length - 1], b.t); po = o; pc = c;
    });
    return out;
  }
  return list.map((b) => {
    const d = { time: b.t + OFF, open: b.o, high: b.h, low: b.l, close: b.c }; zjPaint(d, b.t);
    if (selT != null && b.t > selT) { const c = b.c >= b.o ? 'rgba(38,166,154,0.28)' : 'rgba(239,83,80,0.28)'; d.color = d.wickColor = d.borderColor = c; }
    return d;
  });
}
let selT = null, selX = null; // replay start picker
const emaS = chart.addLineSeries({ color: 'rgba(41,98,255,0.6)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
let priceLines = [];

// ---------- overlay (zones) ----------
const cv = $('overlay'), ctx = cv.getContext('2d');
function sizeCanvas() {
  const r = $('chartArea').getBoundingClientRect(), d = window.devicePixelRatio || 1;
  cv.width = Math.round(r.width * d); cv.height = Math.round(r.height * d);
  cv.style.width = r.width + 'px'; cv.style.height = r.height + 'px';
  ctx.setTransform(d, 0, 0, d, 0, 0);
  gcv.width = cv.width; gcv.height = cv.height; gcv.style.width = cv.style.width; gcv.style.height = cv.style.height;
  gctx.setTransform(d, 0, 0, d, 0, 0);
  draw();
}
// ---------- grid (own, finer than the library grid) ----------
const gcv = $('gridCv'), gctx = gcv.getContext('2d');
const GRID = { fine: { px: 34, a: 0.75, name: 'Fine' }, normal: { px: 70, a: 1, name: 'Normal' }, off: { px: 0, a: 0, name: 'Off' } };
function niceStep(raw) {
  const p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}
function drawGrid() {
  const w = gcv.clientWidth, h = gcv.clientHeight, g = GRID[S.grid] || GRID.fine;
  gctx.clearRect(0, 0, w, h);
  if (!g.px || !bars.length) return;
  const ts = chart.timeScale(), right = ts.width(), plotH = h - ts.height();
  const pTop = cs.coordinateToPrice(0), pBot = cs.coordinateToPrice(plotH);
  if (pTop == null || pBot == null || pTop <= pBot) return;
  gctx.strokeStyle = 'rgba(' + TH().grid + ',' + (g.a * TH().ga) + ')'; gctx.lineWidth = 1; gctx.beginPath();
  const step = niceStep((pTop - pBot) * g.px / plotH);
  for (let p = Math.ceil(pBot / step) * step; p <= pTop; p += step) {
    const y = Math.round(cs.priceToCoordinate(p)) + 0.5; gctx.moveTo(0, y); gctx.lineTo(right, y);
  }
  const lr = ts.getVisibleLogicalRange(), sp = ts.options().barSpacing;
  if (lr && sp > 0) {
    const k = [1, 2, 3, 5, 6, 10, 12, 15, 20, 30, 48, 60, 96, 120, 240, 480].find((n) => n * sp >= g.px * 1.6) || 480;
    for (let i = Math.ceil(lr.from / k) * k; i <= lr.to; i += k) {
      const x = ts.logicalToCoordinate(i); if (x == null) continue;
      const X = Math.round(x) + 0.5; gctx.moveTo(X, 0); gctx.lineTo(X, plotH);
    }
  }
  gctx.stroke();
}
function barTimeAtOrAfter(t) {
  let lo = 0, hi = bars.length - 1;
  if (!bars.length) return null;
  if (t <= bars[0].t) return bars[0].t;
  while (lo < hi) { const m = (lo + hi) >> 1; if (bars[m].t < t) lo = m + 1; else hi = m; }
  return bars[lo].t;
}
// TradingView palette (what the Pine script uses)
const TV = { teal: '#089981', red: '#F23645', lime: '#00E676', orange: '#FF9800', yellow: '#FFEB3B', green: '#4CAF50' };
const riskCol = (l) => (l === 0 ? TV.lime : l === 1 ? TV.orange : TV.red);
const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
function rrect(x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
// label like Pine's label.new: side 'left' = arrow points left at (x,y); 'up' = arrow points up at (x,y); 'down' = arrow points down at (x,y)
function tag(x, y, txt, bg, fg, side) {
  const lines = String(txt).split('\n');
  ctx.font = F(11);
  const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 8, hh = 4 + lines.length * 13, a = 5;
  let bx, by;
  if (side === 'left') { bx = x + a; by = y - hh / 2; } else if (side === 'up') { bx = x - w / 2; by = y + a; } else if (side === 'down') { bx = x - w / 2; by = y - a - hh; } else { bx = x - w / 2; by = y - hh / 2; }
  ctx.fillStyle = bg; rrect(bx, by, w, hh, 3); ctx.fill();
  ctx.beginPath();
  if (side === 'left') { ctx.moveTo(x, y); ctx.lineTo(bx + 1, y - a); ctx.lineTo(bx + 1, y + a); }
  else if (side === 'up') { ctx.moveTo(x, y); ctx.lineTo(x - a, by + 1); ctx.lineTo(x + a, by + 1); }
  else if (side === 'down') { ctx.moveTo(x, y); ctx.lineTo(x - a, by + hh - 1); ctx.lineTo(x + a, by + hh - 1); }
  ctx.fill();
  ctx.fillStyle = fg; ctx.textAlign = 'center';
  lines.forEach((l, i) => ctx.fillText(l, bx + w / 2, by + 12 + i * 13));
  ctx.textAlign = 'left';
}
// tables on the chart, like the Pine tables (top right info, bottom right win rate)
function drawTable(rows, x, y, alignRight, alignBottom) {
  ctx.font = F(11);
  const pad = 5, lh = 16, ncol = Math.max(...rows.map((r) => r.cells.length));
  const colW = new Array(ncol).fill(0);
  rows.forEach((r) => { if (r.cells.length === ncol) r.cells.forEach((c, i) => (colW[i] = Math.max(colW[i], ctx.measureText(c.t).width + 2 * pad + 6))); });
  let W = colW.reduce((a, b) => a + b, 0);
  rows.forEach((r) => { if (r.cells.length === 1) W = Math.max(W, ctx.measureText(r.cells[0].t).width + 2 * pad); });
  const H = rows.length * lh + 4;
  const X0 = alignRight ? x - W : x, Y0 = alignBottom ? y - H : y;
  ctx.fillStyle = 'rgba(42,46,57,0.88)'; ctx.fillRect(X0, Y0, W, H);
  rows.forEach((r, ri) => {
    const yy = Y0 + 2 + ri * lh + 12;
    if (r.cells.length === 1) { ctx.fillStyle = r.cells[0].c || '#D1D4DC'; ctx.textAlign = 'center'; ctx.fillText(r.cells[0].t, X0 + W / 2, yy); ctx.textAlign = 'left'; return; }
    let xx = X0;
    r.cells.forEach((c, i) => {
      ctx.fillStyle = c.c || '#D1D4DC';
      if (i === 0) ctx.fillText(c.t, xx + pad, yy); else { ctx.textAlign = 'center'; ctx.fillText(c.t, xx + colW[i] / 2, yy); ctx.textAlign = 'left'; }
      xx += colW[i];
    });
  });
  return H;
}
function drawTables(right, plotH) {
  if (!S.tables || !res) return;
  const I = res.info;
  const up = I.upNow;
  if (!S.snrOn && window.ZF) {
    drawTable([{ cells: [{ t: 'Zone Fresh | zones H1 + M5 | exit: +' + ZF.opt.tp + ' pips', c: '#FFFFFF' }] }, { cells: [{ t: up ? 'Trend: up (above EMA50)' : 'Trend: down (below EMA50)', c: up ? TV.lime : TV.red }] },
      { cells: [{ t: 'Open trades: ' + (ZF.view ? ZF.view.trades.length : 0) + ' | ' + (I.inSess ? 'in session' : 'out of session (higher risk)'), c: '#FFFFFF' }] }], right - 4, 4, true, false);
    return;
  }
  drawTable([
    { cells: [{ t: 'SnR Gold v10.1 | ' + S.mode + ' | zones ' + I.nmA + (I.bOn ? ' + ' + I.nmB : '') + ' | exit: ' + S.exitMode, c: '#FFFFFF' }] },
    { cells: [{ t: up ? 'Trend: up (above EMA50). BUY = lower risk' : 'Trend: down (below EMA50). SELL = lower risk', c: up ? TV.lime : TV.red }] },
    { cells: [{ t: I.inZone ? 'IN ZONE · wait for rejection' : 'Not in a zone', c: I.inZone ? TV.yellow : '#B2B5BE' }] },
    { cells: [{ t: 'Open trades: ' + res.trades.length + ' | ' + (I.inSess ? 'in session' : 'out of session (higher risk)'), c: '#FFFFFF' }] },
  ], right - 4, 4, true, false);
}
// trendlines: part of the chart tools, shown with every setup
function drawTrend(ts) {
  const X = (i) => ts.logicalToCoordinate(i), Y = (p) => cs.priceToCoordinate(p);
  for (const l of (S.shTL ? res.tlines : [])) {
    const x1 = X(l.x1), x2 = X(l.x2), y1 = Y(l.y1), y2 = Y(l.y2);
    if ([x1, x2, y1, y2].some((v) => v == null)) continue;
    const c = l.up ? TV.teal : TV.red;
    ctx.strokeStyle = l.broken ? rgba(c, 0.45) : c; ctx.lineWidth = l.broken ? 1 : 2; ctx.setLineDash([6, 4]);
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  }
  ctx.setLineDash([]);
}
function drawIndicator(ts, right, h) {
  const X = (i) => ts.logicalToCoordinate(i);
  const Y = (p) => cs.priceToCoordinate(p);
  // small S/R bars at swing highs / lows
  ctx.lineWidth = 3; ctx.setLineDash([]);
  for (const b of (S.shSR ? res.srBars : [])) {
    const x1 = X(b.i - 1), x2 = X(b.i + 1), y = Y(b.y);
    if (x1 == null || x2 == null || y == null || x2 < 0 || x1 > right) continue;
    ctx.strokeStyle = rgba(b.up ? TV.teal : TV.red, 0.9);
    ctx.beginPath(); ctx.moveTo(x1, y); ctx.lineTo(x2, y); ctx.stroke();
  }
  ctx.setLineDash([]);
  // zones: box from the swing candle, extended right; label right of the last bar
  const labY = [];
  const lastC = bars.length ? bars[bars.length - 1].c : 0;
  const near = (side) => res.zones.filter((z) => z.side === side).sort((a, b) => Math.abs((a.lo + a.hi) / 2 - lastC) - Math.abs((b.lo + b.hi) / 2 - lastC))[0];
  const shownZ = S.shZones ? [near(1), near(-1)].filter(Boolean) : [];
  for (const z of shownZ) {
    const y1 = Y(z.hi), y2 = Y(z.lo);
    if (y1 == null || y2 == null) continue;
    const bt = barTimeAtOrAfter(z.t1);
    let x = bt == null ? 0 : ts.timeToCoordinate(bt + OFF);
    if (x == null) x = 0;
    const sup = z.side === 1, c = sup ? TV.teal : TV.red, hh = Math.max(2, y2 - y1);
    ctx.fillStyle = rgba(c, z.inZone ? 0.22 : 0.12); ctx.fillRect(x, y1, right - x, hh);
    ctx.strokeStyle = rgba(c, 0.8); ctx.lineWidth = 1; ctx.setLineDash(z.tf === res.info.nmA || z.flip > 0 ? [6, 5] : []);
    ctx.strokeRect(x + 0.5, y1 + 0.5, right - x - 1, hh - 1); ctx.setLineDash([]);
    // "start" marker at the swing candle
    if (x > 0) { if (z.kind === 1) tag(x, y1, 'start', rgba(c, 0.85), '#fff', 'down'); else tag(x, y2, 'start', rgba(c, 0.85), '#fff', 'up'); }
    ctx.font = F(11);
    ctx.fillStyle = riskCol(z.lvl);
    let ly = sup ? y2 + 13 : y1 - 4;
    while (labY.some((u) => Math.abs(u - ly) < 14)) ly += sup ? 14 : -14;
    labY.push(ly);
    ctx.textAlign = 'right';
    ctx.fillText((sup ? 'Support ' : 'Resistance ') + z.tf + ' · ' + z.risk, right - 8, ly);
    ctx.textAlign = 'left';
  }
  // signals: zone box at the signal, short Entry/SL/TP lines (20 bars); price labels only on the latest
  const sigs = res.signals, last = sigs[sigs.length - 1];
  for (const s of sigs) {
    const x0 = X(s.i), x2 = X(s.i + 20), xb = X(s.i - 12);
    if (x0 == null || x2 == null || x2 < 0 || xb > right) continue;
    const c = s.side === 1 ? TV.teal : TV.red;
    const ai = window.AI && window.AI.signalInfo ? window.AI.signalInfo(s) : null;
    const ow = window.Owner && window.Owner.chartInfo ? window.Owner.chartInfo(s) : null;   // the AI owner's view: higher modes + its own filters
    const skipped = (ai && ai.skip) || (ow && ow.skip);
    ctx.globalAlpha = skipped ? 0.35 : 1;
    const zy1 = Y(s.zoneHi), zy2 = Y(s.zoneLo);
    if (zy1 != null && zy2 != null) {
      ctx.fillStyle = rgba(c, 0.18); ctx.fillRect(xb, zy1, x2 - xb, Math.max(2, zy2 - zy1));
      ctx.strokeStyle = rgba(c, 0.6); ctx.lineWidth = 1; ctx.strokeRect(xb + 0.5, zy1 + 0.5, x2 - xb - 1, Math.max(2, zy2 - zy1) - 1);
    }
    const ln = (p, col, dash) => { const y = Y(p); if (y == null) return; ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.setLineDash(dash ? [5, 4] : []); ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x2, y); ctx.stroke(); };
    if (S.shLines) { ln(s.en, TV.yellow, false); ln(s.sl, TV.red, true); ln(s.tp1, TV.lime, true); ln(s.tp2, TV.green, true); }
    ctx.setLineDash([]);
    // triangle marker like Pine plotshape (triangleup below bar / triangledown above bar)
    const b = bars[s.i];
    if (b) {
      const buy = s.side === 1, ty = buy ? Y(b.l) + 6 : Y(b.h) - 6, sz = Math.max(5, Math.min(9, (X(s.i + 1) - x0) * 0.8));
      if (ty != null) {
        ctx.fillStyle = c; ctx.beginPath();
        if (buy) { ctx.moveTo(x0, ty); ctx.lineTo(x0 - sz, ty + sz * 1.6); ctx.lineTo(x0 + sz, ty + sz * 1.6); }
        else { ctx.moveTo(x0, ty); ctx.lineTo(x0 - sz, ty - sz * 1.6); ctx.lineTo(x0 + sz, ty - sz * 1.6); }
        ctx.fill();
        if (s === last) {
          const txt = (buy ? 'BUY' : 'SELL') + ' · ' + s.risk + (ai && ai.grade ? ' · AI ' + ai.grade : '') + (skipped ? ' skip' : '') + (ow && ow.tag ? ' · ' + ow.tag : '') + (ai && ai.news ? ' · 📰 ' + ai.news : '');
          const ga = ctx.globalAlpha; ctx.globalAlpha = 1;
          tag(x0, buy ? ty + sz * 1.6 + 2 : ty - sz * 1.6 - 2, txt, skipped ? '#5d5d5d' : ai && ai.grade === 'A' ? '#B8862B' : c, '#fff', buy ? 'up' : 'down');
          ctx.globalAlpha = ga;
        }
      }
      // candle 1 check from the AI study
      const b1 = bars[s.i + 1];
      if (ai && ai.c1 != null && b1) {
        const x1 = X(s.i + 1), yy = buy ? Y(b1.h) - 8 : Y(b1.l) + 16;
        if (x1 != null && yy != null) { ctx.font = F(13, 700); ctx.fillStyle = ai.c1 ? TV.lime : '#ff6b6b'; ctx.textAlign = 'center'; ctx.fillText(ai.c1 ? '✓' : '✗', x1, yy); ctx.textAlign = 'left'; }
      }
    }
    ctx.globalAlpha = 1;
    if (s === last && S.shLines) {
      // price tags stacked so they never overlap
      const tags = [[s.tp2, 'TP2 ' + s.tp2.toFixed(2), TV.green, '#fff'], [s.tp1, 'TP1 ' + s.tp1.toFixed(2), TV.lime, '#000'], [s.en, 'ENTRY ' + s.en.toFixed(2), TV.yellow, '#000'], [s.sl, 'SL ' + s.sl.toFixed(2), TV.red, '#fff']]
        .map((q) => ({ y: Y(q[0]), t: q[1], bg: q[2], fg: q[3] })).filter((q) => q.y != null).sort((a, b) => a.y - b.y);
      let py = -1e9;
      const tx = Math.min(x2, right - 96);
      for (const q of tags) { const ly = Math.max(q.y, py + 17); py = ly; if (Math.abs(ly - q.y) > 1) { ctx.strokeStyle = q.bg; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(tx, q.y); ctx.lineTo(tx + 4, ly); ctx.stroke(); } tag(tx + 4, ly, q.t, q.bg, q.fg, 'left'); }
    }
  }
}
// setups the AI invented (ai-control.js): purple diamonds, hollow while still on paper; lines + tag on the latest
function drawAiSetups(ts, right) {
  const list = window.AIC ? window.AIC.signals() : [];
  if (!list.length) return;
  const X = (i) => ts.logicalToCoordinate(i), Y = (p) => cs.priceToCoordinate(p);
  const P = '#9c6bff', last = list[list.length - 1];
  for (const g of list) {
    const b = bars[g.i], x = X(g.i);
    if (!b || x == null || x < -20 || x > right + 20) continue;
    const buy = g.side === 1, y = buy ? Y(b.l) + 22 : Y(b.h) - 22, r = 6;
    if (y == null) continue;
    ctx.beginPath(); ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath();
    if (g.stage === 'live') { ctx.fillStyle = P; ctx.fill(); } else { ctx.strokeStyle = P; ctx.lineWidth = 1.5; ctx.stroke(); }
    if (g === last) {
      const x2 = X(g.i + 20);
      if (S.shLines && x2 != null) {
        const ln = (p, col, dash) => { const yy = Y(p); if (yy == null) return; ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.setLineDash(dash ? [4, 4] : []); ctx.beginPath(); ctx.moveTo(x, yy); ctx.lineTo(x2, yy); ctx.stroke(); };
        ln(g.en, P, false); ln(g.sl, rgba(TV.red, 0.8), true); ln(g.tp, rgba(TV.lime, 0.8), true); ctx.setLineDash([]);
      }
      tag(x, buy ? y + r + 2 : y - r - 2, '◆ AI ' + (buy ? 'BUY' : 'SELL') + (g.stage === 'live' ? '' : ' · paper'), P, '#fff', buy ? 'up' : 'down');
    }
  }
}
// high-impact USD news windows (ai-news.js): light red band + name at the top
function drawNews(ts, right, h) {
  if (!window.AINews || !bars.length) return;
  const W = window.AINews.windows(); if (!W.length) return;
  const sec = SnR.TF_SEC[S.tf] || 300, lastI = bars.length - 1, lastT = bars[lastI].t;
  const L = (tt) => { if (tt >= lastT) return lastI + (tt - lastT) / sec; let lo = 0, hi = lastI; while (lo < hi) { const m = (lo + hi) >> 1; if (bars[m].t < tt) lo = m + 1; else hi = m; } return lo - (bars[lo].t - tt) / sec; };
  const top = 0, bot = h - ts.height(), used = [];
  for (const w of W) {
    if (w.t1 < bars[0].t) continue;
    const vr = ts.getVisibleLogicalRange();
    if (vr && (L(w.t0) > vr.to || L(w.t1) < vr.from)) continue;
    const x1 = ts.logicalToCoordinate(L(w.t0)), x2 = ts.logicalToCoordinate(L(w.t1));
    if (x1 == null || x2 == null || x2 < 0 || x1 > right) continue;
    ctx.fillStyle = 'rgba(239,68,68,0.10)'; ctx.fillRect(x1, top, Math.max(2, x2 - x1), bot - top);
    ctx.strokeStyle = 'rgba(239,68,68,0.55)'; ctx.lineWidth = 1; ctx.setLineDash([4, 4]);
    const xn = ts.logicalToCoordinate(L(w.t));
    if (xn != null) { ctx.beginPath(); ctx.moveTo(xn, top); ctx.lineTo(xn, bot); ctx.stroke(); }
    ctx.setLineDash([]);
    // name next to the news time line, kept clear of the fullscreen button; stacked when two are close
    ctx.font = F(11, 600);
    const txt = 'NEWS ' + w.label, tw = ctx.measureText(txt).width;
    const lx = Math.min(right - tw - 4, Math.max(56, (xn != null ? xn : x1) + 4));
    let ly = bot - 8;
    while (used.some((u) => Math.abs(u.x - lx) < u.w + 6 && u.y === ly)) ly -= 15;
    used.push({ x: lx, y: ly, w: tw });
    ctx.fillStyle = '#fca5a5'; ctx.fillText(txt, lx, ly);
  }
}
function drawZones(Z, ts, right, h) {
  const sec = SnR.TF_SEC[S.tf] || 300, n = bars.length - 1;
  const X = (t) => {
    if (t >= bars[n].t) return ts.logicalToCoordinate(n + Math.round((t - bars[n].t) / sec));
    if (t < bars[0].t) return -1e4;
    let lo = 0, hi = n; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (bars[m].t <= t) lo = m; else hi = m - 1; }
    return ts.logicalToCoordinate(lo);
  };
  try { Z.draw({ ctx, X, Y: (p) => cs.priceToCoordinate(p), right, h: h - ts.height(), tag, font: F, rgba, bars, tf: S.tf }); } catch (e) { console.warn('zones', e); }
}
function draw() {
  drawGrid();
  const w = cv.clientWidth, h = cv.clientHeight;
  ctx.clearRect(0, 0, w, h);
  if (!bars.length) return;
  const ts = chart.timeScale(), right = ts.width();
  const usedY = [];
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, right, h); ctx.clip();
  drawNews(ts, right, h);
  if (window.ZF) drawZones(window.ZF, ts, right, h);
  if (window.ZJ) drawZones(window.ZJ, ts, right, h);
  if (res && (S.snrOn || S.auxOn)) drawTrend(ts);
  if (res && S.snrOn) { drawIndicator(ts, right, h); drawAiSetups(ts, right); }
  if (window.Demo && !replay) {
    const X = (t) => { let lo = 0, hi = bars.length - 1; if (hi < 0 || t < bars[0].t) return null; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (bars[m].t <= t) lo = m; else hi = m - 1; } return ts.logicalToCoordinate(lo); };
    try { window.Demo.draw({ ctx, X, Y: (p) => cs.priceToCoordinate(p), right, tag }); } catch (e) { /* demo marks are optional */ }
  }
  drawShapes(right);
  drawTables(right, h - ts.height());
  if (selX != null) {
    ctx.strokeStyle = '#2962ff'; ctx.lineWidth = 2; ctx.setLineDash([]);
    ctx.beginPath(); ctx.moveTo(selX, 0); ctx.lineTo(selX, h); ctx.stroke();
    const lab = 'Re: ' + new Date((selT + OFF) * 1000).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: '2-digit', timeZone: 'UTC' }) + '  ' + tMy(selT).split(' ')[1]; ctx.font = F(11);
    const w2 = ctx.measureText(lab).width + 16, lx = Math.max(0, Math.min(right - w2, selX - w2 / 2));
    ctx.fillStyle = '#2962ff'; ctx.fillRect(lx, h - 26, w2, 24); ctx.fillStyle = '#fff'; ctx.fillText(lab, lx + 8, h - 9);
    ctx.font = '22px sans-serif'; ctx.fillText('✂', selX - 10, h / 2);
  }
  drawSel(right);
  ctx.restore();
}
chart.timeScale().subscribeVisibleLogicalRangeChange(() => requestAnimationFrame(draw));
new ResizeObserver(sizeCanvas).observe($('chartArea'));
// redraw when the price scale is stretched or moved (the library has no event for that)
let lastView = '';
(function watchView() {
  if (bars.length) {
    const v = cs.priceToCoordinate(bars[bars.length - 1].c) + '|' + cs.coordinateToPrice(0);
    if (v !== lastView) { lastView = v; draw(); }
  }
  requestAnimationFrame(watchView);
})();
// ---------- full screen + chart height ----------
const FS_IN = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>';
const FS_OUT = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>';
function setFs(on) {
  document.body.classList.toggle('fs', on);
  $('fsBtn').innerHTML = on ? FS_OUT : FS_IN;
  $('fsBtn').setAttribute('aria-label', on ? 'Exit full screen' : 'Full screen chart');
  const de = document.documentElement, rf = de.requestFullscreen || de.webkitRequestFullscreen;
  const inFs = document.fullscreenElement || document.webkitFullscreenElement;
  try {
    if (on && rf && !inFs) { const p = rf.call(de); if (p && p.catch) p.catch(() => {}); }
    if (!on && inFs) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  } catch (e) { /* iPhone Safari has no full screen API: the CSS layout still fills the screen */ }
}
$('fsBtn').innerHTML = FS_IN;
$('fsBtn').addEventListener('click', (e) => { e.stopPropagation(); setFs(!document.body.classList.contains('fs')); });
for (const ev of ['pointerdown', 'pointerup', 'touchstart', 'mousedown']) $('fsBtn').addEventListener(ev, (e) => e.stopPropagation(), { capture: false });
const onFsChange = () => { if (!(document.fullscreenElement || document.webkitFullscreenElement) && document.body.classList.contains('fs')) setFs(false); };
document.addEventListener('fullscreenchange', onFsChange); document.addEventListener('webkitfullscreenchange', onFsChange);
function applyChartH() {
  const a = $('chartArea');
  if (S.chartH > 0) { a.style.flex = 'none'; a.style.height = S.chartH + 'px'; } else { a.style.flex = ''; a.style.height = ''; }
}
applyChartH();
(function () {
  const bar = $('sizeBar'); let y0 = 0, h0 = 0, on = false, lastTap = 0;
  bar.addEventListener('pointerdown', (e) => {
    e.preventDefault(); on = true; y0 = e.clientY; h0 = $('chartArea').getBoundingClientRect().height; bar.setPointerCapture(e.pointerId);
    const now = Date.now(); if (now - lastTap < 350) { S.chartH = 0; save(); applyChartH(); on = false; } lastTap = now;
  });
  bar.addEventListener('pointermove', (e) => {
    if (!on) return;
    S.chartH = Math.round(Math.max(200, Math.min(window.innerHeight - 60, h0 + e.clientY - y0))); applyChartH();
  });
  const end = () => { if (on) { on = false; save(); } };
  bar.addEventListener('pointerup', end); bar.addEventListener('pointercancel', end);
})();
function applySideW() { const a = document.querySelector('aside'); a.style.width = S.sideW > 0 ? S.sideW + 'px' : ''; }
applySideW();
(function () {
  const bar = $('wBar'); let x0 = 0, w0 = 0, on = false, lastTap = 0;
  bar.addEventListener('pointerdown', (e) => {
    e.preventDefault(); on = true; x0 = e.clientX; w0 = document.querySelector('aside').getBoundingClientRect().width; bar.setPointerCapture(e.pointerId);
    const now = Date.now(); if (now - lastTap < 350) { S.sideW = 0; save(); applySideW(); on = false; } lastTap = now;
  });
  bar.addEventListener('pointermove', (e) => {
    if (!on) return;
    S.sideW = Math.round(Math.max(240, Math.min(window.innerWidth - 360, w0 - (e.clientX - x0)))); applySideW();
  });
  const end = () => { if (on) { on = false; save(); } };
  bar.addEventListener('pointerup', end); bar.addEventListener('pointercancel', end);
})();
function applyTheme() {
  const t = TH();
  document.documentElement.className = 'th-' + (S.theme || 'claude') + (S.snrOn ? '' : ' noSnr');
  $('chartArea').style.background = t.bg;
  chart.applyOptions({ layout: { textColor: t.text }, rightPriceScale: { borderColor: t.border }, timeScale: { borderColor: t.border } });
  $('lgSym').textContent = S.src === 'binance' && !demo ? 'PAX Gold / TetherUS' : 'Gold Spot / U.S. Dollar';
  if (S.src === 'capital' && !demo) $('lgSym').textContent = 'Gold';
  $('lgSrc').textContent = demo ? 'OANDA' : S.src === 'ctrader' ? 'CTRADER' : S.src === 'sifting' ? 'SIFTING' : S.src === 'binance' ? 'BINANCE' : S.src === 'capital' ? 'CAPITALCOM' : 'OANDA';
  { const bn = S.src === 'binance' && !demo, sy = document.querySelector('.sym'); sy.querySelector('span').textContent = bn ? 'PAX Gold / TetherUS' : 'Gold / US Dollar'; sy.querySelector('b').textContent = bn ? 'PAXGUSDT' : 'XAUUSD'; }
  $('lgTf').textContent = S.tf.replace('M', '').replace('H1', '60').replace('H4', '240');
  draw();
}
applyTheme();
function setGridLbl() { const t = 'Grid: ' + (GRID[S.grid] || GRID.fine).name; $('gridLbl').textContent = t; $('gridBtn').title = t; $('gridBtn').setAttribute('aria-label', t); }
setGridLbl();
$('gridBtn').addEventListener('click', () => { const o = ['fine', 'normal', 'off']; S.grid = o[(o.indexOf(S.grid) + 1) % 3]; save(); setGridLbl(); draw(); });


// ---------- drawing tools ----------
let shapes = store.get('snr.draw', []);
let tool = '', color = '#f5d142', cur = null;
const saveShapes = () => store.set('snr.draw', shapes);
const tfSec = () => SnR.TF_SEC[S.tf];
function xToT(x) {
  const lg = chart.timeScale().coordinateToLogical(x);
  if (lg == null || !bars.length) return null;
  const n = bars.length, i0 = Math.max(0, Math.min(n - 1, Math.floor(lg)));
  return bars[i0].t + (lg - i0) * tfSec();
}
function tToX(t) {
  if (!bars.length) return null;
  let lo = 0, hi = bars.length - 1;
  if (t < bars[0].t) return chart.timeScale().logicalToCoordinate((t - bars[0].t) / tfSec());
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (bars[m].t <= t) lo = m; else hi = m - 1; }
  let f = (t - bars[lo].t) / tfSec();
  if (lo < bars.length - 1) f = Math.min(f, 0.999);
  return chart.timeScale().logicalToCoordinate(lo + f);
}
const yP = (p) => cs.priceToCoordinate(p);
function shapeXY(s) {
  if (s.type === 'h') return { y: yP(s.p1) };
  if (s.type === 'p') return { pts: s.pts.map(([t, p]) => [tToX(t), yP(p)]) };
  return { x1: tToX(s.t1), y1: yP(s.p1), x2: tToX(s.t2), y2: yP(s.p2) };
}
function drawShapes(right) {
  const all = cur ? shapes.concat([cur]) : shapes;
  ctx.lineWidth = 2; ctx.setLineDash([]);
  for (const s of all) {
    const g = shapeXY(s);
    ctx.strokeStyle = s.col; ctx.fillStyle = s.col;
    if (s.type === 'h') {
      if (g.y == null) continue;
      ctx.beginPath(); ctx.moveTo(0, g.y); ctx.lineTo(right, g.y); ctx.stroke();
      ctx.font = F(11);
      ctx.fillText(s.p1.toFixed(2), right - 60, g.y - 5);
    } else if (s.type === 't') {
      if ([g.x1, g.y1, g.x2, g.y2].some((v) => v == null)) continue;
      pipTag(s, g.x2, g.y2 - 10, false);
      // extend to the right edge
      ctx.beginPath(); ctx.moveTo(g.x1, g.y1); ctx.lineTo(g.x2, g.y2); ctx.stroke();
      for (const [x, y] of [[g.x1, g.y1], [g.x2, g.y2]]) { ctx.beginPath(); ctx.arc(x, y, 3.5, 0, 7); ctx.fill(); }
    } else if (s.type === 'r') {
      if ([g.x1, g.y1, g.x2, g.y2].some((v) => v == null)) continue;
      const x = Math.min(g.x1, g.x2), y = Math.min(g.y1, g.y2), w = Math.abs(g.x2 - g.x1), h = Math.abs(g.y2 - g.y1);
      ctx.globalAlpha = 0.18; ctx.fillRect(x, y, w, h); ctx.globalAlpha = 1; ctx.strokeRect(x, y, w, h);
      pipTag(s, (g.x1 + g.x2) / 2, y - 8, false);
    } else if (s.type === 'm') {
      if ([g.x1, g.y1, g.x2, g.y2].some((v) => v == null)) continue;
      const up = s.p2 >= s.p1, c = up ? '38,166,154' : '239,83,80';
      const x = Math.min(g.x1, g.x2), y = Math.min(g.y1, g.y2), w = Math.abs(g.x2 - g.x1), h = Math.abs(g.y2 - g.y1);
      ctx.fillStyle = `rgba(${c},0.22)`; ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = `rgb(${c})`; ctx.beginPath(); ctx.moveTo(g.x1, g.y1); ctx.lineTo(g.x1, g.y2); ctx.lineTo(g.x2, g.y2); ctx.stroke();
      pipTag(s, (g.x1 + g.x2) / 2, up ? y - 8 : y + h + 26, true);
    } else if (s.type === 'p') {
      const pts = g.pts.filter(([x, y]) => x != null && y != null);
      if (pts.length < 2) continue;
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]); for (const [x, y] of pts.slice(1)) ctx.lineTo(x, y); ctx.stroke();
    }
  }
}
function drawSel(right) {
  const s = shapes[selI]; if (!s) return;
  const g = shapeXY(s);
  ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#2d5bd7'; ctx.lineWidth = 2;
  const pts = s.type === 'h' ? [[right / 2, g.y]] : s.type === 'p' ? [] : [[g.x1, g.y1], [g.x2, g.y2]];
  for (const [x, y] of pts) { if (x == null || y == null) continue; ctx.beginPath(); ctx.arc(x, y, 8, 0, 7); ctx.fill(); ctx.stroke(); }
}
function pipTag(s, cx, by, bars2) {
  const d = s.p2 - s.p1, pips = d / (S.pipUsd || 0.1);
  const nb = Math.round(Math.abs(s.t2 - s.t1) / tfSec());
  const txt = (d >= 0 ? '+' : '') + pips.toFixed(1) + ' pip  (' + (d >= 0 ? '+' : '') + d.toFixed(2) + ')' + (bars2 ? '  ·  ' + nb + ' bar' : '');
  ctx.font = F(11);
  const w = ctx.measureText(txt).width + 14;
  ctx.fillStyle = d >= 0 ? '#1f8f84' : '#c0392b';
  ctx.fillRect(cx - w / 2, by - 18, w, 22);
  ctx.fillStyle = '#fff'; ctx.fillText(txt, cx - w / 2 + 7, by - 2);
}
function distTo(s, x, y) {
  const g = shapeXY(s), seg = (ax, ay, bx, by) => {
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy || 1;
    const k = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L));
    return Math.hypot(x - ax - k * dx, y - ay - k * dy);
  };
  if (s.type === 'h') return g.y == null ? 1e9 : Math.abs(y - g.y);
  if (s.type === 'p') { let d = 1e9; for (let i = 1; i < g.pts.length; i++) d = Math.min(d, seg(...g.pts[i - 1], ...g.pts[i])); return d; }
  if ([g.x1, g.y1, g.x2, g.y2].some((v) => v == null)) return 1e9;
  if (s.type === 't') return seg(g.x1, g.y1, g.x2, g.y2);
  const x1 = Math.min(g.x1, g.x2), x2 = Math.max(g.x1, g.x2), y1 = Math.min(g.y1, g.y2), y2 = Math.max(g.y1, g.y2);
  return x >= x1 && x <= x2 && y >= y1 && y <= y2 ? 0 : 1e9;
}
const HINTS = { h: 'Tap the chart to place a horizontal line.', t: 'Touch the first point, drag to the second.', r: 'Touch one corner, drag to the opposite corner. Height is shown in pips.', m: 'Touch the start price, drag to the end price to count pips.', p: 'Draw freely with your finger or Apple Pencil.', e: 'Tap a drawing to erase it.' };
function setTool(t) {
  tool = t;
  for (const b of $('tools').querySelectorAll('[data-tool]')) b.classList.toggle('on', b.dataset.tool === t);
  cv.classList.toggle('drawing', !!t);
  $('toolHint').textContent = HINTS[t] || '';
}
function pos(e) { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
cv.addEventListener('pointerdown', (e) => {
  if (!tool || !bars.length) return;
  e.preventDefault(); cv.setPointerCapture(e.pointerId);
  const [x, y] = pos(e), t = xToT(x), p = cs.coordinateToPrice(y);
  if (t == null || p == null) return;
  if (tool === 'e') {
    let bi = -1, bd = 14;
    shapes.forEach((s, i) => { const d = distTo(s, x, y); if (d < bd) { bd = d; bi = i; } });
    if (bi >= 0) { shapes.splice(bi, 1); selI = -1; saveShapes(); draw(); }
    return;
  }
  if (tool !== 'p') {
    const hh = hitShape(x, y);
    if (hh && (hh.part !== 'body' || tool !== 'e')) { selI = hh.i; drag = { part: hh.part, t0: t, p0: p, orig: JSON.parse(JSON.stringify(shapes[hh.i])) }; draw(); return; }
  }
  if (tool === 'h') { shapes.push({ type: 'h', p1: p, col: color }); saveShapes(); setTool(''); draw(); return; }
  cur = tool === 'p' ? { type: 'p', pts: [[t, p]], col: color } : { type: tool, t1: t, p1: p, t2: t, p2: p, col: color };
});
cv.addEventListener('pointermove', (e) => {
  if (!cur) return;
  const [x, y] = pos(e), t = xToT(x), p = cs.coordinateToPrice(y);
  if (t == null || p == null) return;
  if (cur.type === 'p') cur.pts.push([t, p]); else { cur.t2 = t; cur.p2 = p; }
  draw();
});
function endDraw() {
  if (!cur) return;
  const g = shapeXY(cur);
  const tiny = cur.type === 'p' ? cur.pts.length < 3 : Math.hypot((g.x2 || 0) - (g.x1 || 0), (g.y2 || 0) - (g.y1 || 0)) < 6;
  if (!tiny) { shapes.push(cur); saveShapes(); }
  cur = null;
  if (tool !== 'p') setTool('');
  draw();
}
cv.addEventListener('pointerup', endDraw);
cv.addEventListener('pointercancel', endDraw);
$('tools').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.tool !== undefined) setTool(b.dataset.tool === tool ? '' : b.dataset.tool);
  else if (b.dataset.col) { color = b.dataset.col; if (shapes[selI]) { shapes[selI].col = color; saveShapes(); draw(); } for (const s of $('tools').querySelectorAll('.sw')) s.classList.toggle('on', s === b); }
  else if (b.id === 'undoBtn') { shapes.pop(); selI = -1; saveShapes(); draw(); }
  else if (b.id === 'clearBtn') {
    if (b.dataset.armed) { shapes = []; selI = -1; saveShapes(); draw(); delete b.dataset.armed; b.firstElementChild.textContent = 'Clear'; }
    else { b.dataset.armed = '1'; b.firstElementChild.textContent = 'Sure?'; setTimeout(() => { delete b.dataset.armed; b.firstElementChild.textContent = 'Clear'; }, 3000); }
  }
});

// select + drag drawings in cursor mode (blocks chart pan only when a drawing is touched)
let selI = -1, drag = null;
function hitShape(x, y) {
  const right = chart.timeScale().width();
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i], g = shapeXY(s);
    if (s.type !== 'h' && s.type !== 'p') {
      if (g.x1 != null && Math.hypot(x - g.x1, y - g.y1) < 18) return { i, part: 'a' };
      if (g.x2 != null && Math.hypot(x - g.x2, y - g.y2) < 18) return { i, part: 'b' };
    }
    if (x < right && distTo(s, x, y) < 12) return { i, part: 'body' };
  }
  return null;
}
function evXY(e) { const r = cv.getBoundingClientRect(), p = e.touches ? e.touches[0] : e; return [p.clientX - r.left, p.clientY - r.top]; }
function startDrag(e) {
  if (tool || !bars.length || cv.dataset.sel) return;
  const [x, y] = evXY(e), h = hitShape(x, y);
  if (!h) { if (selI >= 0 && e.type === 'pointerdown') { selI = -1; draw(); } return; }
  e.stopPropagation(); if (e.cancelable) e.preventDefault();
  if (e.type !== 'pointerdown') return;
  selI = h.i;
  const s = shapes[h.i];
  drag = { part: h.part, t0: xToT(x), p0: cs.coordinateToPrice(y), orig: JSON.parse(JSON.stringify(s)) };
  draw();
}
for (const ev of ['pointerdown', 'touchstart', 'mousedown']) $('chartArea').addEventListener(ev, startDrag, { capture: true, passive: false });
window.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const [x, y] = evXY(e), t = xToT(x), p = cs.coordinateToPrice(y);
  if (t == null || p == null) return;
  const s = shapes[selI], o = drag.orig, dt = t - drag.t0, dp = p - drag.p0;
  if (drag.part === 'a') { s.t1 = t; s.p1 = p; }
  else if (drag.part === 'b') { s.t2 = t; s.p2 = p; }
  else if (s.type === 'h') s.p1 = o.p1 + dp;
  else if (s.type === 'p') s.pts = o.pts.map(([a, b]) => [a + dt, b + dp]);
  else { s.t1 = o.t1 + dt; s.t2 = o.t2 + dt; s.p1 = o.p1 + dp; s.p2 = o.p2 + dp; }
  draw();
}, { passive: true });
const endDrag = () => { if (drag) { drag = null; saveShapes(); draw(); } };
window.addEventListener('pointerup', endDrag);
window.addEventListener('pointercancel', endDrag);
document.addEventListener('touchmove', (e) => { if (drag && e.cancelable) e.preventDefault(); }, { passive: false });

// ---------- quick ring menu (tap the chart, like MT5) ----------
const ICON = {
  h: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 12h18"/><circle cx="12" cy="12" r="2"/></svg>',
  t: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 19L20 5"/><circle cx="4" cy="19" r="2"/><circle cx="20" cy="5" r="2"/></svg>',
  r: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="7" width="16" height="10" rx="1"/></svg>',
  m: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3v18"/><path d="M8 7l4-4 4 4"/><path d="M8 17l4 4 4-4"/></svg>',
  p: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 20l4-1 11-11-3-3L5 16z"/></svg>',
  e: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 4l5 5-10 10H6l-3-3z"/><path d="M11 19h10"/></svg>',
};
const RING = [
  ...['M1', 'M5', 'M15', 'H1', 'H4'].map((tf) => ({ tf, label: tf, aria: 'Timeframe ' + tf })),
  { tool: 'e', label: ICON.e, aria: 'Erase' }, { tool: 'm', label: ICON.m, aria: 'Measure pips' },
  { tool: 'r', label: ICON.r, aria: 'Rectangle' }, { tool: 't', label: ICON.t, aria: 'Trend line' }, { tool: 'h', label: ICON.h, aria: 'Horizontal line here' },
];
let ringAt = null;
function openRing(x, y) {
  const el = $('ring'), area = $('chartArea').getBoundingClientRect();
  ringAt = { x, y, p: cs.coordinateToPrice(y) };
  const cx = Math.max(125, Math.min(area.width - 125, x)), cy = Math.max(125, Math.min(area.height - 125, y));
  el.style.left = cx + 'px'; el.style.top = cy + 'px';
  // TFs on the top arc (left to right), tools on the bottom arc (right to left)
  const n = RING.length, R0 = 88;
  el.innerHTML = RING.map((it, i) => {
    const a = Math.PI - (i + 0.5) * (2 * Math.PI / n); // start at left, go clockwise over the top
    const bx = 125 + R0 * Math.cos(a), by = 125 - R0 * Math.sin(a);
    const on = it.tf ? it.tf === S.tf : false;
    return `<button role="menuitem" data-i="${i}" class="${on ? 'on' : ''}" style="left:${bx.toFixed(1)}px;top:${by.toFixed(1)}px" aria-label="${it.aria}">${it.label}</button>`;
  }).join('') + '<button class="x" data-close="1" aria-label="Close menu">' + (ringAt.p != null ? ringAt.p.toFixed(2) : 'Close') + '</button>';
  el.classList.add('open');
}
function closeRing() { $('ring').classList.remove('open'); ringAt = null; }
$('ring').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  e.stopPropagation();
  const it = RING[+b.dataset.i], at = ringAt;
  closeRing();
  if (!it) return;
  if (it.tf) { if (it.tf !== S.tf) { S.tf = it.tf; save(); markTf(); loadAll(); } return; }
  if (it.tool === 'h' && at && at.p != null) { shapes.push({ type: 'h', p1: at.p, col: color }); saveShapes(); draw(); return; }
  setTool(it.tool);
});
for (const ev of ['pointerdown', 'touchstart', 'mousedown']) $('ring').addEventListener(ev, (e) => e.stopPropagation());
let tapStart = null;
$('chartArea').addEventListener('pointerdown', (e) => {
  if ($('ring').contains(e.target) || e.target.closest('#fsBtn, .lgB')) return;
  tapStart = { x: e.clientX, y: e.clientY, t: Date.now(), wasOpen: !!ringAt, blocked: !!drag || !!tool };
}, { capture: true });
$('chartArea').addEventListener('pointerup', (e) => {
  const s = tapStart; tapStart = null;
  if (!s || s.blocked || cv.dataset.sel || $('ring').contains(e.target) || e.target.closest('#fsBtn, .lgB')) return;
  if (Math.hypot(e.clientX - s.x, e.clientY - s.y) > 8 || Date.now() - s.t > 400) { if (s.wasOpen) closeRing(); return; }
  if (s.wasOpen) { closeRing(); return; }
  const r = $('chartArea').getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  if (pickReplay) {
    pickReplay = false; $('toolHint').textContent = '';
    const lg = chart.timeScale().coordinateToLogical(x);
    if (lg != null) startReplayAt(Math.round(lg) + 1);
    return;
  }
  if (x > chart.timeScale().width() || hitShape(x, y)) return;
  openRing(x, y);
}, { capture: true });

// ---------- replay (learn by stepping through past candles) ----------
const SPEEDS = [0.5, 1, 2, 3, 5, 10];
function startReplayAt(i) {
  stopReplay(true);
  replay = { idx: Math.max(60, Math.min(allBars.length - 1, i)), timer: null, speed: rpSpeed, start: 0 };
  replay.start = replay.idx;
  $('replayBar').hidden = false; $('statusTxt').textContent = 'Replay';
  $('dot').style.background = '#6f9cff';
  showReplay();
}
function showReplay() {
  bars = allBars.slice(0, replay.idx).map((b) => Object.assign({}, b, { done: true }));
  replay.frame = 0;
  compute(true);
  rpUi();
}
function rpUi() {
  const s = $('rpSeek');
  s.min = 60; s.max = allBars.length; s.value = replay.idx;
  s.style.setProperty('--pct', ((replay.idx - 60) / Math.max(1, allBars.length - 60) * 100) + '%');
  $('rpInfo').textContent = tMy(bars[bars.length - 1].t);
  $('rpEnd').textContent = tMy(allBars[allBars.length - 1].t);
  $('rpPlay').innerHTML = replay.timer ? PAUSE_ICO : PLAY_ICO;
  $('rpSelect').classList.toggle('on', !!cv.dataset.sel);
  $('rpTf').textContent = TF_SHORT[S.tf];
  $('rpPlay').setAttribute('aria-label', replay.timer ? 'Pause' : 'Play');
}
// one candle is drawn in 5 frames (open -> wick -> wick -> close) so playback looks like a video
const FRAMES = 5;
function frameBar(b, f) {
  const bull = b.c >= b.o, path = bull ? [b.o, b.l, b.h, b.c] : [b.o, b.h, b.l, b.c];
  const k = Math.min(path.length - 1, Math.floor(f * (path.length - 1) / (FRAMES - 1)));
  const seen = path.slice(0, k + 1), c = path[k];
  return { t: b.t, o: b.o, h: Math.max(...seen), l: Math.min(...seen), c, done: false };
}
function tickReplay() {
  if (!replay) return;
  if (replay.idx >= allBars.length) { pauseReplay(); rpUi(); return; }
  replay.frame = (replay.frame || 0) + 1;
  if (replay.frame >= FRAMES) { stepReplay(1); return; }
  const nb = frameBar(allBars[replay.idx], replay.frame);
  const shown = bars.concat([nb]);
  const sd = seriesData(shown.slice(-2));
  try { cs.update(sd[sd.length - 1]); } catch (e) {}
  $('price').textContent = fmt(nb.c);
}
function stepReplay(n) {
  if (!replay) return;
  replay.idx = Math.max(60, Math.min(allBars.length, replay.idx + n));
  if (replay.idx >= allBars.length) pauseReplay();
  showReplay();
  if (replay.timer) chart.timeScale().scrollToRealTime();
}
let seekRaf = 0;
const svgI = (d) => '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">' + d + '</svg>';
const PLAY_ICO = svgI('<path d="M7 5l12 7-12 7z"/>'), PAUSE_ICO = svgI('<path d="M8 5v14M16 5v14"/>');
const TF_SHORT = { M1: '1m', M5: '5m', M15: '15m', H1: '1h', H4: '4h' };
let rpSpeed = 1;
$('rpSeek').addEventListener('input', (e) => {
  if (!replay) return;
  pauseReplay();
  replay.idx = +e.target.value;
  cancelAnimationFrame(seekRaf);
  seekRaf = requestAnimationFrame(() => { showReplay(); chart.timeScale().scrollToRealTime(); });
});
function pauseReplay() { if (replay && replay.timer) { clearInterval(replay.timer); replay.timer = null; } }
function playReplay() {
  if (!replay) return;
  if (replay.timer) { pauseReplay(); showReplay(); return; }
  if (replay.idx >= allBars.length) replay.idx = replay.start;
  replay.timer = setInterval(tickReplay, 1000 / replay.speed / FRAMES);
  chart.timeScale().scrollToRealTime();
  showReplay();
}
function stopReplay(silent) {
  pauseReplay();
  const was = !!replay; replay = null;
  $('replayBar').hidden = true;
  if (!silent && was) { bars = allBars; compute(true); chart.timeScale().scrollToRealTime(); status('Live · ' + srcName(), demo ? '#f5b041' : '#4cc9b0'); }
}
let pickReplay = false;
// pick the start bar like TradingView: a blue line follows your finger, later candles fade, tap to cut
function beginSelect() {
  pauseReplay();
  if (replay) { bars = allBars; replay.selecting = true; } 
  setTool(''); cv.classList.add('drawing'); cv.dataset.sel = '1';
  $('replayBar').hidden = false; $('rpSelect').classList.add('on'); $('rpTf').textContent = TF_SHORT[S.tf]; $('rpSpeed').textContent = rpSpeed + 'x'; $('rpPlay').innerHTML = PLAY_ICO;
  $('toolHint').textContent = 'Move your finger to choose where the replay starts, then lift (or tap) to cut.';
  const x = chart.timeScale().width() * 0.6; moveSel(x);
}
function moveSel(x) {
  const lg = chart.timeScale().coordinateToLogical(x); if (lg == null) return;
  const i = Math.max(60, Math.min(allBars.length - 1, Math.round(lg)));
  selT = allBars[i].t; selX = chart.timeScale().logicalToCoordinate(i);
  cs.setData(seriesData(allBars)); draw();
}
function endSelect(cut) {
  cv.classList.remove('drawing'); delete cv.dataset.sel; $('toolHint').textContent = '';
  const t0 = selT; selT = null; selX = null;
  $('rpSelect').classList.remove('on');
  if (!cut || t0 == null) { cs.setData(seriesData(bars)); draw(); if (!replay) $('replayBar').hidden = true; return; }
  const i = allBars.findIndex((b) => b.t === t0);
  startReplayAt(i + 1);
}
cv.addEventListener('pointerdown', (e) => { if (cv.dataset.sel) { e.preventDefault(); e.stopPropagation(); cv.setPointerCapture(e.pointerId); moveSel(pos(e)[0]); } }, true);
cv.addEventListener('pointermove', (e) => { if (cv.dataset.sel) { e.stopPropagation(); moveSel(pos(e)[0]); } }, true);
cv.addEventListener('pointerup', (e) => { if (cv.dataset.sel) { e.stopPropagation(); endSelect(true); } }, true);
$('replayBtn').addEventListener('click', () => {
  if (replay || cv.dataset.sel) { if (cv.dataset.sel) endSelect(false); stopReplay(); return; }
  beginSelect();
});
$('rpSelect').addEventListener('click', () => { $('rpSelect').classList.add('on'); beginSelect(); });
$('rpTf').addEventListener('click', async () => {
  const order = ['M1', 'M5', 'M15', 'H1', 'H4'];
  S.tf = order[(order.indexOf(S.tf) + 1) % order.length]; save(); markTf();
  $('rpTf').textContent = TF_SHORT[S.tf];
  await loadAll();
  $('replayBar').hidden = false; beginSelect();
});
$('rpLive').addEventListener('click', () => stopReplay());
$('rpPlay').addEventListener('click', playReplay);
$('rpNext').addEventListener('click', () => { pauseReplay(); stepReplay(1); });
$('rpBack').addEventListener('click', () => { pauseReplay(); stepReplay(-1); });
$('rpRestart').addEventListener('click', () => { pauseReplay(); replay.idx = replay.start; showReplay(); });
$('rpSpeed').addEventListener('click', () => {
  rpSpeed = replay.speed = SPEEDS[(SPEEDS.indexOf(replay.speed) + 1) % SPEEDS.length];
  $('rpSpeed').textContent = replay.speed + 'x';
  if (replay.timer) { pauseReplay(); playReplay(); }
});
$('rpExit').addEventListener('click', () => { if (cv.dataset.sel) endSelect(false); stopReplay(); $('replayBar').hidden = true; });

// ---------- data ----------
function msg(t) { const m = $('msg'); m.textContent = t || ''; m.style.display = t ? 'block' : 'none'; }
function status(txt, col) { $('statusTxt').textContent = txt.split(' · ')[0]; $('status').title = txt; $('status').setAttribute('aria-label', txt); $('dot').style.background = col; }

async function oanda(tf, count) {
  const base = S.proxy ? S.proxy.replace(/\/$/, '') : HOSTS[S.env];
  const url = `${base}/v3/instruments/XAU_USD/candles?price=M&granularity=${GRAN[tf]}&count=${count}`;
  const headers = { Authorization: 'Bearer ' + token, 'Accept-Datetime-Format': 'UNIX' };
  if (S.proxy) headers['X-Oanda-Env'] = S.env;
  const r = await fetch(url, { headers, cache: 'no-store' });
  if (!r.ok) {
    let why = ''; try { why = (await r.json()).errorMessage || ''; } catch (e) {}
    const e = new Error(r.status === 401 ? 'OANDA rejected the token. Check the token and account type (Demo/Live).' : `OANDA ${r.status} ${why}`);
    e.status = r.status; throw e;
  }
  const j = await r.json();
  return j.candles.map((c) => ({ t: Math.floor(parseFloat(c.time)), o: +c.mid.o, h: +c.mid.h, l: +c.mid.l, c: +c.mid.c, done: c.complete }));
}

// cTrader Open API (JSON over WebSocket, port 5036). Prices come in 1/100000 units; bars are bid prices.
const CT = {
  ws: null, ready: null, seq: 0, pend: new Map(), acc: 0, sym: 0, ticks: [], hb: null,
  host() { return store.get('snr.ctHost', '') || (S.env === 'live' ? 'wss://live.ctraderapi.com:5036' : 'wss://demo.ctraderapi.com:5036'); },
  send(pt, payload) {
    return new Promise((res, rej) => {
      const id = 'm' + (++this.seq);
      const t = setTimeout(() => { this.pend.delete(id); rej(new Error('cTrader timeout')); }, 20000);
      this.pend.set(id, { res, rej, t });
      this.ws.send(JSON.stringify({ clientMsgId: id, payloadType: pt, payload }));
    });
  },
  close() { try { this.ws && this.ws.close(); } catch (e) {} this.ws = null; this.ready = null; clearInterval(this.hb); },
  connect() {
    if (this.ready) return this.ready;
    this.ready = (async () => {
      if (!ct.cid || !ct.sec || !ct.tok) { const e = new Error('Enter your cTrader Client ID, Client Secret and Access token in Settings.'); e.status = 401; throw e; }
      const ws = this.ws = new WebSocket(this.host());
      await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('Cannot open the cTrader connection')); });
      ws.onclose = () => { this.ws = null; this.ready = null; clearInterval(this.hb); for (const p of this.pend.values()) p.rej(new Error('cTrader connection closed')); this.pend.clear(); };
      ws.onmessage = (ev) => {
        let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
        if (m.payloadType === 2131) { const p = m.payload || {}; if (p.bid) { this.ticks.push({ t: Date.now() / 1000, p: p.bid / 1e5 }); if (this.ticks.length > 20000) this.ticks.splice(0, 5000); } return; }
        const w = m.clientMsgId && this.pend.get(m.clientMsgId);
        if (!w) return;
        this.pend.delete(m.clientMsgId); clearTimeout(w.t);
        if (m.payloadType === 2142 || m.payloadType === 50) {
          const p = m.payload || {}; const e = new Error('cTrader: ' + (p.description || p.errorCode || 'error')); e.status = /TOKEN|AUTH|CREDENTIAL/i.test(p.errorCode || '') ? 401 : 400; w.rej(e);
        } else w.res(m.payload || {});
      };
      this.hb = setInterval(() => { try { ws.send(JSON.stringify({ payloadType: 51, payload: {} })); } catch (e) {} }, 10000);
      await this.send(2100, { clientId: ct.cid, clientSecret: ct.sec });
      const al = await this.send(2149, { accessToken: ct.tok });
      const accs = (al.ctidTraderAccount || []).filter((a) => !!a.isLive === (S.env === 'live'));
      if (!accs.length) { const e = new Error('No cTrader ' + (S.env === 'live' ? 'live' : 'demo') + ' account is linked to this token.'); e.status = 401; throw e; }
      this.acc = +accs[0].ctidTraderAccountId;
      await this.send(2102, { ctidTraderAccountId: this.acc, accessToken: ct.tok });
      const sl = await this.send(2114, { ctidTraderAccountId: this.acc });
      const syms = sl.symbol || [];
      const g = syms.find((x) => /^XAU\/?USD/i.test(x.symbolName || '')) || syms.find((x) => /XAU/i.test(x.symbolName || '') && /USD/i.test(x.symbolName || '')) || syms.find((x) => /^GOLD$/i.test(x.symbolName || ''));
      if (!g) throw new Error('This cTrader account has no XAUUSD symbol.');
      this.sym = +g.symbolId; this.symName = g.symbolName;
      await this.send(2127, { ctidTraderAccountId: this.acc, symbolId: [this.sym] });
    })().catch((e) => { this.close(); throw e; });
    return this.ready;
  },
};
const CT_PER = { M1: 1, M5: 5, M15: 7, H1: 9, H4: 10 };
const CT_SPAN = { M1: 302400000, M5: 302400000, M15: 21168000000, H1: 21168000000, H4: 31622400000 };
async function ctrader(tf, count) {
  await CT.connect();
  const sec = SnR.TF_SEC[tf], now = Date.now() / 1000;
  let out = [], to = Date.now(), loops = 0;
  while (out.length < count && loops++ < 12) {
    const from = Math.max(0, to - Math.min(CT_SPAN[tf], (count - out.length) * sec * 1000 * 1.6 + sec * 1000 * 2));
    const r = await CT.send(2137, { ctidTraderAccountId: CT.acc, symbolId: CT.sym, period: CT_PER[tf], fromTimestamp: Math.floor(from), toTimestamp: Math.floor(to), count: Math.min(5000, count - out.length) });
    const rows = (r.trendbar || []).map((b) => {
      const lo = +b.low, t = (+b.utcTimestampInMinutes) * 60;
      return { t, o: (lo + +(b.deltaOpen || 0)) / 1e5, h: (lo + +(b.deltaHigh || 0)) / 1e5, l: lo / 1e5, c: (lo + +(b.deltaClose || 0)) / 1e5, done: t + sec <= now };
    }).filter((b) => !out.length || b.t < out[0].t).sort((a, b) => a.t - b.t);
    out = rows.concat(out);
    if (count <= 10) break;
    to = from - 1;
    if (!rows.length && loops > 3) break;
  }
  out = out.slice(-count);
  // forming bar from live ticks (trendbar history holds closed bars)
  const k = Math.floor(now / sec) * sec, L = out[out.length - 1];
  const tk = CT.ticks.filter((x) => x.t >= k);
  if (tk.length && (!L || L.t < k)) {
    const ps = tk.map((x) => x.p);
    out.push({ t: k, o: L ? L.c : ps[0], h: Math.max(...ps, L ? L.c : ps[0]), l: Math.min(...ps, L ? L.c : ps[0]), c: ps[ps.length - 1], done: false });
  } else if (tk.length && L && L.t === k) {
    const ps = tk.map((x) => x.p); L.h = Math.max(L.h, ...ps); L.l = Math.min(L.l, ...ps); L.c = ps[ps.length - 1]; L.done = false;
  }
  return out;
}

// Capital.com (CFD broker): REST prices for GOLD, session tokens from POST /session
const CAP_HOSTS = { practice: 'https://demo-api-capital.backend-capital.com', live: 'https://api-capital.backend-capital.com' };
const CAP_RES = { M1: 'MINUTE', M5: 'MINUTE_5', M15: 'MINUTE_15', H1: 'HOUR', H4: 'HOUR_4' };
let capSess = null, capEpic = 'GOLD', capLogin = null;
async function capLoginNow() {
  if (!cap.key || !cap.id || !cap.pw) { const e = new Error('Enter your Capital.com email, API key and API key password in Settings.'); e.status = 401; throw e; }
  const r = await fetch(CAP_HOSTS[S.env] + '/api/v1/session', { method: 'POST', headers: { 'X-CAP-API-KEY': cap.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: cap.id, password: cap.pw, encryptedPassword: false }) });
  if (!r.ok) {
    let why = ''; try { why = (await r.json()).errorCode || ''; } catch (e) {}
    const e = new Error('Capital.com login failed (' + (why || r.status) + '). Check the email, API key, its password, and Demo/Live.'); e.status = r.status; throw e;
  }
  capSess = { cst: r.headers.get('CST'), sec: r.headers.get('X-SECURITY-TOKEN') };
  if (!capSess.cst) throw new Error('Capital.com did not return a session token.');
}
async function capGet(path) {
  for (let tries = 0; tries < 2; tries++) {
    if (!capSess) { capLogin = capLogin || capLoginNow().finally(() => { capLogin = null; }); await capLogin; }
    const r = await fetch(CAP_HOSTS[S.env] + path, { headers: { CST: capSess.cst, 'X-SECURITY-TOKEN': capSess.sec }, cache: 'no-store' });
    if (r.status === 401 || r.status === 403) { capSess = null; continue; }
    if (!r.ok) { let why = ''; try { why = (await r.json()).errorCode || ''; } catch (e) {} const e = new Error('Capital.com ' + r.status + ' ' + why); e.status = r.status; throw e; }
    return r.json();
  }
  const e = new Error('Capital.com session expired and login failed.'); e.status = 401; throw e;
}
const capTime = (s) => Math.floor(Date.parse(s + (s.endsWith('Z') ? '' : 'Z')) / 1000);
const capIso = (t) => new Date(t * 1000).toISOString().slice(0, 19);
async function capital(tf, count) {
  const sec = SnR.TF_SEC[tf], now = Date.now() / 1000; let out = [], to = null;
  while (out.length < count) {
    const n = Math.min(1000, count - out.length);
    let j;
    try { j = await capGet('/api/v1/prices/' + capEpic + '?resolution=' + CAP_RES[tf] + '&max=' + n + (to ? '&to=' + capIso(to) : '')); }
    catch (e) { if (e.status === 404 && capEpic === 'GOLD') { capEpic = 'GOLD'; } throw e; }
    const rows = (j.prices || []).map((p) => {
      const m = (x) => (x.bid != null && x.ask != null ? (x.bid + x.ask) / 2 : x.bid ?? x.ask);
      const t = capTime(p.snapshotTimeUTC || p.snapshotTime);
      return { t, o: m(p.openPrice), h: m(p.highPrice), l: m(p.lowPrice), c: m(p.closePrice), done: t + sec <= now };
    }).filter((b) => !out.length || b.t < out[0].t);
    if (!rows.length) break;
    out = rows.concat(out);
    if (rows.length < n) break;
    to = rows[0].t - 1;
  }
  return out;
}

// Binance PAXG/USDT (tokenised gold): public market data, no sign-up or token
const BN_HOSTS = ['https://data-api.binance.vision', 'https://api.binance.com'];
const BN_IV = { M1: '1m', M5: '5m', M15: '15m', H1: '1h', H4: '4h', D: '1d' };
let bnHost = 0;
async function bnFetch(q) {
  let err;
  for (let k = 0; k < BN_HOSTS.length; k++) {
    const h = BN_HOSTS[(bnHost + k) % BN_HOSTS.length];
    try {
      const r = await fetch(h + '/api/v3/klines?' + q, { cache: 'no-store' });
      if (!r.ok) throw new Error('Binance ' + r.status);
      bnHost = (bnHost + k) % BN_HOSTS.length; return await r.json();
    } catch (e) { err = e; }
  }
  throw err;
}
async function binance(tf, count) {
  const now = Date.now(); let out = [], end = null;
  while (out.length < count) {
    const lim = Math.min(1000, count - out.length);
    const rows = await bnFetch('symbol=PAXGUSDT&interval=' + BN_IV[tf] + '&limit=' + lim + (end ? '&endTime=' + end : ''));
    if (!rows.length) break;
    out = rows.map((k) => ({ t: Math.floor(k[0] / 1000), o: +k[1], h: +k[2], l: +k[3], c: +k[4], done: k[6] < now })).concat(out);
    if (rows.length < lim) break;
    end = rows[0][0] - 1;
  }
  return out;
}
// Binance live trades (WebSocket): every trade updates the forming candle at once; REST poll still closes candles
const BN_WS = ['wss://data-stream.binance.vision/ws/paxgusdt@aggTrade', 'wss://stream.binance.com:9443/ws/paxgusdt@aggTrade'];
let bnWs = null, bnWsHost = 0, bnWsRetry = null, bnWsLive = false, tickPend = false, bnWsGen = 0;
function bnStreamStop() { bnWsGen++; clearTimeout(bnWsRetry); bnWsLive = false; if (bnWs) { try { bnWs.close(); } catch (e) {} bnWs = null; } }
function bnStream() {
  bnStreamStop();
  if (demo || S.src !== 'binance' || !window.WebSocket) return;
  const gen = bnWsGen;
  let ws;
  try { ws = new WebSocket(BN_WS[bnWsHost % BN_WS.length]); } catch (e) { return; }
  bnWs = ws;
  ws.onopen = () => { if (gen === bnWsGen) bnWsLive = true; };
  ws.onmessage = (ev) => {
    if (gen !== bnWsGen) return;
    let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
    const p = +m.p; if (!(p > 0)) return;
    applyTick(p, Math.floor(m.T / 1000));
  };
  ws.onclose = () => {
    if (gen !== bnWsGen) return;
    bnWsLive = false; bnWsHost++;
    bnWsRetry = setTimeout(() => { if (gen === bnWsGen) bnStream(); }, 3000);
  };
  ws.onerror = () => { try { ws.close(); } catch (e) {} };
}
function applyTick(p, t) {
  const L = allBars[allBars.length - 1]; if (!L) return;
  const k = Math.floor(t / SnR.TF_SEC[S.tf]) * SnR.TF_SEC[S.tf];
  if (k !== L.t) return; // a new candle: the REST poll opens it and runs the indicator
  L.c = p; if (p > L.h) L.h = p; if (p < L.l) L.l = p;
  const M = m1[m1.length - 1];
  if (M && Math.floor(t / 60) * 60 === M.t) { M.c = p; if (p > M.h) M.h = p; if (p < M.l) M.l = p; }
  if (replay || tickPend || document.hidden) return;
  tickPend = true;
  requestAnimationFrame(() => { tickPend = false; if (!replay && !busy) updateLive(); });
}
// Sifting.io XAUUSD (spot gold): REST OHLCV bars + live ticks over WebSocket.
// The free plan allows 10,000 REST calls a month, so bars are kept on this device (IndexedDB) and only missing bars
// are asked for. Live candles are built from WebSocket ticks, which do not count towards the REST limit.
let sft = Object.assign({ key: '', proxy: '' }, store.get('snr.sft', {}));
let liveSpr = null, liveSprAt = 0;                         // live bid/ask spread (Sifting ticks) for the demo account
const SF_API = 'https://api.sifting.io/v1/hist/commodities/XAUUSD/bars';
const SF_WS = 'wss://stream.sifting.io/ws/v1';
const SF_IV = { M1: '1m', M5: '5m', M15: '15m', H1: '1h', D: '1d' };
const SF_CAP = { M1: 3000, M5: 20000, M15: 8000, H1: 9000, D: 600 };
const SFC = { M1: [], M5: [], M15: [], H1: [], D: [] };   // bars per base timeframe (t in seconds)
const sfFrom = {}, sfLast = {};                            // oldest start asked for, last REST refresh (s)
let sfAuthQ = store.get('snr.sftQ', false);                // true: send the key as ?api_key= (if the header is blocked)
// ---- device cache (IndexedDB) ----
const sfDb = (() => {
  let p = null;
  const open = () => p || (p = new Promise((res) => { try { const r = indexedDB.open('snr-sifting', 1); r.onupgradeneeded = () => r.result.createObjectStore('bars'); r.onsuccess = () => res(r.result); r.onerror = () => res(null); } catch (e) { res(null); } }));
  return {
    async get(k) { const db = await open(); if (!db) return null; return new Promise((res) => { try { const q = db.transaction('bars').objectStore('bars').get(k); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); } catch (e) { res(null); } }); },
    async put(k, v) { const db = await open(); if (!db) return; try { db.transaction('bars', 'readwrite').objectStore('bars').put(v, k); } catch (e) {} },
  };
})();
let sfLoaded = null;
function sfLoad() {
  return sfLoaded || (sfLoaded = (async () => {
    for (const b in SFC) { const v = await sfDb.get(b); if (v && Array.isArray(v.bars)) { SFC[b] = v.bars; sfFrom[b] = v.from; } }
  })());
}
const sfSaveT = {};
function sfSave(b) { clearTimeout(sfSaveT[b]); sfSaveT[b] = setTimeout(() => sfDb.put(b, { bars: SFC[b], from: sfFrom[b] }), 3000); }
// ---- REST calls used this month (free plan: 10,000) ----
function sfCalls(add) {
  const m = new Date().toISOString().slice(0, 7);
  let c = store.get('snr.sftCalls', { m, n: 0 });
  if (c.m !== m) c = { m, n: 0 };
  if (add) { c.n += add; store.set('snr.sftCalls', c); }
  return c.n;
}
async function sfFetch(q, key, proxy) {
  key = key || sft.key;
  if (!key) { const e = new Error('Enter your Sifting.io API key in Settings.'); e.status = 401; throw e; }
  const px = (proxy != null ? proxy : sft.proxy || '').replace(/\/+$/, '');
  const go = async (byQuery) => {
    const url = (px ? px + SF_API.replace('https://api.sifting.io', '') : SF_API) + '?' + q + (byQuery ? '&api_key=' + encodeURIComponent(key) : '');
    sfCalls(1);
    return fetch(url, { cache: 'no-store', headers: byQuery ? { Accept: 'application/json' } : { Accept: 'application/json', 'X-API-Key': key } });
  };
  let r;
  try { r = await go(sfAuthQ); } catch (e) {
    // a network error here is usually the browser refusing the key header (CORS): try the key in the address once
    if (sfAuthQ || px) { if (!px) e.message += ' (Sifting.io only lets its own website read candles from a browser: add the proxy address in Settings)'; throw e; }
    try { r = await go(true); } catch (e2) { e2.message = 'blocked by the browser (CORS). Sifting.io only lets its own website read candles from a browser: add the proxy address in Settings'; throw e2; } sfAuthQ = true; store.set('snr.sftQ', true);
  }
  if (!r.ok) {
    let d = ''; try { const j = await r.json(); d = j.error && (j.error.message || j.error.code || j.error) || j.message || ''; } catch (e) {}
    const e = new Error('Sifting.io ' + r.status + (d ? ': ' + d : '') + (r.status === 401 || r.status === 403 ? ' (check the API key in Settings)' : r.status === 429 ? ' (too many requests, wait a minute)' : ''));
    e.status = r.status === 401 || r.status === 403 ? 401 : r.status; throw e;
  }
  return r.json();
}
const sfIso = (s) => new Date(s * 1000).toISOString().replace(/\.\d+Z$/, 'Z');
function sfRows(j) {
  const a = Array.isArray(j) ? j : j.data || j.bars || j.results || [];
  return a.map((b) => { const t = +(b.t != null ? b.t : b.time); return { t: Math.floor(t > 1e11 ? t / 1000 : t), o: +b.o, h: +b.h, l: +b.l, c: +b.c }; }).filter((b) => b.t > 0 && b.c > 0);
}
// all bars of one interval from `from` (s) to `to` (s, or now), following pages
async function sfRange(base, from, to) {
  let q = 'start=' + sfIso(from) + (to ? '&end=' + sfIso(to) : '') + '&interval=' + SF_IV[base] + '&order=asc&limit=5000', out = [];
  for (let k = 0; k < 25; k++) {
    const j = await sfFetch(q);
    out = out.concat(sfRows(j));
    const cur = j && j.meta && (j.meta.next_cursor || j.meta.nextCursor);
    if (!cur) break;
    q = 'start=' + sfIso(from) + (to ? '&end=' + sfIso(to) : '') + '&interval=' + SF_IV[base] + '&order=asc&limit=5000&cursor=' + encodeURIComponent(cur);
  }
  return out;
}
function sfMerge(base, rows) {
  if (!rows.length) return;
  const m = new Map();
  for (const b of SFC[base]) m.set(b.t, b);
  for (const b of rows) m.set(b.t, b);
  SFC[base] = [...m.values()].sort((a, b) => a.t - b.t).slice(-SF_CAP[base]);
  sfSave(base);
}
async function sfEnsure(base, need) {
  await sfLoad();
  const sec = SnR.TF_SEC[base], now = Date.now() / 1000;
  need = Math.min(need, SF_CAP[base]);
  let c = SFC[base];
  // older history (once: remember how far back we asked, so missing old data is not asked for again)
  const want = now - need * sec * 1.45 - 3 * 86400;
  if (c.length < need && !(sfFrom[base] <= want + sec)) {
    const rows = await sfRange(base, want, c.length ? c[0].t - 1 : null);
    sfFrom[base] = Math.min(sfFrom[base] || Infinity, want); sfMerge(base, rows); sfLast[base] = now; c = SFC[base];
  }
  // newest bars: not needed while live ticks come in; otherwise refresh now and then (less often near the monthly limit)
  const L = c[c.length - 1], every = sfCalls(0) > 8000 ? 900 : 300;
  if (!L || (!sfLive && now - (sfLast[base] || 0) > Math.max(sec, every) && now - L.t > sec)) {
    const rows = await sfRange(base, L ? L.t : want, null);
    sfLast[base] = now; sfMerge(base, rows);
  }
  return SFC[base];
}
async function sifting(tf, count) {
  const now = Date.now() / 1000, sec = SnR.TF_SEC[tf];
  let out;
  if (tf === 'H4') {
    // no 4-hour bars at Sifting: build them from 1-hour bars
    const h = await sfEnsure('H1', count * 4 + 4); out = [];
    for (const b of h) {
      const k = Math.floor(b.t / sec) * sec, L = out[out.length - 1];
      if (L && L.t === k) { L.h = Math.max(L.h, b.h); L.l = Math.min(L.l, b.l); L.c = b.c; } else out.push({ t: k, o: b.o, h: b.h, l: b.l, c: b.c });
    }
  } else out = (await sfEnsure(tf, count)).map((b) => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c }));
  for (const b of out) b.done = b.t + sec <= now;
  return out.slice(-count);
}
// ---- live ticks (WebSocket) ----
let sfWs = null, sfWsGen = 0, sfRetry = null, sfLive = false, sfPing = null, sfInfo = {};
function sfStop() { sfWsGen++; clearTimeout(sfRetry); clearInterval(sfPing); sfLive = false; if (sfWs) { try { sfWs.close(); } catch (e) {} sfWs = null; } }
function sfTick(p, t) {
  for (const base in SFC) {
    const c = SFC[base]; if (!c.length) continue;
    const sec = SnR.TF_SEC[base], k = Math.floor(t / sec) * sec, L = c[c.length - 1];
    if (k === L.t) { L.c = p; if (p > L.h) L.h = p; if (p < L.l) L.l = p; }
    else if (k > L.t) { c.push({ t: k, o: p, h: p, l: p, c: p }); if (c.length > SF_CAP[base]) c.shift(); sfSave(base); }
  }
}
// opens the stream; with `test` it reports what happened instead of feeding the chart
function sfOpen(key, onTick, onInfo) {
  const ws = new WebSocket(SF_WS);
  let subbed = false;
  const sub = () => { if (subbed) return; subbed = true; try { ws.send(JSON.stringify({ op: 'subscribe', product: 'com', symbols: ['XAUUSD'] })); } catch (e) {} };
  ws.onopen = () => { ws.send(JSON.stringify({ op: 'auth', key })); setTimeout(sub, 1500); };
  ws.onmessage = (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
    if (m.f === 'tick') { const p = +m.p > 0 ? +m.p : +m.b > 0 && +m.a > 0 ? (+m.b + +m.a) / 2 : 0; if (p > 0) onTick(p, (+m.t || Date.now()) / 1000, m); return; }
    if (m.f === 'pong') return;
    if (m.f === 'error' || m.error || m.code) { onInfo({ err: m.code || m.error || m.message || 'error', raw: m }); return; }
    onInfo({ raw: m, tier: m.tier, maxSubs: m.max_subs });
    if (!subbed && (m.op === 'auth' || m.f === 'ack' || m.tier)) sub();
  };
  ws.addEventListener('close', (ev) => { if (ev.reason) onInfo({ err: ev.reason, code: ev.code, closed: true }); });
  return ws;
}
function sfStream() {
  sfStop();
  if (demo || S.src !== 'sifting' || !sft.key || !window.WebSocket) return;
  const gen = sfWsGen;
  let ws;
  try { ws = sfOpen(sft.key, (p, t, m) => { if (gen !== sfWsGen) return; sfLive = true; if (m && +m.a > 0 && +m.b > 0) { liveSpr = +m.a - +m.b; liveSprAt = Date.now(); } sfTick(p, t); applyTick(p, t); }, (i) => { if (gen === sfWsGen) Object.assign(sfInfo, i); }); } catch (e) { return; }
  sfWs = ws;
  sfPing = setInterval(() => { try { ws.send(JSON.stringify({ op: 'ping' })); } catch (e) {} }, 60000);
  ws.onclose = () => {
    if (gen !== sfWsGen) return;
    clearInterval(sfPing); sfLive = false;
    for (const b in sfLast) sfLast[b] = 0;   // ticks may have been missed: refresh from REST
    sfRetry = setTimeout(() => { if (gen === sfWsGen) sfStream(); }, 5000);
  };
  ws.onerror = () => { try { ws.close(); } catch (e) {} };
}
// Settings > Test connection: REST bars + live tick, in plain words
async function sfTest(key, out, proxy) {
  const say = (s) => { out.innerHTML += s + '<br>'; };
  out.innerHTML = '';
  if (!key) { say('✗ Paste your API key first.'); return; }
  say('Checking candles (REST)…');
  try {
    const q = 'start=' + sfIso(Date.now() / 1000 - 3 * 86400) + '&interval=5m&order=asc&limit=5000';
    const j = await sfFetch(q, key, proxy);
    const rows = sfRows(j);
    if (!rows.length) say('⚠ Connected, but no XAUUSD candles came back.');
    else { const L = rows.reduce((a, b) => (b.t > a.t ? b : a)); say('✓ Candles OK: ' + rows.length + ' XAUUSD M5 candles, last close ' + fmt(L.c) + ' at ' + tMy(L.t) + (sfAuthQ ? ' (key sent in the address)' : '')); }
  } catch (e) { say('✗ Candles failed: ' + esc(e.message || String(e))); }
  say('Checking live price (WebSocket)…');
  await new Promise((res) => {
    let done = false, ws;
    const fin = (s) => { if (done) return; done = true; say(s); try { ws.close(); } catch (e) {} res(); };
    try {
      ws = sfOpen(key, (p, t, m) => fin('✓ Live price OK: ' + fmt(p) + (m.b && m.a ? ' (bid ' + fmt(+m.b) + ' / ask ' + fmt(+m.a) + ')' : '')), (i) => { if (i.err) fin('✗ Live price: ' + esc(String(i.err)) + (/auth/i.test(String(i.err)) ? '. Sifting did not accept this key for live prices: check the key, and that Commodities is turned on for it in your Sifting dashboard.' : '')); else if (i.tier) say('Plan: ' + esc(String(i.tier)) + (i.maxSubs ? ', ' + i.maxSubs + ' symbols' : '')); });
      ws.onclose = () => fin('✗ Live connection closed before a price came (market closed at the weekend?).');
    } catch (e) { fin('✗ Live price: ' + esc(e.message || String(e))); }
    setTimeout(() => fin('⚠ No live price within 15 s. At the weekend the gold market is closed, so this is normal then.'), 15000);
  });
  say('REST calls used this month: ' + sfCalls(0) + ' of 10,000 (free plan).');
}
const srcName = () => (demo ? 'sample data' : S.src === 'sifting' ? 'Sifting XAUUSD' : S.src === 'binance' ? 'Binance PAXG' : S.src === 'capital' ? 'Capital.com ' + (S.env === 'live' ? 'live' : 'demo') : S.src === 'ctrader' ? 'cTrader ' + (S.env === 'live' ? 'live' : 'demo') : 'OANDA ' + (S.env === 'live' ? 'live' : 'demo'));
const connected = () => demo || S.src === 'binance' || (S.src === 'sifting' ? !!sft.key : S.src === 'capital' ? !!(cap.key && cap.id && cap.pw) : S.src === 'ctrader' ? !!(ct.cid && ct.sec && ct.tok) : !!token);

// demo: random walk built once per session, then ticks
let demoBase = null;
function demoBars(tf, count) {
  if (!demoBase) {
    demoBase = []; let p = 4310, t = Math.floor(Date.now() / 60000) * 60 - 26000 * 60, sd = 7;
    const rnd = () => { sd = (sd * 16807) % 2147483647; return sd / 2147483647; };
    for (let i = 0; i < 26000; i++) { const o = p, c = o + (rnd() - 0.5) * 1.4 + Math.sin(i / 160) * 0.12; demoBase.push({ t: t + i * 60, o, h: Math.max(o, c) + rnd() * 0.6, l: Math.min(o, c) - rnd() * 0.6, c }); p = c; }
  }
  const sec = SnR.TF_SEC[tf], out = [];
  for (const b of demoBase) {
    const k = Math.floor(b.t / sec) * sec, L = out[out.length - 1];
    if (L && L.t === k) { L.h = Math.max(L.h, b.h); L.l = Math.min(L.l, b.l); L.c = b.c; } else out.push({ t: k, o: b.o, h: b.h, l: b.l, c: b.c, done: true });
  }
  out[out.length - 1].done = false;
  return out.slice(-count);
}
function demoTick() {
  const L = demoBase[demoBase.length - 1], now = Math.floor(Date.now() / 1000);
  const c = L.c + (Math.random() - 0.5) * 0.8;
  if (now - L.t >= 60) demoBase.push({ t: L.t + 60, o: L.c, h: Math.max(L.c, c), l: Math.min(L.c, c), c });
  else { L.c = c; L.h = Math.max(L.h, c); L.l = Math.min(L.l, c); }
}
const get = (tf, n) => (demo ? Promise.resolve(demoBars(tf, n)) : S.src === 'sifting' ? sifting(tf, n) : S.src === 'binance' ? binance(tf, n) : S.src === 'capital' ? capital(tf, n) : S.src === 'ctrader' ? ctrader(tf, n) : oanda(tf, n));

function htfNeeded() {
  const z = SnR.zoneTfs(S.tf, { mode: S.mode, useB: true });
  return [...new Set([z.a, z.b].filter((x) => x !== S.tf))];
}
function merge(old, nu) {
  if (!old.length) return nu;
  const first = nu[0].t; let i = old.length;
  while (i > 0 && old[i - 1].t >= first) i--;
  return old.slice(0, i).concat(nu).slice(-5000);
}

async function loadAll() {
  applyTheme();
  if (!connected()) { status('Not connected', '#9e9e9e'); openSettings(); return; }
  clearTimers(); busy = true; firstRun = true; seenSig = new Set();
  status('Loading…', '#f5b041'); msg('');
  try {
    const n = S.tf === 'M1' ? 3000 : S.tf === 'H4' ? 1500 : 3000;
    allBars = await get(S.tf, n); bars = allBars; stopReplay(true);
    const span = bars[bars.length - 1].t - bars[0].t;
    htf = {};
    for (const tf of htfNeeded()) {
      const cnt = Math.min(5000, Math.ceil(span / SnR.TF_SEC[tf]) + 60);
      htf[tf] = (await get(tf, cnt)).filter((b) => b.done);
    }
    compute(true);
    await loadM1();
    chart.timeScale().scrollToRealTime();
    status('Live · ' + srcName(), demo ? '#f5b041' : '#4cc9b0');
    errCount = 0;
    pollTimer = setInterval(poll, demo ? 1500 : S.src === 'binance' ? 2000 : S.src === 'sifting' ? 1500 : S.src === 'capital' ? 3000 : S.src === 'ctrader' ? 1500 : 4000);
    htfTimer = setInterval(pollHtf, 60000);
    bnStream(); sfStream();
  } catch (e) {
    status('Error', '#ef5350');
    msg(S.src === 'sifting' && !demo ? (e.status ? e.message : 'Cannot reach Sifting.io (' + e.message + '). Use Settings > Test connection to see why.') : S.src === 'ctrader' && !demo ? (e.status ? e.message : 'Cannot reach cTrader (' + e.message + ').') : S.src === 'capital' && !demo ? (e.status ? e.message : 'Cannot reach Capital.com (' + e.message + ').') : S.src === 'binance' && !demo ? 'Cannot reach Binance (' + e.message + '). Check the internet connection, or switch Price source in Settings.' : e.status ? e.message : 'Cannot connect to OANDA (' + e.message + '). If this keeps happening, the browser may be blocking direct connections; set a Proxy in Settings.');
  } finally { busy = false; }
}
function clearTimers() { clearInterval(pollTimer); clearInterval(htfTimer); bnStreamStop(); sfStop(); }

async function poll() {
  if (busy || document.hidden) return;
  busy = true;
  try {
    if (demo) demoTick();
    const nu = await get(S.tf, 4);
    allBars = merge(allBars, nu);
    errCount = 0;
    if (replay) return;
    bars = allBars;
    await loadM1();
    const closedNow = lastClosed();
    if (closedNow !== lastClosedT) { await pollHtf(true); compute(false); }
    else updateLive();
    if (!demo) status((bnWsLive || sfLive ? 'Real-time · ' : 'Live · ') + srcName(), '#4cc9b0');
  } catch (e) {
    if (++errCount >= 3) { status('Disconnected, retrying…', '#ef5350'); }
  } finally { busy = false; }
}
async function pollHtf(inside) {
  if (!inside && (busy || document.hidden)) return;
  try {
    for (const tf of htfNeeded()) htf[tf] = merge(htf[tf] || [], (await get(tf, 4)).filter((b) => b.done));
  } catch (e) {}
}
function lastClosed() { for (let i = bars.length - 1; i >= 0; i--) if (bars[i].done !== false) return bars[i].t; return 0; }

// ---------- price speed (from M1 candles) ----------
let m1 = [];
async function loadM1() {
  try { m1 = S.tf === 'M1' ? bars.slice(-75) : await get('M1', 75); renderSpeed(); } catch (e) {}
}
function renderSpeed() {
  if (m1.length < 20) return;
  const pip = 0.1, n = m1.length, last = m1[n - 1].c;
  const ch = (k) => (n > k ? last - m1[n - 1 - k].c : NaN);
  // normal = average 5-minute move (per minute) over the last hour, excluding the last 5 minutes
  let sum = 0, cnt = 0;
  for (let i = Math.max(5, n - 65); i < n - 5; i++) { sum += Math.abs(m1[i].c - m1[i - 5].c) / 5; cnt++; }
  const normal = cnt ? sum / cnt : 0;
  const d5 = ch(5), per5 = Math.abs(d5) / 5;
  const ratio = normal > 0 ? per5 / normal : 0;
  const lvl = ratio < 0.6 ? ['Slow', '#555555'] : ratio < 1.3 ? ['Normal', '#1f8f84'] : ratio < 2.2 ? ['Fast', '#b9770e'] : ['Very fast', '#c0392b'];
  const arrow = d5 > 0 ? '▲' : d5 < 0 ? '▼' : '';
  $('spdTag').textContent = lvl[0].toUpperCase() + ' ' + arrow + ' ' + ratio.toFixed(1) + '×';
  $('spdTag').style.background = lvl[1];
  // momentum score -100..+100: signed 5-min and 15-min speed vs normal, 5-min weighted more
  const per15 = ch(15) / 15;
  const sc = normal > 0 ? (0.65 * (d5 / 5) + 0.35 * (isNaN(per15) ? 0 : per15)) / normal : 0;
  const score = Math.max(-100, Math.min(100, sc / 2.5 * 100));
  $('needle').style.transform = 'rotate(' + (score * 0.9) + 'deg)';
  const mom = score <= -60 ? ['Strong sell momentum', '#ff8a87'] : score <= -20 ? ['Sell momentum', '#ff8a87'] : score < 20 ? ['Flat / no momentum', '#9e9e9e'] : score < 60 ? ['Buy momentum', '#4cc9b0'] : ['Strong buy momentum', '#4cc9b0'];
  $('momTxt').textContent = mom[0]; $('momTxt').style.color = mom[1];
  $('momSub').textContent = 'Score ' + (score > 0 ? '+' : '') + Math.round(score) + ' · speed ' + ratio.toFixed(1) + '× normal';
  $('spdMini').textContent = 'Speed: ' + lvl[0] + ' ' + arrow;
  $('spdMini').style.color = lvl[1] === '#555555' ? '#9e9e9e' : lvl[1];
  const row = (lab, k) => {
    const d = ch(k); if (isNaN(d)) return '';
    const pp = d / pip;
    return `<tr><td>${lab}</td><td class="${d >= 0 ? 'pos' : 'neg'}">${d >= 0 ? '+' : ''}${pp.toFixed(1)} pip</td><td>${(Math.abs(pp) / k).toFixed(1)} pip/min</td></tr>`;
  };
  $('spdTbl').innerHTML = '<tr><th>Last</th><th>Move</th><th>Speed</th></tr>' + row('1 min', 1) + row('5 min', 5) + row('15 min', 15) + row('60 min', 60) +
    `<tr><td>Normal</td><td style="color:var(--mute)">avg 5 min</td><td>${(normal / pip).toFixed(1)} pip/min</td></tr>`;
}

// ---------- compute + render ----------
const engSettings = () => ({ mode: S.mode, showRisk: +S.showRisk, acctBal: +S.acctBal, riskPct: +S.riskPct, maxOpen: +S.maxOpen, exitMode: S.exitMode, spreadUsd: +S.spreadUsd, nShow: +S.nShow, tlNum: +S.tlNum, tlExt: +S.tlExt, tlLook: +S.tlLook || 300, rec: true });
// small SnR signal arrows (hidden together with SnR Gold)
function snrMarks() {
  if (!res) return;
  const lastSig = res.signals[res.signals.length - 1];
  cs.setMarkers(!S.snrOn ? [] : res.signals.slice(-150).map((s) => (s === lastSig ? {
    time: s.t + OFF, position: s.side === 1 ? 'belowBar' : 'aboveBar', shape: s.side === 1 ? 'arrowUp' : 'arrowDown', size: 1.4,
    color: s.side === 1 ? TV.teal : TV.red, text: (s.side === 1 ? 'BUY' : 'SELL') + (s.lim ? ' LIMIT' : '') + ' | ' + s.risk + ' risk',
  } : { time: s.t + OFF, position: s.side === 1 ? 'belowBar' : 'aboveBar', shape: s.side === 1 ? 'arrowUp' : 'arrowDown', size: 0.6, color: s.side === 1 ? TV.teal : TV.red })));
}
function compute(initial) {
  const closed = bars.filter((b) => b.done !== false);
  lastClosedT = closed.length ? closed[closed.length - 1].t : 0;
  res = SnR.run(closed, S.tf, htf, engSettings());
  if (window.ZF) window.ZF.compute();
  if (window.ZJ) window.ZJ.compute();
  cs.setData(seriesData(bars));
  emaS.applyOptions({ visible: S.snrOn || S.auxOn });
  emaS.setData(closed.map((b, i) => (isNaN(res.ema[i]) ? null : { time: b.t + OFF, value: res.ema[i] })).filter(Boolean));
  snrMarks();
  for (const pl of priceLines) cs.removePriceLine(pl);
  priceLines = [];
  // alerts: only signals on the newest closed bar, after the first load
  for (const s of res.signals) {
    const key = s.t + ':' + s.side;
    if (!seenSig.has(key)) { seenSig.add(key); if (S.snrOn && !initial && !firstRun && !replay && s.t === lastClosedT) alertSignal(s); }
  }
  firstRun = false;
  renderPanel();
  updateLive();
  requestAnimationFrame(draw);
  if (window.AI) window.AI.onCompute(initial);
  if (window.Demo) window.Demo.onCompute(initial);
}
function updateLive() {
  const b = bars[bars.length - 1]; if (!b) return;
  const sd = seriesData(bars.slice(-2)); if (S.chartType !== 'ha') cs.update(sd[sd.length - 1]); else cs.setData(seriesData(bars));
  $('price').textContent = fmt(b.c);
  const ago = bars.find((x) => x.t >= b.t - 86400) || bars[0];
  const d = b.c - ago.c, pc = d / ago.c * 100;
  $('chg').textContent = (d >= 0 ? '+' : '') + d.toFixed(2) + ' (' + (d >= 0 ? '+' : '') + pc.toFixed(2) + '%)';
  $('chg').className = d >= 0 ? 'pos' : 'neg';
  $('lgPrice').textContent = fmt(b.c) + '  ' + (d >= 0 ? '+' : '') + d.toFixed(2) + ' (' + (d >= 0 ? '+' : '') + pc.toFixed(2) + '%)';
  $('lgPrice').style.color = d >= 0 ? TV.teal : TV.red;
  draw();
  if (window.ZF && !replay) window.ZF.tick();
  if (window.ZJ && !replay) window.ZJ.tick();
  if (window.Demo && !replay) window.Demo.onPrice();
}

const fmt = (p) => p.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function tMy(t) {
  const d = new Date((t + OFF) * 1000);
  const hh = d.getUTCHours(), mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${d.getUTCDate()}/${d.getUTCMonth() + 1} ${String(hh).padStart(2, '0')}:${mm}`;
}
const pct = (w, n) => (n ? Math.round(w * 100 / n) + '%' : '-');
const rr = (r, n) => (n ? `<span class="${r >= 0 ? 'pos' : 'neg'}">${r >= 0 ? '+' : ''}${r.toFixed(1)}</span>` : '-');

// the side panel for Zone Fresh: same cards as for SnR Gold, filled with this setup (results in pips after spread)
function freshStats(V) {
  const sp = window.Demo ? Demo.state.set.spread || 3 : 3, days = [], weeks = [], bk = (L, k) => L.find((x) => x.key === k) || (L.push({ key: k, s: 0, n: 0, w: 0, r: 0 }), L[L.length - 1]);
  for (let i = 0; i < V.B.length; i += 6) { bk(days, SnR.dayKey(V.B[i].t)); bk(weeks, SnR.weekKey(V.B[i].t)); }
  const tot = { s: V.signals.length, n: 0, w: 0, r: 0, gw: 0, gl: 0 }, grp = {};
  const add = (o, r) => { o.n++; o.r += r; if (r > 0) o.w++; };
  for (const q of V.signals) {
    bk(days, SnR.dayKey(q.t)).s++; bk(weeks, SnR.weekKey(q.t)).s++; if (!q.result) continue;
    const r = q.result.r - sp; add(tot, r); if (r > 0) tot.gw += r; else tot.gl -= r;
    add(bk(days, SnR.dayKey(q.result.t - 1)), r); add(bk(weeks, SnR.weekKey(q.result.t - 1)), r);
    for (const k of [q.raw.sess, q.side > 0 ? 'BUY' : 'SELL']) add(grp[k] = grp[k] || { n: 0, w: 0, r: 0 }, r);
  }
  return { sp, tot, grp, days: days.sort((a, b) => a.key - b.key).slice(-7), weeks: weeks.sort((a, b) => a.key - b.key).slice(-3) };
}
function renderFresh() {
  const V = ZF.view, O = ZF.opt, I = res.info, px = bars.length ? bars[bars.length - 1].c : 0, max = 4;
  const row = (l, v, c) => `<div class="row"><span>${l}</span><span${c ? ' ' + c : ''}>${v}</span></div>`, mute = 'style="color:var(--mute)"', sd = (x) => (x > 0 ? 'BUY' : 'SELL');
  const st = V ? freshStats(V) : null, open = V ? V.trades : [], inZ = V && (open.some((q) => px >= q.raw.lo && px <= q.raw.hi) || ZF.state.R.zones.some((z) => z.cnt === 0 && !z.brk && px >= z.lo && px <= z.hi));
  $('infoCard').innerHTML = `<div class="sigHead"><h3 style="margin:0">Chart info</h3><span class="tag" style="background:#3a2f17;color:#f0d79a">${esc(S.mode)}</span></div>` + row('Zones', 'H1 + M5') + row('Exit', '+' + O.tp + ' pips') + row('Trend', I.upNow ? 'Up · above EMA50' : 'Down · below EMA50', `class="${I.upNow ? 'pos' : 'neg'}"`)
    + row('Zone', inZ ? 'IN ZONE' : 'Not in a zone', `style="color:${inZ ? '#FFEB3B' : 'var(--mute)'}"`) + row('Session', I.inSess ? 'In session' : 'Out of session (higher risk)') + row('Open trades', open.length + ' / ' + max);
  const sc = $('sigCard'), L = V && V.signals[V.signals.length - 1];
  if (L) {
    sc.className = 'card sig ' + (L.side > 0 ? 'buy' : 'sell');
    sc.innerHTML = `<div class="sigHead"><b>${sd(L.side)} LIMIT · M5</b><span class="tag">${L.result ? (L.result.r > 0 ? '+' : '') + L.result.r + ' PIPS' : 'RUNNING'}</span></div><div class="small">First touch of a fresh ${L.side > 0 ? 'support' : 'resistance'} zone · ${tMy(L.t)}</div>
      <div class="lv mono"><span>Entry ${fmt(L.en)}</span><span class="pos">TP ${fmt(L.tp1)}</span></div><div class="small">Cut loss: only when an H1 candle closes broken past ${fmt(L.sl)} (${Math.round(L.slPips)} pips away)</div>`;
  } else { sc.className = 'card'; sc.innerHTML = '<p class="small" style="margin:0">No signal in this data yet.</p>'; }
  $('openH').textContent = `Open trades (${open.length} / ${max})`;
  $('openList').innerHTML = open.slice().reverse().map((q) => { const f = Math.round((px - q.en) * q.side * 10); return row(sd(q.side) + ' ' + fmt(q.en) + ' · ' + tMy(q.t), (f >= 0 ? '+' : '') + f + ' pips', `data-zfp="${q.t}" class="${f >= 0 ? 'pos' : 'neg'}"`); }).join('') || '<p class="hint">None.</p>';
  if (!V) { $('stats').innerHTML = ''; $('statsNote').textContent = 'Loading M5 candles…'; $('hist').innerHTML = ''; return; }
  const P = (o) => (o.n ? `<span class="${o.r >= 0 ? 'pos' : 'neg'}">${o.r >= 0 ? '+' : ''}${Math.round(o.r)}</span>` : '-'), D = st.days, W = st.weeks, rows = [], line = (n, o) => rows.push([n, o.s == null ? '' : o.s, o.n, pct(o.w, o.n), P(o)]);
  for (let i = D.length - 1; i >= 0; i--) line((i === D.length - 1 ? 'Today ' : '') + (D[i].key % 100) + '/' + (Math.floor(D[i].key / 100) % 100), D[i]);
  for (let i = W.length - 1; i >= 0; i--) line(i === W.length - 1 ? 'This week' : 'Week -' + (W.length - 1 - i), W[i]);
  for (const k of ['Asia', 'London', 'New York', 'Late', 'BUY', 'SELL']) line(k, st.grp[k] || { n: 0, w: 0, r: 0 });
  line('All', st.tot);
  $('stats').innerHTML = '<tr><th></th><th>Signal</th><th>Trade</th><th>Win</th><th>Net pips</th></tr>' + rows.map((r) => '<tr>' + r.map((c) => `<td>${c}</td>`).join('') + '</tr>').join('');
  $('statsNote').textContent = `Zone Fresh on loaded M5 data (${tMy(V.B[0].t)} to now), after ${st.sp} pips spread. PF ${st.tot.gl > 0 ? (st.tot.gw / st.tot.gl).toFixed(2) : '-'}. Too few trades to trust this win rate: see the two-year record in the Zone Fresh card.`;
  $('hist').innerHTML = V.signals.slice(-10).reverse().map((q) => row(tMy(q.t) + ' ' + sd(q.side) + ' ' + fmt(q.en), q.result ? (q.result.win ? 'Win +' : 'Loss ') + q.result.r + ' pips' : 'Open', q.result ? `class="${q.result.win ? 'pos' : 'neg'}"` : mute)).join('') || '<p class="hint">None.</p>';
}
function renderPanel() {
  if (!S.snrOn && window.ZF) { renderFresh(); return; }
  const I = res.info;
  $('infoCard').innerHTML = `<div class="sigHead"><h3 style="margin:0">SnR Gold v10.1</h3><span class="tag" style="background:#3a2f17;color:#f0d79a">${esc(S.mode)}</span></div>
    <div class="row"><span>Zones</span><span>${esc(I.nmA + (I.bOn ? ' + ' + I.nmB : ''))}</span></div>
    <div class="row"><span>Exit</span><span>${esc(S.exitMode)}</span></div>
    <div class="row"><span>Trend</span><span class="${I.upNow ? 'pos' : 'neg'}">${I.upNow ? 'Up · BUY lower risk' : 'Down · SELL lower risk'}</span></div>
    <div class="row"><span>Zone</span><span style="color:${I.inZone ? '#FFEB3B' : 'var(--mute)'}">${I.inZone ? 'IN ZONE · wait for rejection' : 'Not in a zone'}</span></div>
    <div class="row"><span>Session</span><span>${I.inSess ? 'In session' : 'Out of session (higher risk)'}</span></div>
    <div class="row"><span>Open trades</span><span>${res.trades.length} / ${esc(S.maxOpen)}</span></div>`;
  $('zLegend').textContent = 'Zones ' + I.nmA + (I.bOn ? ' + ' + I.nmB : '') + ' · ' + (I.upNow ? 'Uptrend' : 'Downtrend');
  $('zoneNote').textContent = I.inZone ? 'IN ZONE: wait for a rejection candle' : '';
  const L = res.signals[res.signals.length - 1];
  const sc = $('sigCard');
  if (L) {
    const buy = L.side === 1;
    sc.className = 'card sig ' + (buy ? 'buy' : 'sell');
    sc.innerHTML = `<div class="sigHead"><b>${buy ? 'BUY' : 'SELL'}${L.lim ? ' LIMIT' : ''} · ${esc(S.tf)}</b><span class="tag L${L.lvl}">${L.risk} RISK</span></div>
      <div class="small">${buy ? 'Rejection at support zone' : 'Rejection at resistance zone'} ${esc(L.zoneTf)}${L.fresh ? ' (fresh)' : ''} · ${tMy(L.t)}</div>
      <div class="lv mono"><span>Entry ${fmt(L.en)}</span><span class="neg">SL ${fmt(L.sl)}</span><span class="pos">TP1 ${fmt(L.tp1)}</span><span class="pos">TP2 ${fmt(L.tp2)}</span></div>
      <div class="small">SL ${Math.round(L.slPips)} pip · Lot ${L.lot >= 0.01 ? L.lot.toFixed(2) : '&lt;0.01'} (risk ${esc(S.riskPct)}% of $${esc(S.acctBal)})${L.why.length ? '<br>Risk because: ' + esc(L.why.join(', ')) : ''}</div>`;
  } else { sc.className = 'card'; sc.innerHTML = '<p class="small" style="margin:0">No signal in this data yet.</p>'; }

  $('openH').textContent = `Open trades (${res.trades.length} / ${S.maxOpen})`;
  $('openList').innerHTML = res.trades.length ? res.trades.slice().reverse().map((q) => `<div class="row"><span>${q.side === 1 ? 'BUY' : 'SELL'} ${fmt(q.en)} · ${q.riskLvl}</span><span class="${q.stage === 1 ? 'pos' : ''}" style="${q.stage === 1 ? '' : 'color:var(--mute)'}">${q.stage === -1 ? 'Limit waiting' : q.stage === 1 ? 'TP1 hit' : 'Running'}</span></div>`).join('') : '<p class="hint">None.</p>';

  const T = res.tot, D = res.days, W = res.weeks;
  const rows = [];
  for (let i = D.length - 1; i >= 0; i--) { const d = D[i]; rows.push([(i === D.length - 1 ? 'Today ' : '') + (d.key % 100) + '/' + (Math.floor(d.key / 100) % 100), d.s, d.n, pct(d.w, d.n), rr(d.r, d.n)]); }
  for (let i = W.length - 1; i >= 0; i--) { const w = W[i]; rows.push([i === W.length - 1 ? 'This week' : 'Week -' + (W.length - 1 - i), w.s, w.n, pct(w.w, w.n), rr(w.r, w.n)]); }
  ['LOW', 'MED', 'HIGH'].forEach((k, i) => { const r = T.risk[i]; rows.push([k + ' risk', '', r.n, pct(r.w, r.n), rr(r.r, r.n)]); });
  rows.push(['BUY', '', T.buyN, pct(T.buyW, T.buyN), '']);
  rows.push(['SELL', '', T.sellN, pct(T.sellW, T.sellN), '']);
  rows.push(['All', T.sig, T.n, pct(T.w, T.n), rr(T.r, T.n)]);
  $('stats').innerHTML = '<tr><th></th><th>Signal</th><th>Trade</th><th>Win</th><th>Net R</th></tr>' + rows.map((r) => '<tr>' + r.map((c) => `<td>${c}</td>`).join('') + '</tr>').join('');
  $('statsNote').textContent = 'Based on loaded data (' + (bars.length ? tMy(bars[0].t) : '-') + ' to now). PF ' + (T.gl > 0 ? (T.gw / T.gl).toFixed(2) : '-') + '.';

  const resMap = new Map(res.closed.map((q) => [q.t + ':' + q.side, q.result]));
  const openMap = new Map(res.trades.map((q) => [q.t + ':' + q.side, q]));
  $('hist').innerHTML = res.signals.slice(-10).reverse().map((s) => {
    const k = s.t + ':' + s.side, r = resMap.get(k), o = openMap.get(k);
    const out = r ? `<span class="${r.r >= 0 ? 'pos' : 'neg'}">${r.win ? 'Win' : 'Loss'} ${r.r >= 0 ? '+' : ''}${r.r.toFixed(2)}R</span>` : o ? '<span style="color:var(--mute)">Open</span>' : '<span style="color:var(--mute)">Cancelled</span>';
    return `<div class="row"><span>${tMy(s.t)} ${s.side === 1 ? 'BUY' : 'SELL'} · ${s.risk}</span>${out}</div>`;
  }).join('') || '<p class="hint">None.</p>';
}

// ---------- alerts ----------
let audio = null;
function beep() {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const o = audio.createOscillator(), g = audio.createGain();
    o.connect(g); g.connect(audio.destination); o.frequency.value = 880; g.gain.value = 0.15;
    o.start(); o.stop(audio.currentTime + 0.25);
  } catch (e) {}
}
function alertSignal(s) {
  notify(`${s.side === 1 ? 'BUY' : 'SELL'}${s.lim ? ' LIMIT' : ''} XAUUSD ${S.tf} · ${s.risk} · Entry ${fmt(s.en)} SL ${fmt(s.sl)} TP1 ${fmt(s.tp1)}`, s.side === 1 ? '#1f8f84' : '#c0392b', 'snr-' + s.t);
}
function notify(txt, color, tagId) {
  const b = $('banner');
  b.textContent = txt; b.style.background = color; b.style.display = 'block';
  setTimeout(() => (b.style.display = 'none'), 12000);
  if (!S.notif) return;
  beep();
  if ('serviceWorker' in navigator && window.Notification && Notification.permission === 'granted') {
    navigator.serviceWorker.ready.then((r) => r.showNotification('SnR XAUUSD signal', { body: txt, tag: tagId })).catch(() => {});
  }
}
$('notif').checked = !!S.notif;
$('notif').addEventListener('change', async (e) => {
  S.notif = e.target.checked; save();
  if (S.notif) {
    beep();
    try { if (window.Notification && Notification.permission === 'default') await Notification.requestPermission(); } catch (err) {}
  }
});

// ---------- controls ----------
function markTf() { for (const b of $('tfs').children) b.classList.toggle('on', b.dataset.tf === S.tf); if ($('lgTf')) $('lgTf').textContent = S.tf.replace('M', '').replace('H1', '60').replace('H4', '240'); }
$('tfs').addEventListener('click', (e) => { const tf = e.target.dataset && e.target.dataset.tf; if (!tf || tf === S.tf) return; S.tf = tf; save(); markTf(); loadAll(); });
$('chartType').value = S.chartType;
$('chartType').addEventListener('change', (e) => {
  S.chartType = e.target.value; save();
  chart.removeSeries(cs); cs = makeSeries(S.chartType); priceLines = [];
  if (bars.length) compute(true);
});
$('mode').value = S.mode;
$('mode').addEventListener('change', (e) => { S.mode = e.target.value; save(); loadAll(); });
for (const id of ['indOpen', 'snrEye', 'zjOpen', 'zjEye']) for (const ev of ['pointerdown', 'pointerup', 'touchstart', 'mousedown']) $(id).addEventListener(ev, (e) => e.stopPropagation());

const IND_DEF = { mode: 'Scalping', showRisk: 2, acctBal: 1000, riskPct: 1, maxOpen: 5, exitMode: 'High win rate', spreadUsd: 0.3, nShow: 2, tables: false, tlNum: 3, tlExt: 30, tlLook: 300, shZones: true, shSR: true, shTL: true, shLines: true };
function fillInd() {
  $('iMode').value = S.mode; $('iTlNum').value = S.tlNum; $('iTlExt').value = S.tlExt; $('iTlLook').value = S.tlLook || 300;
  for (const k of ['shZones', 'shSR', 'shTL', 'shLines']) $('i_' + k).checked = !!S[k];
  $('i_tables').checked = !!S.tables;
}
function openInd() {
  $('sRisk').value = String(S.showRisk); $('sBal').value = S.acctBal; $('sRiskPct').value = S.riskPct; $('sMaxOpen').value = S.maxOpen;
  $('sExit').value = S.exitMode; $('sSpread').value = S.spreadUsd; $('sNShow').value = S.nShow; fillInd();
  if (!$('indDlg').open) $('indDlg').showModal();
}
function readInd() {
  const oldMode = S.mode;
  Object.assign(S, { showRisk: +$('sRisk').value, acctBal: +$('sBal').value || 1000, riskPct: +$('sRiskPct').value || 1,
    maxOpen: Math.max(1, Math.min(10, +$('sMaxOpen').value || 5)), exitMode: $('sExit').value, spreadUsd: +$('sSpread').value || 0,
    nShow: Math.max(1, Math.min(5, +$('sNShow').value || 2)), mode: $('iMode').value,
    tlNum: Math.max(0, Math.min(10, Math.round(+$('iTlNum').value))), tlExt: Math.max(0, Math.min(300, Math.round(+$('iTlExt').value))), tlLook: Math.max(30, Math.min(900, Math.round(+$('iTlLook').value) || 300)),
    shZones: $('i_shZones').checked, shSR: $('i_shSR').checked, shTL: $('i_shTL').checked, shLines: $('i_shLines').checked, tables: $('i_tables').checked });
  save(); $('mode').value = S.mode;
  if (S.mode !== oldMode) loadAll(); else if (bars.length) { compute(false); draw(); }
}
$('indForm').addEventListener('submit', (e) => { e.preventDefault(); readInd(); $('indDlg').close(); });
$('indCancel').addEventListener('click', () => $('indDlg').close());
$('indDefaults').addEventListener('click', () => {
  $('sRisk').value = '2'; $('sBal').value = 1000; $('sRiskPct').value = 1; $('sMaxOpen').value = 5; $('sExit').value = 'High win rate'; $('sSpread').value = 0.3; $('sNShow').value = 2;
  const keep = Object.assign({}, S); Object.assign(S, IND_DEF, { mode: S.mode }); fillInd(); Object.assign(S, keep);
});
$('indOpen').addEventListener('click', openInd);
function snrEye() { document.documentElement.classList.toggle('noSnr', !S.snrOn); $('snrEye').classList.toggle('off', !S.snrOn); $('snrEye').setAttribute('aria-pressed', String(S.snrOn)); }
function auxEye() { $('auxEye').classList.toggle('off', !S.auxOn); $('auxEye').setAttribute('aria-pressed', String(S.auxOn)); }
$('auxEye').addEventListener('click', () => { S.auxOn = !S.auxOn; save(); auxEye(); emaS.applyOptions({ visible: S.snrOn || S.auxOn }); draw(); });
auxEye();
$('snrEye').addEventListener('click', () => { S.snrOn = !S.snrOn; save(); snrEye(); snrMarks(); emaS.applyOptions({ visible: S.snrOn || S.auxOn }); draw(); if (res) renderPanel(); if (window.AI && res) window.AI.onCompute(true); });
snrEye();
$('indBtn').addEventListener('click', openInd);
function openSettings() {
  $('sToken').value = token; $('sEnv').value = S.env; $('sProxy').value = S.proxy; $('sBg').value = S.bg; $('sTheme').value = S.theme; $('sSrc').value = S.src; $('cId').value = cap.id; $('cKey').value = cap.key; $('cPw').value = cap.pw; $('tCid').value = ct.cid; $('tSec').value = ct.sec; $('tTok').value = ct.tok; $('sfKey').value = sft.key; $('sfProxy').value = sft.proxy || ''; $('sfOut').innerHTML = ''; showSrc();
  if (!$('setDlg').open) $('setDlg').showModal();
}
function readSettings() {
  token = $('sToken').value.trim(); store.set('snr.token', token);
  cap = { id: $('cId').value.trim(), key: $('cKey').value.trim(), pw: $('cPw').value }; store.set('snr.cap', cap); capSess = null;
  ct = { cid: $('tCid').value.trim(), sec: $('tSec').value.trim(), tok: $('tTok').value.trim() }; store.set('snr.ct', ct); CT.close();
  const nk = $('sfKey').value.trim(), np = $('sfProxy').value.trim(); if (nk !== sft.key || np !== sft.proxy) { sft = { key: nk, proxy: np }; store.set('snr.sft', sft); sfAuthQ = false; store.set('snr.sftQ', false); }
  Object.assign(S, { env: $('sEnv').value, proxy: $('sProxy').value.trim(), bg: $('sBg').value, theme: $('sTheme').value, src: $('sSrc').value });
  save(); applyTheme();
}
$('openSet').addEventListener('click', openSettings);
function showSrc() {
  const v = $('sSrc').value;
  document.querySelectorAll('.srcC').forEach((el) => (el.style.display = v === 'capital' ? 'flex' : 'none'));
  document.querySelectorAll('.srcO').forEach((el) => (el.style.display = v === 'oanda' ? '' : 'none'));
  document.querySelectorAll('.srcT').forEach((el) => (el.style.display = v === 'ctrader' ? 'flex' : 'none'));
  document.querySelectorAll('.srcB').forEach((el) => (el.style.display = v === 'binance' ? '' : 'none'));
  document.querySelectorAll('.srcS').forEach((el) => (el.style.display = v === 'sifting' ? 'flex' : 'none'));
}
$('sSrc').addEventListener('change', showSrc);
$('sfTest').addEventListener('click', () => { const b = $('sfTest'); b.disabled = true; sfTest($('sfKey').value.trim(), $('sfOut'), $('sfProxy').value.trim()).finally(() => (b.disabled = false)); });
$('setForm').addEventListener('submit', (e) => { e.preventDefault(); readSettings(); $('setDlg').close(); demo = !connected(); loadAll(); });
$('demoBtn').addEventListener('click', () => { readSettings(); $('setDlg').close(); demo = true; loadAll(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && connected() && res) poll(); });

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
markTf();
sizeCanvas();
// read-only bridge for ai.js (AI Entry Lab)
window.APP = {
  get S() { return S; }, get res() { return res; }, get bars() { return allBars; }, get htf() { return htf; }, get demo() { return demo; },
  get replay() { return !!replay; }, get: (tf, n) => get(tf, n), htfNeeded, engSettings, fmt, esc, OFF, beep,
  get srcName() { return srcName(); }, get m1() { return m1; },
  get spread() { return S.src === 'sifting' && Date.now() - liveSprAt < 30e3 ? liveSpr : null; },
  get closedBars() { return bars.filter((b) => b.done !== false); },
  get view() { return bars; },
  tMy, notify, panel() { if (res) renderPanel(); },
  redraw: () => requestAnimationFrame(draw),
  // recolour and redraw without running the SnR engine again (Zone Jurnal has new data or settings)
  refresh() { if (!bars.length) return; if (window.ZF) window.ZF.compute(); if (window.ZJ) window.ZJ.compute(); cs.setData(seriesData(bars)); requestAnimationFrame(draw); },
  snapshot() {
    try {
      const c = chart.takeScreenshot(), g = c.getContext('2d');
      g.drawImage(cv, 0, 0, c.width, c.height);
      const k = Math.min(1, 1400 / c.width), o = document.createElement('canvas');
      o.width = Math.round(c.width * k); o.height = Math.round(c.height * k);
      o.getContext('2d').drawImage(c, 0, 0, o.width, o.height);
      return o.toDataURL('image/jpeg', 0.85);
    } catch (e) { return null; }
  },
};
if (location.hash === '#binance') { S.src = 'binance'; save(); history.replaceState(null, '', location.pathname); loadAll(); } else if (location.hash === '#demo') { demo = true; loadAll(); } else if (connected()) loadAll(); else openSettings();
}
