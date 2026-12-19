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
let S = Object.assign({ tf: 'M5', mode: 'Scalping', env: 'practice', proxy: '', showRisk: 2, acctBal: 1000, riskPct: 1, maxOpen: 5, exitMode: 'High win rate', spreadUsd: 0.3, nShow: 2, notif: false }, store.get('snr.settings', {}));
let token = store.get('snr.token', '');
let demo = false;
const save = () => store.set('snr.settings', S);

// ---------- state ----------
let bars = [];      // chart TF, incl. forming bar (last may be incomplete)
let htf = {};       // TF -> closed bars
let res = null;
let lastClosedT = 0;
let seenSig = new Set();
let firstRun = true;
let pollTimer = null, htfTimer = null, busy = false, errCount = 0;

// ---------- chart ----------
const LWC = window.LightweightCharts;
const chart = LWC.createChart($('chart'), {
  autoSize: true,
  layout: { background: { type: 'solid', color: '#0e1320' }, textColor: '#9aa4b6', fontSize: 12 },
  grid: { vertLines: { color: '#161d2b' }, horzLines: { color: '#161d2b' } },
  rightPriceScale: { borderColor: '#222b3d' },
  timeScale: { borderColor: '#222b3d', timeVisible: true, secondsVisible: false, rightOffset: 8 },
  crosshair: { mode: 0 },
  localization: { priceFormatter: (p) => p.toFixed(2) },
});
const cs = chart.addCandlestickSeries({ upColor: '#26a69a', downColor: '#ef5350', borderVisible: false, wickUpColor: '#26a69a', wickDownColor: '#ef5350', priceFormat: { type: 'price', precision: 2, minMove: 0.01 } });
const emaS = chart.addLineSeries({ color: 'rgba(111,156,255,0.8)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
let priceLines = [];

// ---------- overlay (zones) ----------
const cv = $('overlay'), ctx = cv.getContext('2d');
function sizeCanvas() {
  const r = $('chartWrap').getBoundingClientRect(), d = window.devicePixelRatio || 1;
  cv.width = Math.round(r.width * d); cv.height = Math.round(r.height * d);
  cv.style.width = r.width + 'px'; cv.style.height = r.height + 'px';
  ctx.setTransform(d, 0, 0, d, 0, 0);
  draw();
}
function barTimeAtOrAfter(t) {
  let lo = 0, hi = bars.length - 1;
  if (!bars.length) return null;
  if (t <= bars[0].t) return bars[0].t;
  while (lo < hi) { const m = (lo + hi) >> 1; if (bars[m].t < t) lo = m + 1; else hi = m; }
  return bars[lo].t;
}
function draw() {
  const w = cv.clientWidth, h = cv.clientHeight;
  ctx.clearRect(0, 0, w, h);
  if (!res || !bars.length) return;
  const ts = chart.timeScale(), right = ts.width();
  const usedY = [];
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, right, h); ctx.clip();
  for (const z of res.zones) {
    const y1 = cs.priceToCoordinate(z.hi), y2 = cs.priceToCoordinate(z.lo);
    if (y1 == null || y2 == null) continue;
    const bt = barTimeAtOrAfter(z.t1);
    let x = bt == null ? 0 : ts.timeToCoordinate(bt + OFF);
    if (x == null) x = 0;
    x = Math.max(0, x);
    const sup = z.side === 1;
    const col = sup ? '38,166,154' : '239,83,80';
    ctx.fillStyle = `rgba(${col},${z.inZone ? 0.28 : 0.15})`;
    ctx.fillRect(x, y1, right - x, Math.max(2, y2 - y1));
    ctx.strokeStyle = `rgba(${col},0.6)`;
    ctx.setLineDash(z.flip > 0 ? [5, 4] : []);
    ctx.strokeRect(x + 0.5, y1 + 0.5, right - x - 1, Math.max(2, y2 - y1) - 1);
    ctx.setLineDash([]);
    ctx.fillStyle = `rgb(${col})`; ctx.fillRect(x, y1, 3, Math.max(2, y2 - y1));
    const txt = (sup ? 'S' : 'R') + ' · ' + z.tf + ' · ' + z.risk + (z.test ? '' : ' · baru');
    ctx.font = '600 12px -apple-system,system-ui,sans-serif';
    const tw = ctx.measureText(txt).width;
    const lx = Math.max(x + 8, Math.min(right - tw - 14, x + 8));
    let ly = sup ? y2 + 4 : y1 - 20;
    while (usedY.some((u) => Math.abs(u - ly) < 18)) ly += sup ? 18 : -18;
    usedY.push(ly);
    ctx.fillStyle = sup ? 'rgba(18,40,42,0.9)' : 'rgba(42,22,32,0.9)';
    ctx.fillRect(lx - 5, ly, tw + 10, 17);
    ctx.fillStyle = z.lvl === 0 ? (sup ? '#9ff0de' : '#ffb4b2') : z.lvl === 1 ? '#f5b041' : '#ff8a87';
    ctx.fillText(txt, lx, ly + 13);
  }
  ctx.restore();
}
chart.timeScale().subscribeVisibleLogicalRangeChange(() => requestAnimationFrame(draw));
new ResizeObserver(sizeCanvas).observe($('chartWrap'));

// ---------- data ----------
function msg(t) { const m = $('msg'); m.textContent = t || ''; m.style.display = t ? 'block' : 'none'; }
function status(txt, col) { $('statusTxt').textContent = txt; $('dot').style.background = col; }

async function oanda(tf, count) {
  const base = S.proxy ? S.proxy.replace(/\/$/, '') : HOSTS[S.env];
  const url = `${base}/v3/instruments/XAU_USD/candles?price=M&granularity=${GRAN[tf]}&count=${count}`;
  const headers = { Authorization: 'Bearer ' + token, 'Accept-Datetime-Format': 'UNIX' };
  if (S.proxy) headers['X-Oanda-Env'] = S.env;
  const r = await fetch(url, { headers, cache: 'no-store' });
  if (!r.ok) {
    let why = ''; try { why = (await r.json()).errorMessage || ''; } catch (e) {}
    const e = new Error(r.status === 401 ? 'Token ditolak oleh OANDA. Semak token dan jenis akaun (Demo/Live).' : `OANDA ${r.status} ${why}`);
    e.status = r.status; throw e;
  }
  const j = await r.json();
  return j.candles.map((c) => ({ t: Math.floor(parseFloat(c.time)), o: +c.mid.o, h: +c.mid.h, l: +c.mid.l, c: +c.mid.c, done: c.complete }));
}

// demo: random walk built once per session, then ticks
let demoBase = null;
function demoBars(tf, count) {
  if (!demoBase) {
    demoBase = []; let p = 4310, t = Math.floor(Date.now() / 60000) * 60 - 6000 * 60, sd = 7;
    const rnd = () => { sd = (sd * 16807) % 2147483647; return sd / 2147483647; };
    for (let i = 0; i < 6000; i++) { const o = p, c = o + (rnd() - 0.5) * 1.4 + Math.sin(i / 160) * 0.12; demoBase.push({ t: t + i * 60, o, h: Math.max(o, c) + rnd() * 0.6, l: Math.min(o, c) - rnd() * 0.6, c }); p = c; }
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
const get = (tf, n) => (demo ? Promise.resolve(demoBars(tf, n)) : oanda(tf, n));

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
  if (!token && !demo) { status('Belum sambung', '#9aa4b6'); openSettings(); return; }
  clearTimers(); busy = true; firstRun = true; seenSig = new Set();
  status('Memuat…', '#f5b041'); msg('');
  try {
    const n = S.tf === 'M1' ? 3000 : S.tf === 'H4' ? 1500 : 3000;
    bars = await get(S.tf, n);
    const span = bars[bars.length - 1].t - bars[0].t;
    htf = {};
    for (const tf of htfNeeded()) {
      const cnt = Math.min(5000, Math.ceil(span / SnR.TF_SEC[tf]) + 60);
      htf[tf] = (await get(tf, cnt)).filter((b) => b.done);
    }
    compute(true);
    chart.timeScale().scrollToRealTime();
    status('Live · ' + (demo ? 'data contoh' : 'OANDA ' + (S.env === 'live' ? 'live' : 'demo')), demo ? '#f5b041' : '#4cc9b0');
    errCount = 0;
    pollTimer = setInterval(poll, demo ? 1500 : 4000);
    htfTimer = setInterval(pollHtf, 60000);
  } catch (e) {
    status('Ralat', '#ef5350');
    msg(e.status ? e.message : 'Tak dapat sambung ke OANDA (' + e.message + '). Jika ini berterusan, browser mungkin menyekat sambungan terus; isi Proxy dalam Tetapan.');
  } finally { busy = false; }
}
function clearTimers() { clearInterval(pollTimer); clearInterval(htfTimer); }

async function poll() {
  if (busy || document.hidden) return;
  busy = true;
  try {
    if (demo) demoTick();
    const nu = await get(S.tf, 4);
    bars = merge(bars, nu);
    errCount = 0;
    const closedNow = lastClosed();
    if (closedNow !== lastClosedT) { await pollHtf(true); compute(false); }
    else updateLive();
    if (!demo) status('Live · OANDA ' + (S.env === 'live' ? 'live' : 'demo'), '#4cc9b0');
  } catch (e) {
    if (++errCount >= 3) { status('Terputus, cuba semula…', '#ef5350'); }
  } finally { busy = false; }
}
async function pollHtf(inside) {
  if (!inside && (busy || document.hidden)) return;
  try {
    for (const tf of htfNeeded()) htf[tf] = merge(htf[tf] || [], (await get(tf, 4)).filter((b) => b.done));
  } catch (e) {}
}
function lastClosed() { for (let i = bars.length - 1; i >= 0; i--) if (bars[i].done !== false) return bars[i].t; return 0; }

// ---------- compute + render ----------
function compute(initial) {
  const closed = bars.filter((b) => b.done !== false);
  lastClosedT = closed.length ? closed[closed.length - 1].t : 0;
  res = SnR.run(closed, S.tf, htf, { mode: S.mode, showRisk: +S.showRisk, acctBal: +S.acctBal, riskPct: +S.riskPct, maxOpen: +S.maxOpen, exitMode: S.exitMode, spreadUsd: +S.spreadUsd, nShow: +S.nShow });
  cs.setData(bars.map((b) => ({ time: b.t + OFF, open: b.o, high: b.h, low: b.l, close: b.c })));
  emaS.setData(closed.map((b, i) => (isNaN(res.ema[i]) ? null : { time: b.t + OFF, value: res.ema[i] })).filter(Boolean));
  cs.setMarkers(res.signals.slice(-150).map((s) => ({
    time: s.t + OFF, position: s.side === 1 ? 'belowBar' : 'aboveBar', shape: s.side === 1 ? 'arrowUp' : 'arrowDown',
    color: s.lvl === 0 ? (s.side === 1 ? '#26a69a' : '#ef5350') : s.lvl === 1 ? '#f5b041' : '#c0392b',
    text: (s.side === 1 ? 'BUY' : 'SELL') + ' ' + s.risk,
  })));
  for (const pl of priceLines) cs.removePriceLine(pl);
  priceLines = [];
  const L = res.signals[res.signals.length - 1];
  if (L) {
    const mk = (p, c, t, st) => priceLines.push(cs.createPriceLine({ price: p, color: c, lineWidth: 1, lineStyle: st, axisLabelVisible: true, title: t }));
    mk(L.en, '#e7eaf0', 'ENTRY', 0); mk(L.sl, '#ef5350', 'SL', 2); mk(L.tp1, '#4cc9b0', 'TP1', 2); mk(L.tp2, '#26a69a', 'TP2', 2);
  }
  // alerts: only signals on the newest closed bar, after the first load
  for (const s of res.signals) {
    const key = s.t + ':' + s.side;
    if (!seenSig.has(key)) { seenSig.add(key); if (!initial && !firstRun && s.t === lastClosedT) alertSignal(s); }
  }
  firstRun = false;
  renderPanel();
  updateLive();
  requestAnimationFrame(draw);
}
function updateLive() {
  const b = bars[bars.length - 1]; if (!b) return;
  cs.update({ time: b.t + OFF, open: b.o, high: b.h, low: b.l, close: b.c });
  $('price').textContent = fmt(b.c);
  const ago = bars.find((x) => x.t >= b.t - 86400) || bars[0];
  const d = b.c - ago.c, pc = d / ago.c * 100;
  $('chg').textContent = (d >= 0 ? '+' : '') + d.toFixed(2) + ' (' + (d >= 0 ? '+' : '') + pc.toFixed(2) + '%)';
  $('chg').className = d >= 0 ? 'pos' : 'neg';
  draw();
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

function renderPanel() {
  const I = res.info;
  $('zLegend').textContent = 'Zon ' + I.nmA + (I.bOn ? ' + ' + I.nmB : '') + ' · ' + (I.upNow ? 'Trend naik' : 'Trend turun');
  $('zoneNote').textContent = I.inZone ? 'DALAM ZON: tunggu candle rejection' : '';
  const L = res.signals[res.signals.length - 1];
  const sc = $('sigCard');
  if (L) {
    const buy = L.side === 1;
    sc.className = 'card sig ' + (buy ? 'buy' : 'sell');
    sc.innerHTML = `<div class="sigHead"><b>${buy ? 'BUY' : 'SELL'}${L.lim ? ' LIMIT' : ''} · ${esc(S.tf)}</b><span class="tag L${L.lvl}">RISIKO ${L.risk}</span></div>
      <div class="small">${buy ? 'Rejection di zon sokongan' : 'Rejection di zon rintangan'} ${esc(L.zoneTf)}${L.fresh ? ' (baru)' : ''} · ${tMy(L.t)}</div>
      <div class="lv mono"><span>Entry ${fmt(L.en)}</span><span class="neg">SL ${fmt(L.sl)}</span><span class="pos">TP1 ${fmt(L.tp1)}</span><span class="pos">TP2 ${fmt(L.tp2)}</span></div>
      <div class="small">SL ${Math.round(L.slPips)} pip · Lot ${L.lot >= 0.01 ? L.lot.toFixed(2) : '&lt;0.01'} (risiko ${esc(S.riskPct)}% akaun $${esc(S.acctBal)})${L.why.length ? '<br>Sebab risiko: ' + esc(L.why.join(', ')) : ''}</div>`;
  } else { sc.className = 'card'; sc.innerHTML = '<p class="small" style="margin:0">Belum ada signal dalam data ini.</p>'; }

  $('openH').textContent = `Trade terbuka (${res.trades.length} / ${S.maxOpen})`;
  $('openList').innerHTML = res.trades.length ? res.trades.slice().reverse().map((q) => `<div class="row"><span>${q.side === 1 ? 'BUY' : 'SELL'} ${fmt(q.en)} · ${q.riskLvl}</span><span class="${q.stage === 1 ? 'pos' : ''}" style="${q.stage === 1 ? '' : 'color:var(--mute)'}">${q.stage === -1 ? 'Tunggu limit' : q.stage === 1 ? 'TP1 kena' : 'Berjalan'}</span></div>`).join('') : '<p class="hint">Tiada.</p>';

  const T = res.tot, D = res.days, W = res.weeks;
  const rows = [];
  for (let i = D.length - 1; i >= 0; i--) { const d = D[i]; rows.push([(i === D.length - 1 ? 'Hari ini ' : '') + (d.key % 100) + '/' + (Math.floor(d.key / 100) % 100), d.s, d.n, pct(d.w, d.n), rr(d.r, d.n)]); }
  for (let i = W.length - 1; i >= 0; i--) { const w = W[i]; rows.push([i === W.length - 1 ? 'Minggu ini' : 'Minggu -' + (W.length - 1 - i), w.s, w.n, pct(w.w, w.n), rr(w.r, w.n)]); }
  ['LOW', 'MED', 'HIGH'].forEach((k, i) => { const r = T.risk[i]; rows.push(['Risiko ' + k, '', r.n, pct(r.w, r.n), rr(r.r, r.n)]); });
  rows.push(['BUY', '', T.buyN, pct(T.buyW, T.buyN), '']);
  rows.push(['SELL', '', T.sellN, pct(T.sellW, T.sellN), '']);
  rows.push(['Semua', T.sig, T.n, pct(T.w, T.n), rr(T.r, T.n)]);
  $('stats').innerHTML = '<tr><th></th><th>Signal</th><th>Trade</th><th>Menang</th><th>Net R</th></tr>' + rows.map((r) => '<tr>' + r.map((c) => `<td>${c}</td>`).join('') + '</tr>').join('');
  $('statsNote').textContent = 'Dikira dari data yang dimuat (' + (bars.length ? tMy(bars[0].t) : '-') + ' hingga sekarang). PF ' + (T.gl > 0 ? (T.gw / T.gl).toFixed(2) : '-') + '.';

  const resMap = new Map(res.closed.map((q) => [q.t + ':' + q.side, q.result]));
  const openMap = new Map(res.trades.map((q) => [q.t + ':' + q.side, q]));
  $('hist').innerHTML = res.signals.slice(-10).reverse().map((s) => {
    const k = s.t + ':' + s.side, r = resMap.get(k), o = openMap.get(k);
    const out = r ? `<span class="${r.r >= 0 ? 'pos' : 'neg'}">${r.win ? 'Menang' : 'Kalah'} ${r.r >= 0 ? '+' : ''}${r.r.toFixed(2)}R</span>` : o ? '<span style="color:var(--mute)">Terbuka</span>' : '<span style="color:var(--mute)">Batal</span>';
    return `<div class="row"><span>${tMy(s.t)} ${s.side === 1 ? 'BUY' : 'SELL'} · ${s.risk}</span>${out}</div>`;
  }).join('') || '<p class="hint">Tiada.</p>';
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
  const txt = `${s.side === 1 ? 'BUY' : 'SELL'}${s.lim ? ' LIMIT' : ''} XAUUSD ${S.tf} · ${s.risk} · Entry ${fmt(s.en)} SL ${fmt(s.sl)} TP1 ${fmt(s.tp1)}`;
  const b = $('banner');
  b.textContent = txt; b.style.background = s.side === 1 ? '#1f8f84' : '#c0392b'; b.style.display = 'block';
  setTimeout(() => (b.style.display = 'none'), 12000);
  if (!S.notif) return;
  beep();
  if ('serviceWorker' in navigator && window.Notification && Notification.permission === 'granted') {
    navigator.serviceWorker.ready.then((r) => r.showNotification('Signal SnR XAUUSD', { body: txt, tag: 'snr-' + s.t })).catch(() => {});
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
function markTf() { for (const b of $('tfs').children) b.classList.toggle('on', b.dataset.tf === S.tf); }
$('tfs').addEventListener('click', (e) => { const tf = e.target.dataset && e.target.dataset.tf; if (!tf || tf === S.tf) return; S.tf = tf; save(); markTf(); loadAll(); });
$('mode').value = S.mode;
$('mode').addEventListener('change', (e) => { S.mode = e.target.value; save(); loadAll(); });

function openSettings() {
  $('sToken').value = token; $('sEnv').value = S.env; $('sRisk').value = String(S.showRisk);
  $('sBal').value = S.acctBal; $('sRiskPct').value = S.riskPct; $('sMaxOpen').value = S.maxOpen;
  $('sExit').value = S.exitMode; $('sSpread').value = S.spreadUsd; $('sNShow').value = S.nShow; $('sProxy').value = S.proxy;
  if (!$('setDlg').open) $('setDlg').showModal();
}
function readSettings() {
  token = $('sToken').value.trim(); store.set('snr.token', token);
  Object.assign(S, { env: $('sEnv').value, showRisk: +$('sRisk').value, acctBal: +$('sBal').value || 1000, riskPct: +$('sRiskPct').value || 1,
    maxOpen: Math.max(1, Math.min(10, +$('sMaxOpen').value || 5)), exitMode: $('sExit').value, spreadUsd: +$('sSpread').value || 0,
    nShow: Math.max(1, Math.min(5, +$('sNShow').value || 2)), proxy: $('sProxy').value.trim() });
  save();
}
$('openSet').addEventListener('click', openSettings);
$('setForm').addEventListener('submit', (e) => { e.preventDefault(); readSettings(); $('setDlg').close(); demo = !token; loadAll(); });
$('demoBtn').addEventListener('click', () => { readSettings(); $('setDlg').close(); demo = true; loadAll(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && (token || demo) && res) poll(); });

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
markTf();
sizeCanvas();
if (location.hash === '#demo') { demo = true; loadAll(); } else if (token) loadAll(); else openSettings();
}
