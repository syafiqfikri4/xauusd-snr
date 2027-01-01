// Demo account: auto-trades the indicator's signals with play money (default $100), using the live XAUUSD price plus spread.
// Auto only (manual trades are done by the trader in MT5). Settings, trades and the journal are kept on this device
// (localStorage 'snr.demo'). While the app is closed nothing runs, so when it opens again the missed time is replayed
// on M1 candles (up to 48 hours) to keep the account correct.
(function () {
  const A = window.APP;
  if (!A || !window.SnR) return;
  const $ = (id) => document.getElementById(id);
  const PIP = 0.1, PPL = 10;                 // gold: 1 pip = $0.10 of price; 1.00 lot = 100 oz = $10 per pip
  const T = (ms, en) => (window.AI && AI.t ? AI.t(ms, en) : en);
  const now = () => Math.floor(Date.now() / 1000);
  const myt = (t) => new Date((t + 8 * 3600) * 1000);
  const dayKey = (t) => myt(t).toISOString().slice(0, 10);
  const hm = (t) => myt(t).toISOString().slice(11, 16);
  const dm = (t) => { const d = myt(t); return d.getUTCDate() + '/' + (d.getUTCMonth() + 1) + ' ' + hm(t); };
  const weekKey = (t) => { const d = myt(t); const wd = (d.getUTCDay() + 6) % 7; return new Date(d.getTime() - wd * 86400e3).toISOString().slice(0, 10); };
  const money = (v) => (v < 0 ? '-$' : '$') + Math.abs(v).toFixed(2);
  const sgn = (v, d = 1) => (v > 0 ? '+' : '') + v.toFixed(d);
  const cls = (v) => (v > 0 ? 'pos' : v < 0 ? 'neg' : '');
  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage full */ } },
  };
  const DEF = { start: 100, lev: 500, spread: 3, lotMode: 'eom', lot: 0.01, maxLot: 1, riskPct: 5, auto: true, minGrade: 'B', maxOpen: 4, dayLoss: 10, maxStreak: 3, newsPause: true, spreadMax: 6, be: 30, aiSetups: false,
    tDay: 5, tWeek: 13, tMonth: 50, lnS: false, lnI: false, lnW: false, lnZ: false, lnF: true, zMin: '1', v: 38 };
  // average and worst cut loss (pips) of Zone Fresh in its 2025-26 test, for the exit in use
  const zCut = () => { const i = window.ZF && window.ZoneCore ? ZoneCore.TPS.indexOf(ZF.opt.tp) : -1, v = i < 0 ? [] : (window.ZONE_HISTORY || []).map((r) => r[6 + i]).filter((x) => x < 0); return v.length ? [-v.reduce((a, b) => a + b, 0) / v.length, -Math.min(...v)] : [160, 410]; };
  const GR = { A: 3, B: 2, C: 1, Any: 0 };

  function blank(set) {
    const s = Object.assign({}, DEF, set || {});
    return { set: s, bal: +s.start, open: [], closed: [], skipped: [], seen: {}, lastT: now(), born: now(), id: 1, notice: null };
  }
  let D = LS.get('snr.demo', null);
  if (!D || !D.set) D = blank();
  const oldV = D.set.v;
  D.set = Object.assign({}, DEF, D.set);
  // repair: v38 opened AI ◆ trades with a broken entry price (NaN). Drop those trades and rebuild the balance.
  if (!Number.isFinite(D.bal) || D.closed.some((c) => !Number.isFinite(c.usd)) || D.open.some((o) => !Number.isFinite(o.en))) {
    D.open = D.open.filter((o) => Number.isFinite(o.en) && Number.isFinite(o.lot));
    D.closed = D.closed.filter((c) => Number.isFinite(c.usd));
    let b = +D.set.start; for (const c of D.closed) { b += c.usd; c.bal = b; }
    D.bal = b; D.empty = false;
  }
  if (!(oldV >= 38)) { D.set.lotMode = 'eom'; D.set.maxLot = Math.max(1, D.set.maxLot); D.set.maxOpen = Math.max(4, D.set.maxOpen); D.set.v = 38; }
  // v41: one setup only, Zone Fresh. The older modes are switched off, not deleted; balance, open trades and journal stay as they are
  if (!(D.set.v >= 41)) { Object.assign(D.set, { lnS: false, lnI: false, lnW: false, lnZ: false, aiSetups: false, lnF: true, v: 41 }); D.notice = null; }
  const save = () => {
    const ks = Object.keys(D.seen);
    if (ks.length > 3000) { const cut = now() - 7 * 86400; for (const k of ks) { const t = +k.split(':').slice(-2, -1)[0]; if (!(t > cut)) delete D.seen[k]; } }
    if (D.closed.length > 2000) D.closed.splice(0, D.closed.length - 2000); if (D.skipped.length > 60) D.skipped.splice(0, D.skipped.length - 60); LS.set('snr.demo', D); };

  // ---------- prices ----------
  const lastPrice = () => { const v = A.bars; return v && v.length ? v[v.length - 1].c : null; };
  const spreadPx = () => { const s = A.spread; return s != null && s > 0 ? s : D.set.spread * PIP; };
  const fillIn = (side, mid) => mid + side * spreadPx() / 2;      // buy at ask, sell at bid
  const fillOut = (side, mid) => mid - side * spreadPx() / 2;
  const pipsOf = (tr, exitFill) => (exitFill - tr.en) * tr.side / PIP;
  const usdOf = (tr, pips) => pips * tr.lot * PPL;
  const openPnl = (mid) => D.open.reduce((a, tr) => a + usdOf(tr, pipsOf(tr, fillOut(tr.side, mid))), 0);
  const marginOf = (lot, mid) => lot * 100 * mid / D.set.lev;

  // ---------- rules ----------
  const todayClosed = (t) => D.closed.filter((c) => dayKey(c.tx) === dayKey(t));
  function streak(t) { const c = todayClosed(t); let n = 0; for (let i = c.length - 1; i >= 0 && c[i].usd < 0; i--) n++; return n; }
  function newsAt(t) {
    if (!window.AINews || !AINews.windows) return null;
    const w = AINews.windows().find((x) => t >= x.t0 && t <= x.t1);
    return w || null;
  }
  // closed balance at time t (before any trade that closed at or after t)
  function balAt(t) { let b = +D.set.start; for (const c of D.closed) { if (c.tx >= t) break; b = c.bal; } return b; }
  const monthStart = (t) => { const d = myt(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000 - 8 * 3600; };
  const dayStart = (t) => Date.parse(dayKey(t) + 'T00:00:00Z') / 1000 - 8 * 3600;
  const wkStart = (t) => Date.parse(weekKey(t) + 'T00:00:00Z') / 1000 - 8 * 3600;
  // lot that follows the start-of-month balance: 0.01 for every $100 (fixed for the whole month)
  const eomLot = () => Math.max(0.01, Math.floor(balAt(Math.max(monthStart(now()), 0)) / 100) / 100);
  function lotNow() { const s = D.set; return Math.max(0.01, Math.min(+s.maxLot || 0.01, s.lotMode === 'eom' ? eomLot() : +s.lot || 0.01)); }
  function lotFor(slPips) {
    const s = D.set;
    let lot = s.lotMode === 'risk' ? Math.floor(D.bal * s.riskPct / 100 / (slPips * PPL) * 100) / 100 : s.lotMode === 'eom' ? eomLot() : +s.lot;
    return Math.max(0.01, Math.min(+s.maxLot || 0.01, lot || 0.01));
  }
  // why an auto entry is blocked (null = OK)
  function blocked(e, live) {
    const s = D.set, t = e.t;
    if (!s.auto) return T('Auto-trade dimatikan', 'Auto-trade is off');
    if (GR[e.grade || 'Any'] < GR[s.minGrade] && e.grade) return T('Gred ' + e.grade + ' bawah minimum ' + s.minGrade, 'Grade ' + e.grade + ' below minimum ' + s.minGrade);
    if (e.why) return e.why;
    if (e.skip) return T('AI langkau setup ini', 'AI skips this setup');
    const day = todayClosed(t).reduce((a, c) => a + c.usd, 0);
    if (s.dayLoss > 0 && day <= -s.dayLoss) return T('Had rugi sehari dicapai', 'Daily loss limit reached');
    if (s.maxStreak > 0 && streak(t) >= s.maxStreak) return T(s.maxStreak + ' loss berturut hari ini', s.maxStreak + ' losses in a row today');
    if (e.lane) {
      if (!s[e.lane.key]) return T('Mode ' + e.mode + ' dimatikan', e.mode + ' mode is off');
      if (e.lane.minBal && D.bal < e.lane.minBal) return T('Swing: konteks sahaja sehingga baki $' + e.lane.minBal, 'Swing: context only until the balance is $' + e.lane.minBal);
      if (e.own) return T('Penapis AI: ', 'AI filter: ') + Owner.ruleText(e.own);
      if (D.open.filter((x) => (x.mode || 'Scalping') === e.mode).length >= e.lane.max) return T(e.mode + ': trade terbuka dah maksimum (' + e.lane.max + ')', e.mode + ': max open trades (' + e.lane.max + ')');
    }
    if (D.open.length >= s.maxOpen) return T('Trade terbuka dah maksimum', 'Max open trades');
    if (s.newsPause && newsAt(t)) return 'news';
    if (live && A.spread != null && A.spread / PIP > s.spreadMax) return 'spread';
    const lot = lotFor(e.slPips), mid = e.price;
    const eq = D.bal + openPnl(mid), used = D.open.reduce((a, tr) => a + marginOf(tr.lot, mid), 0);
    if (eq - used < marginOf(lot, mid)) return T('Margin tak cukup', 'Not enough margin');
    return null;
  }

  // ---------- entries from the indicator (and live AI setups) ----------
  function pendingEntries(tNow) {
    const B = A.view, tf = A.S.tf, sec = SnR.TF_SEC[tf], out = [];
    if (!B.length) return out;
    // the three modes running in the background (Scalping M5, Intraday M15, Swing H1)
    if (window.Owner) for (const e of Owner.entries()) {
      if (D.seen[e.key]) continue;
      const ls = SnR.TF_SEC[e.tf];
      if (e.t < D.born || e.t < D.lastT - 2 * ls) { D.seen[e.key] = 1; continue; }
      if (e.t > tNow) continue;
      if (e.c1bad) { D.seen[e.key] = 1; skip(e, T('Candle 1 lawan arah (AI tunggu confirm)', 'Candle 1 against (AI waits for confirm)')); continue; }
      if (e.rk < 0.5 * e.r0 || e.tpR * e.rk < 3 * D.set.spread * PIP) { D.seen[e.key] = 1; skip(e, T('Harga dah terlalu dekat SL', 'Price already too close to SL')); continue; }
      out.push(e);
    }
    // Zone Jurnal confirms on M5 (zone-jurnal.js), whatever chart is open
    if (window.ZJ && D.set.lnZ) for (const e of ZJ.entries()) {
      if (D.seen[e.key]) continue;
      if (e.t < D.born || e.t < D.lastT - 600) { D.seen[e.key] = 1; continue; }
      if (e.t > tNow) continue;
      if (D.set.lnZ && e.sc < +D.set.zMin) { D.seen[e.key] = 1; skip(e, T('Zone Jurnal ' + e.sc + '/3 bawah minimum ' + D.set.zMin + '/3', 'Zone Jurnal ' + e.sc + '/3 below minimum ' + D.set.zMin + '/3')); continue; }
      out.push(e);
    }
    // Zone Fresh: first touch of a fresh M5 zone (zone-fresh.js), whatever chart is open
    if (window.ZF && D.set.lnF) for (const e of ZF.entries()) {
      if (D.seen[e.key]) continue;
      if (e.t + 300 < D.born || e.t < D.lastT - 600) { D.seen[e.key] = 1; continue; }
      out.push(e);
    }
    for (const s of (window.Owner ? [] : A.res ? A.res.signals : [])) {
      const key = tf + ':' + s.t + ':' + s.side;
      if (D.seen[key]) continue;
      const i = s.i, eb = confirm ? B[i + 1] : B[i];
      if (!eb || eb.t !== (confirm ? s.t + sec : s.t)) continue;
      const te = eb.t + sec;
      if (te < D.born || te < D.lastT - 2 * sec) { D.seen[key] = 1; continue; }   // before the account, or already past (e.g. after a TF switch)
      if (eb.done === false || te > tNow) continue;               // entry candle still forming
      const ai = window.AI && AI.signalInfo ? AI.signalInfo(s) : null;
      if (confirm && (eb.c - B[i].c) * s.side <= 0) { D.seen[key] = 1; skip({ t: te, side: s.side, setup: s.zoneTf + ' zone' }, T('Candle 1 lawan arah (AI tunggu confirm)', 'Candle 1 against (AI waits for confirm)')); continue; }
      // market entry at the candle close: keep the indicator's SL and its TP1 reward (in R) from this entry
      const r0 = Math.abs(s.en - s.sl), tpR = r0 > 0 ? Math.abs(s.tp1 - s.en) / r0 : 1, rk = (eb.c - s.sl) * s.side;
      if (rk < 0.5 * r0 || tpR * rk < 3 * D.set.spread * PIP) { D.seen[key] = 1; skip({ t: te, side: s.side, setup: s.zoneTf + ' zone' }, T('Harga dah terlalu dekat SL', 'Price already too close to SL')); continue; }
      out.push({ key, t: te, side: s.side, price: eb.c, sl: s.sl, tp: eb.c + s.side * tpR * rk, slPips: rk / PIP, grade: ai && ai.grade, skip: ai && ai.rule ? true : false, setup: s.zoneTf + ' zone', risk: s.risk, tf });
    }
    if (D.set.aiSetups && window.AIC && AIC.signals) {
      for (const g of AIC.signals()) {
        if (g.stage !== 'live') continue;
        const b = B[g.i]; if (!b) continue;
        const key = 'ai:' + tf + ':' + b.t + ':' + g.side, te = b.t + sec;
        if (D.seen[key]) continue;
        if (te < D.born || te < D.lastT - 2 * sec) { D.seen[key] = 1; continue; }
        if (b.done === false || te > tNow) continue;
        out.push({ key, t: te, side: g.side, price: g.en, sl: g.sl, tp: g.tp, slPips: Math.abs(g.en - g.sl) / PIP, grade: null, setup: 'AI ◆', tf });
      }
    }
    return out.sort((a, b) => a.t - b.t);
  }
  function skip(e, why) {
    D.skipped.push({ t: e.t, side: e.side, setup: e.setup, why });
  }
  function openTrade(e, live) {
    D.seen[e.key] = 1;
    const why = blocked(e, live);
    if (why) {
      if (why === 'news' || why === 'spread') {
        const w = why === 'news' ? newsAt(e.t) : null;
        D.notice = { t: e.t, side: e.side, setup: e.setup, grade: e.grade, kind: why, news: w && w.label, sp: A.spread != null ? A.spread / PIP : null, sl: e.sl, tp: e.tp, en: e.price };
        skip(e, why === 'news' ? T('Waktu news (' + (w ? w.label : '') + ')', 'News time (' + (w ? w.label : '') + ')') : T('Spread terlalu besar', 'Spread too wide'));
        if (live && window.AI && AI.notify) AI.notify((why === 'news' ? '📰 ' : '⚠️ ') + (e.side === 1 ? 'BUY' : 'SELL') + ' ' + (e.grade || '') + ' · ' + T('auto-trade dijeda, trade di MT5 kalau nak', 'auto-trade paused, trade in MT5 if you want'), 'demo-n-' + e.key);
      } else skip(e, why);
      return;
    }
    const en = fillIn(e.side, e.price), slPips = Math.abs(en - e.sl) / PIP, lot = lotFor(slPips);
    if (![en, e.sl, e.tp, slPips, lot].every(Number.isFinite) || slPips <= 0) { skip(e, T('Data setup rosak, dilangkau', 'Broken setup data, skipped')); return; }
    const tr = { id: D.id++, side: e.side, lot, en, mid: e.price, sl: e.sl, tp: e.tp, sl0: e.sl, t: e.t, setup: e.setup, grade: e.grade, risk: e.risk, tf: e.tf, mode: e.mode || 'AI', f: e.f, slPips, be: false, noBe: e.noBe, h1cut: e.h1cut, mfe: 0, mae: 0 };
    D.open.push(tr);
    if (live && window.AI && AI.notify) AI.notify('Demo: ' + (e.side === 1 ? 'BUY' : 'SELL') + ' ' + lot.toFixed(2) + ' @ ' + A.fmt(en) + (e.h1cut ? ' · cut loss: ' + T('H1 tutup pecah ', 'H1 closes past ') + A.fmt(e.sl) : ' · SL ' + slPips.toFixed(0) + ' pips'), 'demo-o-' + tr.id);
  }
  function closeTrade(tr, mid, t, why) {
    const ex = fillOut(tr.side, mid), pips = pipsOf(tr, ex), usd = usdOf(tr, pips);
    D.open = D.open.filter((x) => x !== tr);
    D.bal += usd;
    D.closed.push({ id: tr.id, side: tr.side, lot: tr.lot, en: tr.en, ex, t: tr.t, tx: t, pips, usd, why, setup: tr.setup, grade: tr.grade, slPips: tr.slPips, r: pips / (tr.slPips || 1), bal: D.bal, tf: tr.tf, mode: tr.mode, f: tr.f });
    if (Date.now() / 1000 - t < 120 && window.AI && AI.notify) AI.notify('Demo ' + why + ': ' + sgn(pips) + ' pips (' + money(usd) + ')', 'demo-c-' + tr.id);
  }
  // move one trade through a price range [lo, hi] at time t (SL first when both are touched: the cautious choice)
  function touch(tr, lo, hi, t) {
    const s = tr.side, fav = s === 1 ? hi : lo, adv = s === 1 ? lo : hi;
    if (!tr.h1cut && (adv - tr.sl) * s <= 0) { closeTrade(tr, tr.sl, t, tr.be ? 'BE' : 'SL'); return; }
    if ((fav - tr.tp) * s >= 0) { closeTrade(tr, tr.tp, t, 'TP'); return; }
    const p = (fav - tr.mid) * s / PIP;
    tr.mfe = Math.max(tr.mfe, p); tr.mae = Math.min(tr.mae, (adv - tr.mid) * s / PIP);
    if (D.set.be > 0 && !tr.be && !tr.noBe && p >= D.set.be) { tr.be = true; tr.sl = tr.en + s * spreadPx() / 2; }
  }

  // Zone Fresh cut loss: the close of the first H1 candle that breaks the zone, up to time t
  function cutLoss(t) {
    if (!window.ZF) return;
    for (const tr of D.open.slice()) { if (!tr.h1cut) continue; const c = ZF.cutAt(tr.side, tr.sl, tr.t); if (c && c.t <= t) closeTrade(tr, c.c, c.t, 'Cut H1'); }
  }

  // margin call: equity under 50% of the margin in use closes the worst trade first (like a broker stop out)
  function stopOut(mid, t) {
    let guard = 10;
    while (D.open.length && guard--) {
      const used = D.open.reduce((a, tr) => a + marginOf(tr.lot, mid), 0), eq = D.bal + openPnl(mid);
      if (!Number.isFinite(eq) || eq >= 0.5 * used) break;
      const worst = D.open.slice().sort((a, b) => pipsOf(a, fillOut(a.side, mid)) * a.lot - pipsOf(b, fillOut(b.side, mid)) * b.lot)[0];
      closeTrade(worst, mid, t, 'MC');
    }
    if (!D.open.length && D.bal < marginOf(0.01, mid) + 1 && D.set.auto) { D.set.auto = false; D.empty = true; }
  }

  // ---------- running: live and catch-up ----------
  let busy = false, info = '';
  async function run(live) {
    if (busy || A.replay || A.demo || !A.view.length) return;
    busy = true;
    try {
      if (window.ZF) await ZF.ready();
      if (window.ZJ) await ZJ.ready();
      if (window.Owner) await Owner.refresh();
      const tNow = now(), gap = tNow - D.lastT;
      const ents = pendingEntries(tNow);
      if (gap > 150 && (D.open.length || ents.length)) {
        // the app was closed or asleep: replay the missed time on M1 candles
        const from = Math.max(D.lastT, tNow - 48 * 3600), n = Math.min(3000, Math.ceil((tNow - from) / 60) + 5);
        let m1 = [];
        try { m1 = (await A.get('M1', n)).filter((b) => b.t + 60 > from); } catch (e) { m1 = []; }
        let k = 0; const wait = [];
        for (const b of m1) {
          cutLoss(b.t);
          while (k < ents.length && ents[k].t <= b.t) { const e = ents[k++]; if (e.limit) wait.push(e); else openTrade(e, false); }
          for (const tr of D.open.slice()) if (tr.t <= b.t) touch(tr, b.l, b.h, b.t + 60);
          // a zone touch fills in the minute that reaches the zone; that minute cannot also take the profit
          for (const e of wait.slice()) if ((e.side === 1 ? b.l - e.price : e.price - b.h) <= 1e-6) { wait.splice(wait.indexOf(e), 1); openTrade(Object.assign({}, e, { t: b.t }), false); }
          if (D.open.length) stopOut(b.c, b.t + 60);
        }
        for (const e of wait) openTrade(e, false);
        while (k < ents.length) openTrade(ents[k++], false);
        info = m1.length ? T('Kira semula ' + Math.round(gap / 60) + ' minit semasa app tertutup.', 'Replayed ' + Math.round(gap / 60) + ' min while the app was closed.') : '';
        if (D.lastT < tNow - 48 * 3600) info += ' ' + T('Lebih 48 jam tertutup: trade lama mungkin terlepas.', 'Closed over 48 h: older trades may be missed.');
      } else {
        for (const e of ents) openTrade(e, live);
      }
      const p = lastPrice();
      cutLoss(tNow);
      if (p != null) { for (const tr of D.open.slice()) touch(tr, p, p, tNow); stopOut(p, tNow); }
      D.lastT = tNow;
      save();
    } finally { busy = false; }
    render();
    if (window.Owner && !A.replay && !A.demo) Owner.tick().then(() => renderCard());
  }
  let lastTick = 0;
  function onPrice() {
    if (Date.now() - lastTick < 700 || busy || A.replay || A.demo) return;
    lastTick = Date.now();
    const p = lastPrice(), t = now();
    if (p == null) return;
    const n = D.open.length;
    for (const tr of D.open.slice()) touch(tr, p, p, t);
    stopOut(p, t);
    if (now() - D.lastT < 150) D.lastT = t;
    if (D.open.length !== n) { save(); A.redraw(); }
    renderLive();
  }

  function stopAll() {
    const p = lastPrice(), t = now();
    if (p != null) for (const tr of D.open.slice()) closeTrade(tr, p, t, 'Stop');
    D.set.auto = false; save(); render(); A.redraw();
  }

  // ---------- journal numbers ----------
  function stats(list) {
    const n = list.length, w = list.filter((c) => c.usd > 0).length;
    const usd = list.reduce((a, c) => a + c.usd, 0), pips = list.reduce((a, c) => a + c.pips, 0), r = n ? list.reduce((a, c) => a + c.r, 0) / n : 0;
    return { n, w: n ? w / n : 0, usd, pips, r };
  }
  function maxDD() {
    let pk = D.set.start, dd = 0, b = D.set.start;
    for (const c of D.closed) { b = c.bal; pk = Math.max(pk, b); dd = Math.min(dd, b - pk); }
    return dd;
  }
  function backtest() {
    const res = A.res; if (!res || !res.closed || !res.closed.length) return null;
    const c = res.closed.filter((q) => q.result), n = c.length;
    return n ? { n, w: c.filter((q) => q.result.win).length / n, r: c.reduce((a, q) => a + q.result.r, 0) / n } : null;
  }
  function modeTable() {
    const g = {}; for (const c of D.closed) (g[c.mode || 'Scalping'] = g[c.mode || 'Scalping'] || []).push(c);
    const ks = Object.keys(g); if (!ks.length) return '';
    return `<div class="aiCard"><h3>${T('Ikut mode', 'By mode')}</h3><table class="aiT"><tr><th>Mode</th><th>Trade</th><th>Win</th><th>Pips</th><th>$</th></tr>` + ks.map((k) => { const x = stats(g[k]); return `<tr><td>${k}</td><td>${x.n}</td><td>${(x.w * 100).toFixed(0)}%</td><td class="${cls(x.pips)}">${sgn(x.pips, 0)}</td><td class="${cls(x.usd)}">${money(x.usd)}</td></tr>`; }).join('') + '</table></div>';
  }
  function csv() {
    const rows = [['id', 'open_myt', 'close_myt', 'mode', 'side', 'lot', 'entry', 'exit', 'sl_pips', 'pips', 'usd', 'R', 'result', 'setup', 'grade', 'tf', 'balance']];
    for (const c of D.closed) rows.push([c.id, dayKey(c.t) + ' ' + hm(c.t), dayKey(c.tx) + ' ' + hm(c.tx), c.mode || '', c.side === 1 ? 'BUY' : 'SELL', c.lot, c.en.toFixed(2), c.ex.toFixed(2), c.slPips.toFixed(1), c.pips.toFixed(1), c.usd.toFixed(2), c.r.toFixed(2), c.why, c.setup, c.grade || '', c.tf, c.bal.toFixed(2)]);
    return rows.map((r) => r.join(',')).join('\n');
  }

  // ---------- UI ----------
  const css = document.createElement('style');
  css.textContent = `
  #demoDlg{width:min(600px,96vw);max-height:92vh}
  #demoDlg .aiWrap{padding:14px 14px 18px}
  #demoDlg h2{margin:0;font-size:19px;color:var(--gold)}
  .dmBig{font-family:var(--serif,inherit);font-size:26px;font-weight:600}
  .dmRow{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:7px 0;border-bottom:1px solid var(--line);font-size:14px}
  .dmRow input,.dmRow select{width:110px;height:32px;border-radius:8px;border:1px solid var(--line);background:var(--well);color:var(--ink);padding:0 8px;font-size:14px;text-align:right}
  .dmRow input[type=checkbox]{width:22px;height:22px}
  .dmPill{display:inline-block;font-size:11px;font-weight:700;border-radius:6px;padding:2px 7px}
  .dmBuy{background:rgba(38,166,154,.18);color:var(--upT)}.dmSell{background:rgba(239,83,80,.18);color:var(--dnT)}
  .dmOn{background:rgba(38,166,154,.18);color:var(--upT)}.dmOff{background:var(--well);color:var(--mute)}.dmWarn{background:rgba(245,176,65,.18);color:var(--amb)}
  .dmNote{background:rgba(217,119,87,.13);border:1px solid rgba(217,119,87,.55);border-radius:10px;padding:8px 10px;font-size:13px;line-height:1.45;margin:8px 0}
  .dmStop{border-color:rgba(239,83,80,.6)!important;color:var(--dnT)!important}
  .dmTg{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-top:6px}
  .dmTg div{background:var(--well);border-radius:9px;padding:6px 7px;font-size:11px;color:var(--mute);white-space:nowrap;overflow:hidden}
  .dmTg span{display:block}.dmTg b{font-size:13px;margin-right:2px}.dmTg i{font-style:normal;font-size:10px}
  .dmTg em{display:block;height:4px;border-radius:2px;background:rgba(255,255,255,.08);margin-top:4px;overflow:hidden}.dmTg u{display:block;height:100%;border-radius:2px}`;
  document.head.appendChild(css);

  const dlg = document.createElement('dialog');
  dlg.id = 'demoDlg';
  dlg.innerHTML = `<div class="aiWrap"><div class="aiTop"><h2>${T('Akaun Demo', 'Demo account')}</h2><button class="aiBtn" id="dmClose" type="button" aria-label="Close">✕</button></div>
    <div class="aiTabs" id="dmTabs"></div><div id="dmBody"></div></div>`;
  document.body.appendChild(dlg);
  $('dmClose').onclick = () => dlg.close();
  let tab = 'acct', resetArm = 0;

  const card = document.createElement('div');
  card.className = 'card'; card.id = 'demoCard';
  const anchor = $('infoCard');
  if (anchor) anchor.parentNode.insertBefore(card, anchor);

  function status() {
    const s = D.set, t = now();
    if (D.empty) return ['dmWarn', T('Akaun habis', 'Account empty')];
    if (!s.auto) return ['dmOff', T('Auto OFF', 'Auto OFF')];
    if (s.dayLoss > 0 && todayClosed(t).reduce((a, c) => a + c.usd, 0) <= -s.dayLoss) return ['dmWarn', T('Berhenti hari ni', 'Stopped today')];
    if (s.maxStreak > 0 && streak(t) >= s.maxStreak) return ['dmWarn', T('Berhenti hari ni', 'Stopped today')];
    if (s.newsPause && newsAt(t)) return ['dmWarn', T('Jeda: news', 'Paused: news')];
    return ['dmOn', T('Auto ON', 'Auto ON')];
  }
  function noticeHtml() {
    const n = D.notice;
    if (!n || now() - n.t > 3600) return '';
    const sd = n.side === 1 ? 'BUY' : 'SELL';
    const mom = $('spdTag') ? $('spdTag').textContent : '';
    return `<div class="dmNote">${n.kind === 'news' ? '📰 <b>' + T('News kuat', 'Strong news') + (n.news ? ' · ' + A.esc(n.news) : '') + '</b>' : '⚠️ <b>' + T('Spread besar', 'Wide spread') + (n.sp != null ? ' · ' + n.sp.toFixed(1) + ' pips' : '') + '</b>'}<br>
      ${T('Signal', 'Signal')} <b class="${n.side === 1 ? 'pos' : 'neg'}">${sd}</b>${n.grade ? ' · ' + T('gred', 'grade') + ' ' + n.grade : ''} · ${hm(n.t)} · Entry ${A.fmt(n.en)} SL ${A.fmt(n.sl)} TP ${A.fmt(n.tp)}${mom ? ' · ' + T('momentum', 'momentum') + ' ' + A.esc(mom) : ''}<br>
      <span class="aiNote">${T('Auto-trade tak masuk. Kalau nak, trade sendiri di MT5.', 'Auto-trade did not enter. Trade it yourself in MT5 if you want.')}</span></div>`;
  }
  function openRows(p) {
    if (!D.open.length) return `<p class="aiNote">${T('Tiada trade terbuka.', 'No open trades.')}</p>`;
    return `<table class="aiT"><tr><th></th><th>Lot</th><th>Entry</th><th>Pips</th><th>P/L</th></tr>` + D.open.map((tr) => {
      const pp = p != null ? pipsOf(tr, fillOut(tr.side, p)) : 0, us = usdOf(tr, pp);
      return `<tr><td><span class="dmPill ${tr.side === 1 ? 'dmBuy' : 'dmSell'}">${tr.side === 1 ? 'BUY' : 'SELL'}</span></td><td>${tr.lot.toFixed(2)}</td><td>${A.fmt(tr.en)}</td><td class="${cls(pp)}" data-dmp="${tr.id}"><b>${sgn(pp)}</b></td><td class="${cls(us)}" data-dmu="${tr.id}">${money(us)}</td></tr>
        <tr><td colspan="5" class="aiNote" style="text-align:left">${tr.h1cut ? T('Cut: H1 tutup pecah ', 'Cut: H1 closes past ') : 'SL '}${A.fmt(tr.sl)}${tr.be ? ' (BE)' : ''} · TP ${A.fmt(tr.tp)} · ${tr.setup}${tr.grade ? ' · ' + tr.grade : ''} · ${hm(tr.t)}</td></tr>`;
    }).join('') + '</table>';
  }
  // growth targets: day / week / month from the balance at the start of each period (Malaysia time)
  function targets(eq) {
    const t = now(), s = D.set;
    return [[T('Hari', 'Day'), dayStart(t), s.tDay], [T('Minggu', 'Week'), wkStart(t), s.tWeek], [T('Bulan', 'Month'), monthStart(t), s.tMonth]]
      .map(([lab, t0, tg]) => { const b0 = balAt(Math.max(t0, D.born - 1)), p = b0 > 0 ? (eq / b0 - 1) * 100 : 0; return { lab, p, tg, b0 }; });
  }
  function targetsHtml(eq) {
    return `<div class="dmTg">${targets(eq).map((x) => { const f = Math.max(0, Math.min(1, x.p / (x.tg || 1))); return `<div><span>${x.lab}</span><b class="${cls(x.p)}" data-dmtg="${x.lab}">${sgn(x.p)}%</b><i>/ ${x.tg}%</i><em><u style="width:${(f * 100).toFixed(0)}%;background:${x.p >= x.tg ? 'var(--upT)' : 'var(--gold)'}"></u></em></div>`; }).join('')}</div>`;
  }
  function ownerLine() {
    if (!window.Owner) return '';
    const o = Owner.cardLine();
    return `<p class="aiNote" style="margin:6px 0 0">🤖 ${A.esc(o.text)} · ${T('lot bulan ini', 'lot this month')} ${lotNow().toFixed(2)}${o.fresh ? ` · <a href="#" id="dmRepL" style="color:var(--gold)">${T('Laporan AI baru', 'New AI report')}</a>` : ''}</p>`;
  }
  function renderCard() {
    const p = lastPrice(), op = p != null ? openPnl(p) : 0, eq = D.bal + op, td = todayClosed(now()).reduce((a, c) => a + c.usd, 0) + op;
    const [sc, st] = status();
    card.innerHTML = `<div class="sigHead"><h3 style="margin:0">${T('Akaun Demo', 'Demo account')}</h3><span class="dmPill ${sc}">${st}</span></div>
      <div style="display:flex;align-items:baseline;gap:8px;margin:6px 0"><span class="dmBig" id="dmEq">${money(eq)}</span><span class="${cls(eq - D.set.start)}" style="font-size:13px">${sgn((eq / D.set.start - 1) * 100)}%</span></div>
      <div class="aiK"><div><b class="${cls(td)}" id="dmToday">${money(td)}</b><span>${T('Hari ni', 'Today')}</span></div><div><b>${D.open.length}</b><span>${T('Terbuka', 'Open')}</span></div><div><b>${D.closed.length}</b><span>${T('Trade', 'Trades')}</span></div></div>
      ${targetsHtml(eq)}${ownerLine()}
      ${noticeHtml()}<div id="dmOpenC" style="margin-top:6px">${D.open.length ? openRows(p) : ''}</div>
      ${D.empty ? `<p class="aiNote neg">${T('Baki demo tak cukup untuk buka lot 0.01. Tekan Setting > Reset untuk mula semula.', 'The demo balance is too low to open 0.01 lot. Go to Settings > Reset to start again.')}</p>` : ''}
      <div class="aiCardBtns" style="grid-template-columns:1fr 1fr"><button class="aiBtn pri" type="button" id="dmOpen">${T('Buka', 'Open')}</button><button class="aiBtn" type="button" id="dmJ">${T('Jurnal', 'Journal')}</button><button class="aiBtn" type="button" id="dmSet">${T('Setting', 'Settings')}</button>${D.set.auto || D.open.length ? `<button class="aiBtn dmStop" type="button" id="dmStopC">${T('Berhenti', 'Stop')}</button>` : `<button class="aiBtn" type="button" id="dmOnC">${T('Hidupkan', 'Turn on')}</button>`}</div>`;
    $('dmOpen').onclick = () => openDlg('acct'); $('dmJ').onclick = () => openDlg('jour'); $('dmSet').onclick = () => openDlg('set');
    if ($('dmRepL')) $('dmRepL').onclick = (ev) => { ev.preventDefault(); openDlg('rep'); };
    if ($('dmStopC')) $('dmStopC').onclick = stopAll;
    if ($('dmOnC')) $('dmOnC').onclick = () => { if (D.empty) { openDlg('set'); return; } D.set.auto = true; save(); render(); };
  }
  // cheap update on every price: equity, today and open pips only
  function renderLive() {
    const p = lastPrice(); if (p == null) return;
    const op = openPnl(p), eq = D.bal + op;
    if ($('dmEq')) $('dmEq').textContent = money(eq);
    const td = todayClosed(now()).reduce((a, c) => a + c.usd, 0) + op;
    if ($('dmToday')) { $('dmToday').textContent = money(td); $('dmToday').className = cls(td); }
    for (const x of targets(eq)) document.querySelectorAll('[data-dmtg="' + x.lab + '"]').forEach((el) => { el.textContent = sgn(x.p) + '%'; el.className = cls(x.p); });
    for (const tr of D.open) {
      const pp = pipsOf(tr, fillOut(tr.side, p)), us = usdOf(tr, pp);
      document.querySelectorAll('[data-dmp="' + tr.id + '"]').forEach((el) => { el.innerHTML = '<b>' + sgn(pp) + '</b>'; el.className = cls(pp); });
      document.querySelectorAll('[data-dmu="' + tr.id + '"]').forEach((el) => { el.textContent = money(us); el.className = cls(us); });
    }
    if (dlg.open && tab === 'acct' && $('dmEq2')) { $('dmEq2').textContent = money(eq); }
  }

  function equitySvg() {
    const t0 = D.born, t1 = Math.max(now(), t0 + 3600), pts = [[t0, +D.set.start]].concat(D.closed.map((c) => [c.tx, c.bal]));
    if (pts.length < 2) return `<p class="aiNote">${T('Graf keluar selepas trade pertama ditutup.', 'The chart appears after the first closed trade.')}</p>`;
    // target line: the weekly target compounded from the start
    const tgt = (t) => D.set.start * Math.pow(1 + D.set.tWeek / 100, (t - t0) / (7 * 86400));
    const vals = pts.map((p) => p[1]).concat([tgt(t1)]);
    const W = 520, H = 160, lo = Math.min(...vals), hi = Math.max(...vals), rg = hi - lo || 1;
    const X = (t) => (t - t0) / (t1 - t0) * W, Y = (v) => H - 10 - (v - lo) / rg * (H - 20);
    const d = pts.map((p, i) => (i ? 'L' : 'M') + X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1)).join(' ') + ' L' + W + ' ' + Y(pts[pts.length - 1][1]).toFixed(1);
    let tl = ''; for (let i = 0; i <= 24; i++) { const t = t0 + (t1 - t0) * i / 24; tl += (i ? 'L' : 'M') + X(t).toFixed(1) + ' ' + Y(tgt(t)).toFixed(1); }
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" style="display:block"><line x1="0" x2="${W}" y1="${Y(D.set.start)}" y2="${Y(D.set.start)}" stroke="#555" stroke-dasharray="4 4"/>
      <path d="${d} L${W} ${H} L0 ${H}Z" fill="rgba(217,119,87,.15)"/><path d="${tl}" fill="none" stroke="#4cc9b0" stroke-width="1.5" stroke-dasharray="6 4"/><path d="${d}" fill="none" stroke="#D97757" stroke-width="2.5"/>
      <text x="4" y="${Y(D.set.start) - 4}" fill="#9e9e9e" font-size="11">${money(D.set.start)}</text><text x="${W - 4}" y="14" fill="#c2c0b6" font-size="11" text-anchor="end">${money(pts[pts.length - 1][1])}</text>
      <text x="${W - 4}" y="${Math.min(H - 4, Y(tgt(t1)) + 14)}" fill="#4cc9b0" font-size="11" text-anchor="end">${T('Sasaran', 'Target')} ${D.set.tWeek}%/${T('minggu', 'wk')} ${money(tgt(t1))}</text></svg>`;
  }

  function body() {
    const p = lastPrice(), s = D.set;
    if (tab === 'acct') {
      const op = p != null ? openPnl(p) : 0, eq = D.bal + op, used = p != null ? D.open.reduce((a, tr) => a + marginOf(tr.lot, p), 0) : 0;
      const last = D.closed.slice(-12).reverse();
      const sk = D.skipped.slice(-6).reverse();
      return `<div class="aiCard"><h3>${T('Baki', 'Balance')}</h3><div class="dmBig" id="dmEq2">${money(eq)}</div>
          <div class="aiK" style="margin-top:6px"><div><b>${money(D.bal)}</b><span>${T('Baki tutup', 'Closed balance')}</span></div><div><b>${money(eq - used)}</b><span>${T('Margin bebas', 'Free margin')}</span></div><div><b class="${cls(maxDD())}">${money(maxDD())}</b><span>Max DD</span></div></div>
          <p class="aiNote">${T('Harga live XAUUSD + spread', 'Live XAUUSD price + spread')} ${A.spread != null ? (A.spread / PIP).toFixed(1) + ' pips (live)' : s.spread + ' pips'} · ${T('lot', 'lot')} ${s.lotMode === 'risk' ? s.riskPct + '% ' + T('risiko', 'risk') : lotNow().toFixed(2)} · ${T('1 pip = $0.10 bagi 0.01 lot', '1 pip = $0.10 per 0.01 lot')}${info ? '<br>' + info : ''}</p></div>
        ${noticeHtml()}
        <div class="aiCard"><h3>${T('Trade terbuka · live', 'Open trades · live')}</h3>${openRows(p)}</div>
        <div class="aiCard"><h3>${T('Sejarah trade', 'Trade history')}</h3>${last.length ? `<table class="aiT"><tr><th>${T('Masa', 'Time')}</th><th></th><th>Setup</th><th>Pips</th><th>$</th></tr>` + last.map((c) => `<tr><td>${dm(c.tx)}</td><td><span class="dmPill ${c.side === 1 ? 'dmBuy' : 'dmSell'}">${c.side === 1 ? 'BUY' : 'SELL'}</span></td><td>${c.setup}${c.grade ? ' · ' + c.grade : ''} · ${c.why}</td><td class="${cls(c.pips)}">${sgn(c.pips)}</td><td class="${cls(c.usd)}">${money(c.usd)}</td></tr>`).join('') + '</table>' : `<p class="aiNote">${T('Belum ada trade. Akaun demo masuk sendiri bila signal baru keluar.', 'No trades yet. The demo enters by itself when a new signal comes.')}</p>`}</div>
        ${sk.length ? `<div class="aiCard"><h3>${T('Signal yang dilangkau', 'Skipped signals')}</h3><table class="aiT">` + sk.map((x) => `<tr><td>${dm(x.t)}</td><td><span class="dmPill ${x.side === 1 ? 'dmBuy' : 'dmSell'}">${x.side === 1 ? 'BUY' : 'SELL'}</span></td><td style="text-align:left">${A.esc(x.why)}</td></tr>`).join('') + '</table></div>' : ''}
        <div class="aiCardBtns"><button class="aiBtn dmStop" type="button" id="dmStopD">${T('Berhenti cemas: tutup semua + auto OFF', 'Emergency stop: close all + auto OFF')}</button></div>`;
    }
    if (tab === 'rep') return window.Owner ? Owner.reportHtml() : '';
    if (tab === 'jour') {
      const all = stats(D.closed), wk = {};
      for (const c of D.closed) (wk[weekKey(c.tx)] = wk[weekKey(c.tx)] || []).push(c);
      const wks = Object.keys(wk).sort().reverse().slice(0, 8);
      const bt = backtest(), dr = stats(D.closed.filter((c) => c.mode !== 'Zone Jurnal' && c.mode !== 'Zone Fresh'));   // Zone Jurnal keeps its own record in its card
      let cmp;
      if (!bt) cmp = T('Belum ada data backtest.', 'No backtest data yet.');
      else if (dr.n < 10) cmp = T(`Perlu sekurang-kurangnya 10 trade demo untuk banding (sekarang ${dr.n}).`, `Needs at least 10 demo trades to compare (now ${dr.n}).`);
      else {
        const off = Math.abs(dr.w - bt.w) > 0.15 || Math.abs(dr.r - bt.r) > 0.3;
        cmp = off ? '⚠️ ' + T('Demo jauh berbeza dari backtest. Market mungkin dah berubah, atau setting demo lain dari indicator. Semak sebelum guna duit sebenar.', 'Demo is far from the backtest. The market may have changed, or the demo settings differ from the indicator. Check before using real money.')
          : '✓ ' + T('Demo selari dengan backtest.', 'Demo is in line with the backtest.');
      }
      return `<div class="aiK" style="margin-bottom:8px"><div><b>${all.n}</b><span>Trade</span></div><div><b>${(all.w * 100).toFixed(0)}%</b><span>Win</span></div><div><b class="${cls(all.pips)}">${sgn(all.pips, 0)}</b><span>Pips</span></div><div><b class="${cls(all.usd)}">${money(all.usd)}</b><span>Net</span></div><div><b class="neg">${money(maxDD())}</b><span>Max DD</span></div></div>
        <div class="aiCard"><h3>${T('Equity', 'Equity')}</h3>${equitySvg()}</div>
        ${modeTable()}
        <div class="aiCard"><h3>${T('Ikut minggu (waktu Malaysia)', 'By week (Malaysia time)')}</h3>${wks.length ? `<table class="aiT"><tr><th>${T('Minggu', 'Week')}</th><th>Trade</th><th>Win</th><th>Pips</th><th>$</th></tr>` + wks.map((k) => { const x = stats(wk[k]); return `<tr><td>${k.slice(5)}</td><td>${x.n}</td><td>${(x.w * 100).toFixed(0)}%</td><td class="${cls(x.pips)}">${sgn(x.pips, 0)}</td><td class="${cls(x.usd)}">${money(x.usd)}</td></tr>`; }).join('') + '</table>' : `<p class="aiNote">-</p>`}</div>
        ${s.lnS || s.lnI || s.lnW ? `<div class="aiCard"><h3>${T('Demo vs backtest', 'Demo vs backtest')}</h3><table class="aiT"><tr><th></th><th>Trade</th><th>Win</th><th>R/trade</th></tr>
          <tr><td>Demo (SnR)</td><td>${dr.n}</td><td>${(dr.w * 100).toFixed(0)}%</td><td class="${cls(dr.r)}">${sgn(dr.r, 2)}</td></tr>
          ${bt ? `<tr><td>Backtest (${A.S.tf})</td><td>${bt.n}</td><td>${(bt.w * 100).toFixed(0)}%</td><td class="${cls(bt.r)}">${sgn(bt.r, 2)}</td></tr>` : ''}</table><p class="aiP">${cmp}</p>
          <p class="aiNote">${T('Backtest guna exit indicator (TP1 + spread). Demo guna TP1, SL dan breakeven dari setting demo.', 'The backtest uses the indicator exit (TP1 + spread). The demo uses TP1, SL and breakeven from the demo settings.')}</p></div>` : ''}
        <div class="aiCardBtns"><button class="aiBtn pri" type="button" id="dmCsv">${T('Muat turun CSV', 'Download CSV')}</button><button class="aiBtn" type="button" id="dmCsvC">${T('Salin CSV', 'Copy CSV')}</button></div>`;
    }
    // settings
    const num = (k, step, lab, suf) => `<div class="dmRow"><span>${lab}</span><span><input type="number" inputmode="decimal" step="${step}" data-k="${k}" value="${s[k]}">${suf ? ' ' + suf : ''}</span></div>`;
    const chk = (k, lab) => `<div class="dmRow"><span>${lab}</span><input type="checkbox" data-k="${k}" ${s[k] ? 'checked' : ''}></div>`;
    const sel = (k, lab, opts) => `<div class="dmRow"><span>${lab}</span><select data-k="${k}">${opts.map((o) => `<option value="${o[0]}" ${String(s[k]) === String(o[0]) ? 'selected' : ''}>${o[1]}</option>`).join('')}</select></div>`;
    const riskAt = s.lotMode !== 'risk' ? lotNow() * PPL * 55 : null;
    return `<div class="aiCard"><h3>${T('Akaun', 'Account')}</h3>
        ${num('start', 10, T('Modal permulaan ($)', 'Starting balance ($)'))}${num('lev', 50, 'Leverage 1:')}${num('spread', 0.5, T('Spread (bila live tiada)', 'Spread (when no live spread)'), 'pips')}
        <div class="dmRow"><span>${T('Reset akaun ke modal permulaan', 'Reset account to starting balance')}</span><button class="aiBtn" type="button" id="dmReset">${resetArm ? T('Tekan sekali lagi', 'Tap again') : 'Reset'}</button></div></div>
      <div class="aiCard"><h3>${T('Saiz lot', 'Lot size')}</h3>
        ${sel('lotMode', T('Cara', 'Mode'), [['eom', T('0.01 / $100 awal bulan', '0.01 per $100 at month start')], ['fixed', T('Lot tetap', 'Fixed lot')], ['risk', T('% risiko', '% risk')]])}
        ${s.lotMode === 'fixed' ? num('lot', 0.01, T('Lot setiap trade', 'Lot per trade')) : s.lotMode === 'risk' ? num('riskPct', 0.5, T('Risiko setiap trade', 'Risk per trade'), '%') : `<div class="dmRow"><span>${T('Lot bulan ini', 'Lot this month')}</span><b>${lotNow().toFixed(2)}</b></div>`}
        ${num('maxLot', 0.01, T('Lot maksimum', 'Max lot'))}
        ${s.lnF ? `<p class="aiNote">${T(`Zone Fresh: cut loss tunggu H1 tutup. Ujian 2025-26 dengan lot ${lotNow().toFixed(2)}: purata cut ~$${(lotNow() * PPL * zCut()[0]).toFixed(0)}, paling teruk ~$${(lotNow() * PPL * zCut()[1]).toFixed(0)}. Satu cut boleh lepas had rugi sehari; had itu hanya menghalang entry baru hari tu.`, `Zone Fresh: the cut loss waits for the H1 close. 2025-26 test at ${lotNow().toFixed(2)} lot: average cut ~$${(lotNow() * PPL * zCut()[0]).toFixed(0)}, worst ~$${(lotNow() * PPL * zCut()[1]).toFixed(0)}. One cut can pass the daily loss limit; the limit only stops new entries that day.`)}</p>` : ''}
        <p class="aiNote">${s.lnF && !(s.lnS || s.lnI || s.lnW || s.lnZ) && riskAt != null ? T('Lot naik hanya bila baki akhir bulan naik. AI tak boleh ubah lot.', 'Lot only rises when the end-of-month balance rises. The AI cannot change the lot.') : riskAt != null ? (T(`Dengan lot ${lotNow().toFixed(2)}, SL biasa ~55 pips = rugi ~$${riskAt.toFixed(2)} setiap loss (${(riskAt / Math.max(1, D.bal) * 100).toFixed(1)}% baki).`, `With ${lotNow().toFixed(2)} lot, a usual ~55 pip SL = ~$${riskAt.toFixed(2)} per loss (${(riskAt / Math.max(1, D.bal) * 100).toFixed(1)}% of the balance).`) + (s.lotMode === 'eom' ? ' ' + T('Lot naik hanya bila baki akhir bulan naik. AI tak boleh ubah lot.', 'Lot only rises when the end-of-month balance rises. The AI cannot change the lot.') : '')) : T('Lot dikira dari baki dan jarak SL, minimum 0.01. Dengan modal kecil, risiko sebenar boleh lebih tinggi dari peratus ini.', 'Lot is worked out from the balance and SL distance, minimum 0.01. With a small balance the real risk can be higher than this percent.')}</p></div>
      <div class="aiCard"><h3>${T('Sasaran', 'Targets')}</h3>${num('tDay', 1, T('Sehari', 'Per day'), '%')}${num('tWeek', 1, T('Seminggu', 'Per week'), '%')}${num('tMonth', 5, T('Sebulan', 'Per month'), '%')}
        <p class="aiNote">${T('Capai sasaran hari pun AI terus trade. Kalau hari tak capai, minggu mesti lulus. Minggu gagal: AI belajar semula.', 'The AI keeps trading after the day target. If a day misses, the week must pass. A failed week makes the AI learn again.')}</p></div>
      <div class="aiCard"><h3>${T('Setup yang demo ikut', 'Setups the demo follows')}</h3>${chk('lnF', 'Zone Fresh')}<p class="aiNote">${T('Setup lama di bawah ditutup sejak v41. Boleh hidupkan balik bila-bila.', 'The older setups below are off since v41. You can switch them back on any time.')}</p>${chk('lnS', 'Scalping M5 · max 2')}${chk('lnI', 'Intraday M15 · max 1')}${chk('lnW', 'Swing H1 · max 1')}${chk('lnZ', 'Zone Jurnal M5 · max 1')}${s.lnZ ? sel('zMin', T('Zone Jurnal: zone bertindih minimum', 'Zone Jurnal: minimum overlap'), [['1', '1/3'], ['2', '2/3'], ['3', '3/3']]) : ''}
        <p class="aiNote">${T('Semua mode jalan di belakang, tak kira chart apa dibuka. Swing cuma jadi panduan arah sehingga baki $300.', 'All modes run in the background whatever chart is open. Swing only guides direction until the balance is $300.')}${s.lnZ ? ' ' + T('Zone Jurnal: TP sama jauh dengan SL, tiada breakeven (sama macam ujian). SL dia besar, jadi satu loss boleh capai had rugi sehari.', 'Zone Jurnal: TP as far as SL, no breakeven (same as in the test). Its SL is wide, so one loss can reach the daily loss limit.') : ''}</p></div>
      <div class="aiCard"><h3>${T('Bila nak trade', 'When to trade')}</h3>
        ${chk('auto', 'Auto-trade')}${sel('minGrade', T('Gred AI minimum', 'Minimum AI grade'), [['Any', T('Semua', 'Any')], ['C', 'C'], ['B', 'B'], ['A', 'A']])}
        ${chk('aiSetups', T('Ambil setup AI ◆ (live)', 'Take AI ◆ setups (live)'))}
        ${num('maxOpen', 1, T('Trade terbuka maksimum', 'Max open trades'))}${num('dayLoss', 1, T('Had rugi sehari ($, 0 = tiada)', 'Daily loss limit ($, 0 = none)'))}${num('maxStreak', 1, T('Berhenti lepas loss berturut (0 = tiada)', 'Stop after losses in a row (0 = none)'))}
        ${chk('newsPause', T('Masa news kuat: jeda + notice sahaja', 'Strong news: pause + notice only'))}${num('spreadMax', 0.5, T('Spread maksimum (live)', 'Max spread (live)'), 'pips')}${num('be', 5, T('Breakeven bila untung (0 = tiada)', 'Breakeven at profit (0 = off)'), 'pips')}</div>
      <p class="aiNote">${T('Gred AI cuma ada selepas AI Lab belajar. Sebelum itu semua signal dikira.', 'AI grades exist only after the AI Lab has learned. Before that every signal counts.')}</p>`;
  }
  function bind() {
    document.querySelectorAll('#dmTabs button').forEach((b) => { b.onclick = () => { tab = b.dataset.t; resetArm = 0; render(); }; });
    if ($('dmStopD')) $('dmStopD').onclick = stopAll;
    if ($('dmCsv')) $('dmCsv').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv()], { type: 'text/csv' })); a.download = 'demo-journal.csv'; document.body.appendChild(a); a.click(); a.remove(); };
    if ($('dmCsvC')) $('dmCsvC').onclick = () => { navigator.clipboard && navigator.clipboard.writeText(csv()).then(() => { $('dmCsvC').textContent = '✓'; }); };
    document.querySelectorAll('#dmBody [data-k]').forEach((el) => {
      el.onchange = () => {
        const k = el.dataset.k;
        let v = el.type === 'checkbox' ? el.checked : el.tagName === 'SELECT' ? el.value : +el.value;
        if (typeof v === 'number' && (!isFinite(v) || v < 0)) v = DEF[k];
        if (k === 'lot' || k === 'maxLot') v = Math.max(0.01, Math.round(v * 100) / 100);
        if (k === 'start') v = Math.max(10, v);
        D.set[k] = v;
        if (k === 'start' && !D.closed.length && !D.open.length) D.bal = v;
        save(); render();
      };
    });
    if ($('dmReset')) $('dmReset').onclick = () => {
      if (!resetArm) { resetArm = 1; render(); return; }
      D = blank(Object.assign({}, D.set, { auto: true })); resetArm = 0; save(); render(); A.redraw();
    };
  }
  function render() {
    renderCard();
    if (!dlg.open) return;
    $('dmTabs').innerHTML = [['acct', T('Akaun', 'Account')], ['jour', T('Jurnal', 'Journal')], ['rep', T('Laporan AI', 'AI report')], ['set', T('Setting', 'Settings')]].map(([k, l]) => `<button type="button" data-t="${k}" class="${tab === k ? 'on' : ''}">${l}</button>`).join('');
    $('dmBody').innerHTML = body();
    bind();
    if (tab === 'rep' && window.Owner) Owner.bind(() => { if (dlg.open && tab === 'rep') render(); else renderCard(); });
  }
  function openDlg(t) { if (t) tab = t; render(); if (!dlg.open) dlg.showModal(); render(); }

  // ---------- chart: entry/exit marks with pips ----------
  function draw(g) {
    const { ctx, X, Y, right, tag } = g, tf = A.S.tf;
    const p = lastPrice();
    const list = D.closed.slice(-60);
    const short = (m) => ({ Scalping: 'Scalp', Intraday: 'Intra', Swing: 'Swing', 'Zone Jurnal': 'Zone', 'Zone Fresh': 'Demo' })[m] || 'Demo';
    ctx.save();
    for (const c of list) {
      const x0 = X(c.t), x1 = X(c.tx), y0 = Y(c.en), y1 = Y(c.ex);
      if (x0 == null || x1 == null || y0 == null || y1 == null || x1 < -30 || x0 > right + 30) continue;
      const col = c.usd >= 0 ? '#4cc9b0' : '#ff8a87';
      ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = '#D97757'; ctx.beginPath(); ctx.arc(x0, y0, 3.5, 0, 7); ctx.fill();
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x1, y1, 3.5, 0, 7); ctx.fill();
      tag(x1, y1 + (c.side === 1 ? (c.usd >= 0 ? -12 : 12) : (c.usd >= 0 ? 12 : -12)), short(c.mode) + ' ' + sgn(c.pips, 0) + 'p', col, '#111', null);
    }
    for (const tr of D.open) {
      const x0 = X(tr.t), y0 = Y(tr.en); if (x0 == null || y0 == null) continue;
      const pp = p != null ? pipsOf(tr, fillOut(tr.side, p)) : 0, col = pp >= 0 ? '#4cc9b0' : '#ff8a87';
      ctx.fillStyle = '#D97757'; ctx.beginPath(); ctx.arc(x0, y0, 4, 0, 7); ctx.fill();
      const ln = (pr, c2) => { const yy = Y(pr); if (yy == null) return; ctx.strokeStyle = c2; ctx.lineWidth = 1; ctx.setLineDash([2, 4]); ctx.beginPath(); ctx.moveTo(x0, yy); ctx.lineTo(right, yy); ctx.stroke(); ctx.setLineDash([]); };
      ln(tr.en, 'rgba(217,119,87,.8)'); if (!tr.h1cut) ln(tr.sl, 'rgba(255,138,135,.6)'); ln(tr.tp, 'rgba(76,201,176,.6)');
      tag(Math.min(right - 60, Math.max(x0 + 40, 40)), y0 + (tr.side === 1 ? 14 : -14), short(tr.mode) + ' ' + (tr.side === 1 ? 'BUY' : 'SELL') + ' ' + tr.lot.toFixed(2) + ' ' + sgn(pp, 1) + 'p', col, '#111', null);
    }
    ctx.restore();
  }

  window.Demo = {
    onCompute() { run(true); },
    onPrice,
    draw,
    open: openDlg,
    get state() { return D; },
    save() { save(); render(); },
    balAt, lotNow,
    _run: run,
  };
  renderCard();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(() => run(true), 1500); });
  setInterval(() => { if (!document.hidden) run(true); }, 30e3);
})();
