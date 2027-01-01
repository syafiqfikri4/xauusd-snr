// AI Entry Lab for the SnR Gold monitor.
// Studies every SnR Gold v10.1 setup on about 2 months of candles, watches how price moved after each one,
// tests several entry methods (a method is only adopted if it also wins on the newest quarter of setups it did not learn from),
// plans entries for new setups from the most similar past setups, and builds picture/video lessons.
// Everything runs on the device. Education only, not financial advice.
(function () {
  'use strict';
  const A = window.APP;
  if (!A || !window.SnR) return;
  const $ = (id) => document.getElementById(id);
  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  };
  let lang = LS.get('snr.aiLang', 'ms');
  const t = (ms, en) => (lang === 'ms' ? ms : en);
  // one study per chart timeframe + mode + price source, so switching TF keeps the other studies
  // v42: with SnR Gold off, the whole AI Lab studies Zone Fresh (always on M5 candles)
  const zf = () => !A.S.snrOn && !!window.ZF;
  const view = () => (zf() ? ZF.view : A.res ? { B: A.view, atr: A.res.atr, signals: A.res.signals, closed: A.res.closed } : null);
  const skey = () => zf() ? 'zf|' + ZF.opt.tp + (ZF.opt.after ? 'b' : '') + '|' + (A.demo ? 'demo' : A.S.src) : A.S.tf + '|' + A.S.mode + '|' + (A.demo ? 'demo' : A.S.src);
  let studies = LS.get('snr.aiStudies', {});
  const oldStudy = LS.get('snr.aiStudy', null);
  if (oldStudy && !Object.keys(studies).length) studies[oldStudy.tf + '|' + oldStudy.mode + '|' + (A.demo ? 'demo' : A.S.src)] = oldStudy;
  let study = studies[skey()] || null;
  const fits = () => !!study && (zf() ? !!study.zf : study.tf === A.S.tf && study.mode === A.S.mode);
  const lk = () => (zf() ? 'snr.zf' : 'snr.ai');       // log and updates are kept apart for the two setups
  let shownFor = lk();
  function pickStudy() { if (shownFor !== lk()) { shownFor = lk(); log = LS.get(lk() + 'Log', []); feed = LS.get(lk() + 'Feed', []); extraLesson = null; } study = studies[skey()] || null; if (window.AINews) AINews.setStudy(study && study.news); return study; }
  function saveStudy() {
    studies[skey()] = study;
    const keys = Object.keys(studies).sort((a, b) => studies[b].at - studies[a].at);
    for (const k of keys.slice(4)) delete studies[k];
    LS.set('snr.aiStudies', studies);
    try { localStorage.removeItem('snr.aiStudy'); } catch (e) {}
  }
  let log = LS.get(lk() + 'Log', []);
  let learning = false, learnErr = '';
  let tab = 'learn';
  const warned = new Set();
  const esc = A.esc, fmt = A.fmt;
  const pct = (x) => Math.round(x * 100) + '%';
  const themeVar = (v, d) => (getComputedStyle(document.documentElement).getPropertyValue(v) || '').trim() || d;
  const sR = (r) => (r >= 0 ? '+' : '') + r.toFixed(2) + 'R';
  const rv = (x) => (zf() ? (x >= 0 ? '+' : '') + Math.round(x) + ' pips' : sR(x));
  const mytDate = (ms) => { const d = new Date(ms + 8 * 3600e3); return d.getUTCDate() + '/' + (d.getUTCMonth() + 1) + ' ' + String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0'); };

  // gold is closed at the weekend; PAXG keeps trading thinly, so those candles are left out of the study
  function weekend(ts) {
    const d = new Date((ts + 8 * 3600) * 1000), dw = d.getUTCDay(), h = d.getUTCHours();
    return dw === 0 || (dw === 6 && h >= 6) || (dw === 1 && h < 6);
  }
  const isPaxg = () => !A.demo && A.S.src === 'binance';

  // ---------- the study ----------
  const METHODS = [
    { id: 'close', ms: 'Masuk masa signal close', en: 'Enter at signal close' },
    { id: 'confirm', ms: 'Tunggu 1 candle confirm', en: 'Wait 1 confirm candle' },
    { id: 'deeper', ms: 'Limit 0.3 ATR lebih dalam', en: 'Limit 0.3 ATR deeper' },
    { id: 'mid', ms: 'Limit di tengah zone', en: 'Limit at zone middle' },
    { id: 'wide', ms: 'Masuk close, SL 0.3 ATR lebih jauh', en: 'Enter at close, SL 0.3 ATR wider' },
    { id: 'early', ms: 'Masuk close, keluar awal jika candle 1 lawan', en: 'Enter at close, exit early if candle 1 goes against' },
  ];
  const mName = (id) => { if (id === 'touch') return t('Sentuhan pertama zone M5', 'First touch of the M5 zone'); const m = METHODS.find((x) => x.id === id); return m ? t(m.ms, m.en) : id; };

  // one trade, TP = 1R. Returns R after spread, or null when there are not enough bars yet
  function trade(B, i0, side, en, sl, spread) {
    const risk = Math.abs(en - sl);
    if (!(risk > 0)) return undefined;
    if (i0 + 40 > B.length) return null;
    const tp = en + side * risk, cost = spread / risk;
    for (let k = i0; k < i0 + 40; k++) {
      const b = B[k];
      if (side === 1 ? b.l <= sl : b.h >= sl) return -1 - cost;
      if (side === 1 ? b.h >= tp : b.l <= tp) return 1 - cost;
    }
    return (B[i0 + 39].c - en) * side / risk - cost;
  }
  // undefined = this method takes no trade on this setup
  function runMethod(id, B, atr, s, spread) {
    const i = s.i, a = atr[i], side = s.side, c = B[i].c;
    if (i + 42 >= B.length) return null;
    if (id === 'close') return trade(B, i + 1, side, c, s.sl, spread);
    if (id === 'wide') return trade(B, i + 1, side, c, s.sl - side * 0.3 * a, spread);
    if (id === 'confirm') {
      const c1 = B[i + 1];
      if ((c1.c - c) * side <= 0) return undefined;
      return trade(B, i + 2, side, c1.c, s.sl, spread);
    }
    if (id === 'early') {
      const b1 = B[i + 1], r = Math.abs(c - s.sl);
      if (!(r > 0)) return undefined;
      if (side === 1 ? b1.l <= s.sl : b1.h >= s.sl) return -1 - spread / r;
      if (side === 1 ? b1.h >= c + r : b1.l <= c - r) return 1 - spread / r;
      if ((b1.c - c) * side < 0) return (b1.c - c) * side / r - spread / r;
      return trade(B, i + 2, side, c, s.sl, spread);
    }
    // limit orders: deeper than the close, valid 6 bars
    let L = id === 'deeper' ? c - side * 0.3 * a : (s.zoneLo + s.zoneHi) / 2;
    if ((L - c) * side >= 0) return trade(B, i + 1, side, c, s.sl, spread); // close is already at or past the level
    if ((L - s.sl) * side <= 0.15 * a) return undefined;
    for (let k = i + 1; k <= i + 6; k++) {
      const b = B[k];
      if (side === 1 ? b.l <= L : b.h >= L) {
        if (side === 1 ? b.l <= s.sl : b.h >= s.sl) return -1 - spread / Math.abs(L - s.sl);
        return trade(B, k + 1, side, L, s.sl, spread);
      }
    }
    return undefined;
  }

  function features(B, atr, s, cx) {
    const i = s.i, b = B[i], a = atr[i] || 1e-9, rng = b.h - b.l || 1e-9;
    const x = cx && cx[i];
    const mom = i >= 3 ? (b.c - B[i - 3].c) * s.side / a : 0;
    const wick = s.side === 1 ? (Math.min(b.o, b.c) - b.l) / rng : (b.h - Math.max(b.o, b.c)) / rng;
    const h = new Date((b.t + 8 * 3600) * 1000).getUTCHours();
    const sess = h >= 7 && h < 15 ? 'Asia' : h >= 15 && h < 20 ? 'London' : h >= 20 || h < 2 ? 'New York' : 'Late';
    const f = { side: s.side, zone: s.zoneTf, fresh: !!s.fresh, emaOk: !(s.why || []).includes('against EMA50'), lvl: s.lvl, mom: +mom.toFixed(2), wick: +wick.toFixed(2), sess };
    if (x) {
      // top-down: D1 / H4 / H1 trend relative to the trade, and how many agree (+3 all with you, -3 all against)
      const rel = (v) => (v === s.side ? 'with' : v === -s.side ? 'against' : 'flat');
      f.d1 = rel(x.d); f.h4 = rel(x.h4); f.h1 = rel(x.h1);
      f.align = [x.d, x.h4, x.h1].reduce((acc, v) => acc + (v === s.side) - (v === -s.side), 0);
    }
    return f;
  }
  // the move: does price go 1.5 ATR our way before 1.5 ATR against (within 30 bars)?
  function outcome(B, atr, s) {
    const i = s.i, a = atr[i], side = s.side, c = s.zf ? s.en : B[i].c;
    if (i + 31 >= B.length) return null;
    let mae = 0, good = false;
    for (let k = i + 1; k <= i + 30; k++) {
      const b = B[k];
      const adv = side === 1 ? c - b.l : b.h - c, fav = side === 1 ? b.h - c : c - b.l;
      mae = Math.max(mae, adv);
      if (fav >= 1.5 * a) { good = true; break; }
      if (mae >= 1.5 * a) break;
    }
    const path = [];
    for (let k = i; k <= i + 20; k++) path.push(+((B[k].c - c) * side / a).toFixed(2));
    return { good, dip: +(mae / a).toFixed(2), path, c1: (B[i + 1].c - B[i].c) * side > 0 };
  }
  const median = (arr) => { if (!arr.length) return 0; const v = arr.slice().sort((x, y) => x - y); return v[v.length >> 1]; };

  async function fetchHistory() {
    const S = A.S, tf = S.tf, sec = SnR.TF_SEC[tf];
    const n = Math.max(1500, Math.min(20000, Math.ceil(60 * 86400 / sec)));
    let B = (await A.get(tf, n)).filter((b) => b.done !== false);
    const span = B[B.length - 1].t - B[0].t, htf = {};
    for (const tf2 of A.htfNeeded()) {
      const cnt = Math.min(20000, Math.ceil(span / SnR.TF_SEC[tf2]) + 60);
      htf[tf2] = (await A.get(tf2, cnt)).filter((b) => b.done !== false);
    }
    if (isPaxg()) { B = B.filter((b) => !weekend(b.t)); for (const k in htf) htf[k] = htf[k].filter((b) => !weekend(b.t)); }
    while (ctxBusy) await new Promise((r) => setTimeout(r, 200));
    await refreshCtx(true);
    return { B, htf };
  }

  // ---------- top-down context (D1 / H4 / H1, plus M15 / M5 for the TF map) ----------
  let ctxBars = null, ctxAt = 0, mapBars = {}, lcx = null, lcxKey = '', ctxBusy = false;
  const mergeBars = (a, b) => { const m = new Map(); for (const x of a || []) m.set(x.t, x); for (const x of b || []) m.set(x.t, x); return [...m.values()].sort((p, q) => p.t - q.t); };
  // full = long history for a study (D1 400 days, H4 1 year, H1 6 months); otherwise a short refresh
  async function refreshCtx(full) {
    if (!window.AIContext || ctxBusy) return;
    ctxBusy = true;
    try {
      const want = full ? { D: 400, H4: 2200, H1: 4400 } : { D: ctxBars ? 5 : 400, H4: 300, H1: 300 };
      const next = Object.assign({}, ctxBars || {});
      for (const tf in want) {
        try {
          let b = (await A.get(tf, want[tf])).filter((x) => x.done !== false);
          if (isPaxg()) b = b.filter((x) => !weekend(x.t));
          next[tf] = full ? b : mergeBars(next[tf], b);
        } catch (e) { /* this price source may not have this timeframe */ }
      }
      for (const tf of ['M15', 'M5']) {
        try { let b = (await A.get(tf, tf === 'M5' ? 1000 : 400)).filter((x) => x.done !== false); if (isPaxg()) b = b.filter((x) => !weekend(x.t)); mapBars[tf] = b; } catch (e) {}
      }
      ctxBars = next; ctxAt = Date.now();
    } finally { ctxBusy = false; }
  }
  function liveCx() {
    const Z = zf(), B = Z ? (ZF.view ? ZF.view.B : []) : A.closedBars, tf = Z ? 'M5' : A.S.tf;
    if (!ctxBars || !B.length || !window.AIContext) return null;
    const key = B.length + ':' + B[B.length - 1].t + ':' + ctxAt + ':' + tf + Z;
    if (key !== lcxKey) { lcx = AIContext.build(B, tf, ctxBars); lcxKey = key; }
    return lcx;
  }
  function tfMap() {
    if (!ctxBars || !window.AIContext) return null;
    return AIContext.snapshot({ D: ctxBars.D, H4: ctxBars.H4, H1: ctxBars.H1, M15: mapBars.M15, M5: mapBars.M5 });
  }

  async function learn(manual) {
    if (learning || A.replay) return;
    learning = true; learnErr = ''; render();
    try {
      const Z = zf(), S = A.S, tf = Z ? 'M5' : S.tf, items = [], ME = Z ? [{ id: 'touch' }] : METHODS;
      let B, r, cx = null; const spread = +S.spreadUsd || 0;
      if (Z) {
        B = (await A.get('M5', 20000)).filter((b) => b.done !== false);
        while (ctxBusy) await new Promise((f) => setTimeout(f, 200));
        await refreshCtx(true);
        r = ZoneCore.signals(B, ZoneCore.run(B, ZF.opt), ZF.opt.tp);
      } else {
        const h = await fetchHistory(); B = h.B;
        r = SnR.run(B, S.tf, h.htf, Object.assign({}, A.engSettings(), { showRisk: 2, rec: true }));
      }
      const atr = r.atr;
      if (ctxBars && window.AIContext) cx = AIContext.build(B, tf, ctxBars);
      for (const s of r.signals) {
        const o = outcome(B, atr, s);
        if (!o) continue;
        const R = {};
        if (Z) { if (!s.result) continue; R.close = R.touch = s.result.r - (window.Demo ? Demo.state.set.spread || 3 : 3); }   // pips after spread
        else for (const m of METHODS) { const v = runMethod(m.id, B, atr, s, spread); if (v != null) R[m.id] = +v.toFixed(3); }
        if (R.close == null) continue;
        items.push({ t: s.t, i: s.i, f: features(B, atr, s, cx), good: o.good, dip: o.dip, path: o.path, c1: o.c1, R, atrPips: atr[s.i] / 0.1, s: { sl: s.sl, zl: s.zoneLo, zh: s.zoneHi, en: Z ? s.en : B[s.i].c, tp: Z ? s.tp1 : null, zf: Z } });
      }
      if (items.length < (Z ? 8 : 20)) throw new Error(t('Setup terlalu sedikit untuk dikaji (' + items.length + ').', 'Too few setups to study (' + items.length + ').'));
      const days = new Set(items.map((x) => Math.floor((x.t + 8 * 3600) / 86400))).size;
      const tradingDays = new Set(B.map((b) => Math.floor((b.t + 8 * 3600) / 86400))).size;
      // entry methods: learn on the older 75%, check on the newest 25% (unseen)
      const cut = Math.floor(items.length * 0.75);
      const stat = (list, id) => { const v = list.map((x) => x.R[id]).filter((x) => x !== undefined && x !== null); const n = v.length; return { n, w: n ? v.filter((x) => x > 0).length / n : 0, r: n ? v.reduce((a, b) => a + b, 0) / n : 0 }; };
      const meth = ME.map((m) => ({ id: m.id, all: stat(items, m.id), train: stat(items.slice(0, cut), m.id), test: stat(items.slice(cut), m.id) }));
      const base = meth[0];
      let best = base;
      for (const m of meth) if (m.train.n >= 20 && m.test.n >= 8 && m.train.r > best.train.r) best = m;
      const adopted = best !== base && best.train.r > base.train.r + 0.02 && best.test.r > base.test.r ? best.id : base.id;
      // conditions (move quality)
      const good = items.filter((x) => x.good), bad = items.filter((x) => !x.good);
      const rate = (l) => (l.length ? l.filter((x) => x.good).length / l.length : 0);
      const c1w = items.filter((x) => x.c1), c1a = items.filter((x) => !x.c1);
      const groups = {
        sess: ['Asia', 'London', 'New York', 'Late'], zone: [...new Set(items.map((x) => x.f.zone))], fresh: [true, false], emaOk: [true, false], mom: ['with', 'flat', 'against'],
      };
      if (cx) { groups.d1 = ['with', 'flat', 'against']; groups.h4 = ['with', 'flat', 'against']; groups.h1 = ['with', 'flat', 'against']; groups.align = [3, 2, 1, 0, -1, -2, -3]; }
      const momB = (x) => (x.f.mom > 0.5 ? 'with' : x.f.mom < -0.5 ? 'against' : 'flat');
      const cond = {};
      for (const k in groups) cond[k] = groups[k].map((v) => { const l = items.filter((x) => (k === 'mom' ? momB(x) : x.f[k]) === v); return { v, n: l.length, g: rate(l), r: stat(l, 'close').r }; }).filter((x) => x.n > 0);
      const mid = (k) => Array.from({ length: 21 }, (_, j) => +median(k.map((x) => x.path[j])).toFixed(2));
      study = {
        at: Date.now(), zf: Z, tf, mode: S.mode, src: A.srcName, n: items.length, days, tradingDays, from: B[0].t, to: B[B.length - 1].t,
        goodRate: rate(items), c1w: { n: c1w.length, g: rate(c1w) }, c1a: { n: c1a.length, g: rate(c1a) },
        dip03: good.length ? good.filter((x) => x.dip >= 0.3).length / good.length : 0, atrPips: median(items.map((x) => x.atrPips)),
        pathG: mid(good), pathB: mid(bad), nG: good.length, nB: bad.length,
        meth, adopted, cond, cut,
        items: items.map((x) => ({ t: x.t, f: x.f, good: x.good, c1: x.c1, p: x.path.slice(0, 13), r: x.R.close, rm: x.R[adopted] === undefined ? null : x.R[adopted] })),
        lessons: makeLessons(B, atr, items),
      };
      // learning log
      const prev = log[0];
      const note = [];
      if (prev && prev.adopted !== adopted) note.push(t('Tukar cara entry ke: ', 'Switched entry to: ') + mName(adopted));
      if (prev && study.n !== prev.n) note.push((study.n - prev.n >= 0 ? '+' : '') + (study.n - prev.n) + t(' setup berbanding kajian lepas', ' setups vs last study'));
      if (!prev) note.push(t('Kajian pertama', 'First study'));
      for (const m of meth) if (m.id !== adopted && m.id !== 'close' && m.test.n >= 8 && m.test.r < base.test.r) { note.push(t('Uji "', 'Tested "') + mName(m.id) + t('": lebih teruk, tak guna', '": worse, not used')); break; }
      log.unshift({ at: study.at, n: study.n, adopted, baseR: base.all.r, bestR: meth.find((m) => m.id === adopted).all.r, note: note.join(' · ') });
      log = log.slice(0, 30);
      LS.set(lk() + 'Log', log);
      if (window.AINews) { try { study.news = AINews.study(B, atr, items, SnR.TF_SEC[tf]); } catch (e) { study.news = null; } AINews.setStudy(study.news); }
      saveStudy();
      if (Z && window.ZoneAI) ZoneAI.tick(); else if (window.AIC) window.AIC.afterLearn({ B, r, spread, study, cx });
      setTimeout(() => explainNew(true), 0);
      addFeed(() => t(`Siap belajar ${study.n} setup (${study.tradingDays} hari). Entry terbaik: ${mName(adopted)}. Candle 1 ikut arah: ${pct(study.c1w.g)} menjadi, lawan arah: ${pct(study.c1a.g)}.`, `Studied ${study.n} setups (${study.tradingDays} days). Best entry: ${mName(adopted)}. Candle 1 with you: ${pct(study.c1w.g)} worked, against: ${pct(study.c1a.g)}.`), 'learn');
    } catch (e) {
      learnErr = (e && e.message) || String(e);
    } finally {
      learning = false; render(); renderCard();
    }
  }

  function makeLessons(B, atr, items) {
    const recent = items.slice(-Math.max(40, Math.floor(items.length / 4)));
    const pick = (fn) => { for (let k = recent.length - 1; k >= 0; k--) if (fn(recent[k])) return recent[k]; for (let k = items.length - 1; k >= 0; k--) if (fn(items[k])) return items[k]; return null; };
    const g = pick((x) => x.good && x.c1 && x.R.close > 0.5);
    const b = pick((x) => !x.good && !x.c1 && x.R.close < 0);
    const pack = (x, kind) => {
      if (!x) return null;
      const i0 = Math.max(0, x.i - 30), bars = B.slice(i0, x.i + 25).map((b) => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c }));
      const c = x.s.en, side = x.f.side, r = Math.abs(c - x.s.sl);
      return { zf: x.s.zf, kind, t: x.t, side, zone: x.f.zone, si: x.i - i0, bars, en: c, sl: x.s.sl, tp: x.s.tp || c + side * r, zl: x.s.zl, zh: x.s.zh, R: x.R.close };
    };
    return [pack(g, 'good'), pack(b, 'bad')].filter(Boolean);
  }

  // ---------- similar past setups, grades ----------
  function similar(f) {
    const cand = study.items.filter((x) => x.f.side === f.side);
    const dist = (x) => Math.abs(x.f.mom - f.mom) + Math.abs(x.f.wick - f.wick) * 2 + (x.f.zone !== f.zone) + 0.7 * (x.f.fresh !== f.fresh) + 0.7 * (x.f.sess !== f.sess) + 0.7 * (x.f.emaOk !== f.emaOk) + 0.3 * Math.abs(x.f.lvl - f.lvl) + (x.f.align != null && f.align != null ? 0.25 * Math.abs(x.f.align - f.align) : 0);
    return cand.map((x) => ({ x, d: dist(x) })).sort((a, b) => a.d - b.d).slice(0, Math.min(31, cand.length)).map((o) => o.x);
  }
  const gradeOf = (g) => (g >= 0.6 ? 'A' : g >= 0.45 ? 'B' : 'C');
  const sigCache = new Map();
  let sigCacheAt = 0;
  // used by the chart: AI grade, candle-1 check and whether the AI would skip this signal
  function signalInfo(s) {
    const Q = view();
    if (!Q || !fits() || zf() !== !!s.zf) return null;
    if (sigCacheAt !== study.at) { sigCache.clear(); sigCacheAt = study.at; }
    const B = Q.B, key = s.t + ':' + s.side;
    if (!B[s.i] || B[s.i].t !== s.t) return null;
    let v = sigCache.get(key);
    if (!v) {
      const near = similar(features(B, Q.atr, s, liveCx()));
      const g = near.length ? near.filter((x) => x.good).length / near.length : 0;
      v = { grade: gradeOf(g), g, up: near.filter((x) => x.good).length, n: near.length, f: features(B, Q.atr, s, liveCx()) };
      sigCache.set(key, v);
    }
    const b1 = B[s.i + 1];
    const c1 = b1 && b1.done !== false ? (b1.c - B[s.i].c) * s.side > 0 : null;
    // Manual mode: nothing is faded. Otherwise: no confirm candle (when the AI enters on confirm) or an active skip rule
    const news = window.AINews ? AINews.nearSignal(s.t) : null;
    if (s.zf) { const rule = window.ZoneAI ? ZoneAI.skip(s.raw) : null; return { grade: v.grade, g: v.g, up: v.up, n: v.n, c1, rule, news, skip: !!rule }; }
    const C = window.AIC, manual = C && C.mode === 'manual';
    const rule = !manual && C ? C.ruleHit(v.f) : null;
    return { grade: v.grade, g: v.g, up: v.up, n: v.n, c1, rule, news, skip: !manual && (!!rule || (study.adopted === 'confirm' && c1 === false)) };
  }

  // ---------- why did this setup work or fail ----------
  let explained = new Set(LS.get('snr.aiExplained', []));
  function factors(f, c1) {
    const st = study, out = [];
    const find = (k, v) => (st.cond[k] || []).find((c) => c.v === v);
    const momB = f.mom > 0.5 ? 'with' : f.mom < -0.5 ? 'against' : 'flat';
    const add = (c, ms, en) => { if (c && c.n >= 10) out.push({ g: c.g, n: c.n, ms, en }); };
    add(find('zone', f.zone), 'zone ' + f.zone, 'a ' + f.zone + ' zone');
    add(find('fresh', f.fresh), f.fresh ? 'zone baru (belum diuji)' : 'zone dah diuji sebelum ini', f.fresh ? 'a fresh zone' : 'a zone tested before');
    add(find('emaOk', f.emaOk), f.emaOk ? 'ikut arah EMA50' : 'lawan arah EMA50', f.emaOk ? 'with the EMA50 trend' : 'against the EMA50 trend');
    add(find('mom', momB), { with: 'momentum ikut arah masa entry', flat: 'momentum mendatar masa entry', against: 'harga datang laju ke zone' }[momB], { with: 'momentum with you at entry', flat: 'flat momentum at entry', against: 'price rushing into the zone' }[momB]);
    add(find('sess', f.sess), 'sesi ' + f.sess, 'the ' + f.sess + ' session');
    const TD = { with: ['ikut arah', 'with you'], against: ['lawan arah', 'against you'], flat: ['mendatar', 'flat'] };
    for (const [k, nm] of [['d1', 'D1'], ['h4', 'H4'], ['h1', 'H1']]) if (f[k]) add(find(k, f[k]), nm + ' ' + TD[f[k]][0], nm + ' ' + TD[f[k]][1]);
    if (c1 != null) { const c = c1 ? st.c1w : st.c1a; add({ g: c.g, n: c.n }, c1 ? 'candle 1 ikut arah' : 'candle 1 lawan arah', c1 ? 'candle 1 going your way' : 'candle 1 going against you'); }
    return out;
  }
  function explainTrade(q) {
    const res = view(), B = res.B;
    if (!B[q.i] || B[q.i].t !== q.t) return null;
    const f = features(B, res.atr, q, liveCx());
    const b1 = B[q.i + 1], c1 = b1 ? (b1.c - B[q.i].c) * q.side > 0 : null;
    const win = q.result.r > 0, fs = factors(f, c1), base = study.goodRate;
    const pick = win ? fs.filter((x) => x.g > base + 0.03).sort((a, b) => b.g - a.g) : fs.filter((x) => x.g < base - 0.03).sort((a, b) => a.g - b.g);
    const near = similar(f), up = near.filter((x) => x.good).length;
    const sd = q.side === 1 ? 'BUY' : 'SELL', when = mytDate(q.t * 1000).split(' ')[1];
    const R = rv(q.result.r);
    const list = (k) => pick.slice(0, 3).map((x) => `${x[k]} (${pct(x.g)} ${k === 'ms' ? 'menjadi' : 'worked'})`).join(k === 'ms' ? ', ' : ', ');
    const ms = `${win ? '✅' : '❌'} ${sd} ${when} ${win ? 'menjadi' : 'gagal'} (${R}). ` + (pick.length
      ? (win ? 'Sebab utama: ' : 'Sebab utama: ') + list('ms') + '. '
      : (win ? 'Tiada kelebihan yang ketara; setup biasa yang menjadi. ' : 'Tiada tanda buruk yang jelas. Setup nampak OK tapi harga tetap lawan arah, ini sebahagian kekalahan biasa. ')) + `Setup serupa: ${up}/${near.length} menjadi${q.zf ? '' : ` (gred ${gradeOf(near.length ? up / near.length : 0)})`}.`;
    const en = `${win ? '✅' : '❌'} ${sd} ${when} ${win ? 'worked' : 'failed'} (${R}). ` + (pick.length
      ? 'Main reasons: ' + list('en') + '. '
      : (win ? 'No clear edge; an ordinary setup that worked. ' : 'No clear warning sign. The setup looked fine but price went against it; this is a normal loss. ')) + `Similar setups: ${up}/${near.length} worked${q.zf ? '' : ` (grade ${gradeOf(near.length ? up / near.length : 0)})`}.`;
    const nw = window.AINews ? AINews.nearTrade(q.t, B, q.i, res.atr) : null;
    let nMs = '', nEn = '';
    if (nw) {
      const when = nw.mins >= 0 ? nw.mins + ' min' : -nw.mins + ' min';
      if (nw.kind === 'cal') { nMs = `📰 ${nw.name} keluar ${nw.mins >= 0 ? when + ' selepas' : when + ' sebelum'} entry. `; nEn = `📰 ${nw.name} came out ${nw.mins >= 0 ? when + ' after' : when + ' before'} entry. `; }
      else { nMs = `📰 Spike ${nw.x.toFixed(1)}× biasa ${when} selepas entry (macam news). `; nEn = `📰 A ${nw.x.toFixed(1)}× spike ${when} after entry (news-like). `; }
      if (!win) { nMs += 'Kemungkinan gagal sebab news, bukan sebab setup. '; nEn += 'Likely failed because of the news, not the setup. '; }
    }
    const ms2 = ms.replace('). ', '). ' + nMs), en2 = en.replace('). ', '). ' + nEn);
    const i0 = Math.max(0, q.i - 30), end = Math.min(B.length, q.i + 25);
    const lesson = { zf: !!q.zf, kind: win ? 'good' : 'bad', t: q.t, side: q.side, zone: q.zoneTf, si: q.i - i0, bars: B.slice(i0, end).map((b) => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c })), en: q.en, sl: q.sl, tp: q.tp1, zl: q.zoneLo, zh: q.zoneHi, R: q.result.r, why: { ms: ms2, en: en2 } };
    return { ms: ms2, en: en2, win, lesson, sd, R, news: !!nw };
  }
  function explainNew(initial) {
    const res = view(); if (!res || A.replay || !fits()) return;
    const ek = zf() ? 'zf' : A.S.tf;
    let list = res.closed.filter((q) => q.result && !explained.has(q.t + ':' + q.side + ':' + ek));
    if (initial) list = list.slice(-3);
    let added = 0;
    for (const q of list) {
      explained.add(q.t + ':' + q.side + ':' + ek);
      const e = explainTrade(q); if (!e) continue;
      feed.unshift({ at: Date.now(), ms: e.ms, en: e.en, kind: e.win ? 'win' : 'loss', news: e.news, lesson: e.lesson, ask: { ms: `Kenapa setup ${e.sd} ${mytDate(q.t * 1000)} ${e.win ? 'menjadi' : 'gagal'} (${e.R})?`, en: `Why did the ${e.sd} setup at ${mytDate(q.t * 1000)} ${e.win ? 'work' : 'fail'} (${e.R})?` } });
      added++;
    }
    if (added) {
      feed = feed.slice(0, 20); LS.set(lk() + 'Feed', feed);
      LS.set('snr.aiExplained', [...explained].slice(-300));
      renderCard();
      // keep learning from every new result
      if (!initial && Date.now() - study.at > 30 * 60e3) setTimeout(() => learn(false), 2000);
    }
  }

  // ---------- live plan: most similar past setups ----------
  function liveSetup() {
    const res = view(); if (!res || !res.signals.length || !fits()) return null;
    const closed = zf() ? res.B : A.bars.filter((b) => b.done !== false);
    const s = res.signals[res.signals.length - 1];
    const age = closed.length - 1 - s.i;
    if (age > 8 || age < 0) return null;
    const f = features(closed, res.atr, s, liveCx());
    const near = similar(f);
    if (!near.length) return null;
    const up = near.filter((x) => x.good).length;
    const a = res.atr[s.i], c = s.zf ? s.en : closed[s.i].c, side = s.side, m = study.adopted;
    let en = c, sl = s.sl, how = '';
    if (m === 'deeper') { en = c - side * 0.3 * a; how = t('Pasang limit', 'Place a limit'); }
    else if (m === 'mid') { const z = (s.zoneLo + s.zoneHi) / 2; if ((z - c) * side < 0) en = z; how = t('Pasang limit', 'Place a limit'); }
    else if (m === 'wide') sl = s.sl - side * 0.3 * a;
    const c1 = age >= 1 ? (closed[s.i + 1].c - closed[s.i].c) * side > 0 : null;
    let skip = false;
    if (m === 'confirm') {
      if (c1 === null) how = t('Tunggu candle seterusnya tutup ' + (side === 1 ? 'naik' : 'turun') + ', kemudian masuk', 'Wait for the next candle to close ' + (side === 1 ? 'up' : 'down') + ', then enter');
      else if (c1) { en = closed[s.i + 1].c; how = t('Candle 1 dah confirm: entry pada harga tutup candle 1', 'Candle 1 confirmed: entry at candle 1 close'); }
      else { skip = true; how = t('Tiada confirm: AI tak masuk setup ini', 'No confirmation: the AI skips this setup'); }
    }
    const risk = Math.abs(en - sl), tp = s.zf ? s.tp1 : en + side * risk;
    if (s.zf && window.ZoneAI && ZoneAI.skip(s.raw)) { skip = true; how = ZoneAI.skip(s.raw); }
    const g = up / near.length;
    return { s, f, near, up, en, sl, tp, how, age, c1, skip, conf: g >= 0.65 ? t('Tinggi', 'High') : g >= 0.5 ? t('Sederhana', 'Medium') : t('Rendah', 'Low'), g };
  }

  // AI updates feed (side panel), kept in both languages
  let feed = LS.get(lk() + 'Feed', []);
  function both(fn) { const L0 = lang; lang = 'ms'; const a = fn(); lang = 'en'; const b = fn(); lang = L0; return { ms: a, en: b }; }
  function addFeed(fn, kind) { const m = both(fn); feed.unshift({ at: Date.now(), ms: m.ms, en: m.en, kind: kind || '' }); feed = feed.slice(0, 20); LS.set(lk() + 'Feed', feed); renderCard(); }
  function notify(txt, tag) {
    const b = $('banner');
    if (b) { b.textContent = txt; b.style.background = '#8a6a1f'; b.style.display = 'block'; setTimeout(() => (b.style.display = 'none'), 12000); }
    if (!A.S.notif) return;
    A.beep();
    if ('serviceWorker' in navigator && window.Notification && Notification.permission === 'granted') {
      navigator.serviceWorker.ready.then((r) => r.showNotification('SnR AI', { body: txt, tag })).catch(() => {});
    }
  }

  // ---------- drawing helpers ----------
  function pathSvg() {
    const W = 340, H = 170, x0 = 38, Y = (v) => Math.max(8, Math.min(158, 85 - v * 40)), X = (k) => x0 + k * 14.2;
    const pts = (p) => p.map((v, k) => X(k).toFixed(0) + ',' + Y(k ? v : 0).toFixed(0)).join(' ');
    const g = study.pathG, b = study.pathB;
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${t('Purata pergerakan harga selepas signal', 'Average price path after the signal')}">
      <rect x="0" y="${Y(0.15)}" width="${x0}" height="${Y(-0.45) - Y(0.15)}" fill="#4cc9b022"/><text x="3" y="${Y(-0.45) + 12}" fill="#4cc9b0" font-size="9">zone</text>
      <line x1="${x0}" y1="8" x2="${x0}" y2="158" stroke="#666" stroke-dasharray="3 3"/><text x="${x0 + 3}" y="16" fill="#9e9e9e" font-size="9">signal</text>
      <line x1="${x0}" y1="${Y(0)}" x2="${W}" y2="${Y(0)}" stroke="#555" stroke-dasharray="2 3"/><text x="${W - 2}" y="${Y(0) - 3}" fill="#9e9e9e" font-size="9" text-anchor="end">entry</text>
      <polyline points="${pts(g)}" fill="none" stroke="#4cc9b0" stroke-width="2.5"/><polyline points="${pts(b)}" fill="none" stroke="#ff8a87" stroke-width="2.5"/>
      <circle cx="${X(1)}" cy="${Y(g[1])}" r="4" fill="none" style="stroke:var(--gold)" stroke-width="1.5"/><circle cx="${X(1)}" cy="${Y(b[1])}" r="4" fill="none" style="stroke:var(--gold)" stroke-width="1.5"/>
      <text x="${X(1) + 7}" y="${Y(g[1]) + 14}" style="fill:var(--gold)" font-size="9.5">${t('candle 1 penting', 'candle 1 matters')}</text>
      <text x="${W - 2}" y="${Math.max(12, Y(g[20]) - 6)}" fill="#4cc9b0" font-size="9.5" text-anchor="end">${t('menjadi', 'good')} (${study.nG})</text>
      <text x="${W - 2}" y="${Math.min(150, Y(b[20]) + 14)}" fill="#ff8a87" font-size="9.5" text-anchor="end">${t('gagal', 'failed')} (${study.nB})</text>
      <text x="${x0}" y="168" fill="#777" font-size="9">0</text><text x="${X(10) - 10}" y="168" fill="#777" font-size="9">10 ${t('candle', 'candles')}</text><text x="${X(20) - 8}" y="168" fill="#777" font-size="9">20</text></svg>`;
  }
  function fanSvg(near) {
    let lines = '';
    for (const x of near) {
      const p = x.p.map((v, k) => (40 + k * 22).toFixed(0) + ',' + Math.max(4, Math.min(146, 75 - v * 28)).toFixed(0)).join(' ');
      lines += `<polyline points="${p}" fill="none" stroke="${x.good ? '#4cc9b0' : '#ff8a87'}" stroke-opacity=".4" stroke-width="1.2"/>`;
    }
    const up = near.filter((x) => x.good).length;
    return `<svg viewBox="0 0 340 165" width="100%" role="img" aria-label="${t('Pergerakan setup lama yang serupa', 'How similar past setups moved')}">
      <line x1="40" y1="75" x2="340" y2="75" stroke="#555" stroke-dasharray="2 3"/>${lines}<circle cx="40" cy="75" r="4" style="fill:var(--gold)"/>
      <text x="336" y="14" fill="#4cc9b0" font-size="10" text-anchor="end">${up} ${t('menjadi', 'went your way')}</text>
      <text x="336" y="146" fill="#ff8a87" font-size="10" text-anchor="end">${near.length - up} ${t('gagal', 'failed')}</text>
      <text x="40" y="162" fill="#9e9e9e" font-size="9.5">${near.length} ${t('setup lama paling serupa · 12 candle seterusnya', 'most similar past setups · next 12 candles')}</text></svg>`;
  }

  // ---------- UI ----------
  const css = document.createElement('style');
  css.textContent = `
  #aiDlg,#askDlg{width:min(560px,96vw);max-height:92vh}
  #aiDlg .aiWrap,#askDlg .aiWrap{padding:14px 14px 18px}
  #askDlg h2{margin:0;font-size:19px;color:var(--gold)}
  #aiDlg h2{margin:0;font-size:19px;color:var(--gold)}
  .aiTop{display:flex;align-items:center;gap:8px;justify-content:space-between}
  .aiTabs{display:flex;gap:6px;margin:10px 0;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch}.aiTabs::-webkit-scrollbar{display:none}.aiTabs button{flex:none}
  .aiTabs button,.aiBtn{height:34px;padding:0 12px;border-radius:8px;border:1px solid rgba(var(--goldRGB),.35);background:transparent;color:var(--goldSoft);font-weight:600;font-size:13px;white-space:nowrap}
  .aiCardBtns{display:grid;grid-template-columns:repeat(auto-fit,minmax(72px,1fr));gap:6px;margin-top:8px}
  .aiCardBtns .aiBtn{min-width:0;padding:0 6px;overflow:hidden;text-overflow:ellipsis}
  .aiTabs button.on,.aiBtn.pri{background:var(--btnPri);color:var(--btnPriInk);border-color:transparent}
  .aiCard{background:var(--cardBg);border:1px solid rgba(var(--goldRGB),.3);border-radius:12px;padding:10px 12px;margin-bottom:10px}
  .aiCard h3{margin:0 0 6px;font-size:12px;color:var(--gold);text-transform:uppercase;letter-spacing:.5px}
  .aiK{display:flex;gap:6px}.aiK div{flex:1;background:var(--well);border-radius:9px;padding:7px 4px;text-align:center}.aiK b{display:block;font-size:16px}.aiK span{font-size:11px;color:var(--mute)}
  .aiT{width:100%;font-size:12.5px;border-collapse:collapse}.aiT td,.aiT th{padding:4px 2px}.aiT tr.on td{color:var(--goldHi);font-weight:700}
  .aiP{font-size:13px;line-height:1.45;color:var(--ink2);margin:4px 0}
  .aiNote{font-size:12px;color:var(--mute);line-height:1.4;margin:6px 0 0}
  .aiTag{display:inline-block;font-size:12px;border-radius:6px;padding:3px 7px;margin:2px 4px 2px 0;background:var(--well)}
  .aiWarn{background:#3a1d1a;border:1px solid #7a3a33;border-radius:10px;padding:8px 10px;font-size:13px;margin-bottom:8px}
  #aiCanvas{width:100%;display:block;border-radius:10px}
  .aiPlay{display:flex;gap:6px;align-items:center;margin-top:8px;flex-wrap:wrap}
  .aiCap{min-height:66px;font-size:15px;font-weight:600;line-height:1.4;color:var(--ink);margin-top:8px}
  .aiStep{font-size:11px;color:var(--gold);font-weight:700;letter-spacing:.5px;margin-top:8px}
  .aiLink{background:none;border:0;padding:2px 0;margin-right:8px;color:var(--gold);font-size:12px;font-weight:600;text-decoration:underline}`;
  document.head.appendChild(css);

  const dlg = document.createElement('dialog');
  dlg.id = 'aiDlg';
  dlg.innerHTML = `<div class="aiWrap"><div class="aiTop"><h2>AI Entry Lab</h2><div style="display:flex;gap:6px"><button class="aiBtn" id="aiLang" type="button"></button><button class="aiBtn" id="aiClose" type="button" aria-label="Close">✕</button></div></div>
    <div class="aiTabs" id="aiTabs"></div><div id="aiBody"></div></div>`;
  document.body.appendChild(dlg);
  $('aiClose').onclick = () => { stopPlayer(); dlg.close(); };
  dlg.addEventListener('close', stopPlayer);
  $('aiLang').onclick = () => { lang = lang === 'ms' ? 'en' : 'ms'; LS.set('snr.aiLang', lang); render(); renderCard(); };

  // toolbar button + side card
  const tb = $('replayBtn');
  if (tb) {
    const btn = document.createElement('button');
    btn.className = 'tool'; btn.id = 'aiBtn'; btn.setAttribute('aria-label', 'AI Entry Lab');
    btn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 3l1.8 4.6L18 9l-4.2 1.4L12 15l-1.8-4.6L6 9l4.2-1.4z"/><path d="M5 17l.9 2.1L8 20l-2.1.9L5 23l-.9-2.1L2 20l2.1-.9z"/></svg><span class="lbl">AI Lab</span>';
    tb.parentNode.insertBefore(btn, tb);
    btn.onclick = () => openLab();
  }
  const card = document.createElement('div');
  card.className = 'card'; card.id = 'aiCard';
  const top = $('infoCard');
  if (top) top.parentNode.insertBefore(card, top);

  function openLab(which, lesson) {
    if (which) tab = which;
    if (lesson) extraLesson = lesson;
    render();
    if (!dlg.open) dlg.showModal();
    if (!fits() || Date.now() - study.at > 3600e3) learn(true);
  }

  const slW = () => (zf() ? t('Cut loss bila H1 tutup pecah', 'Cut loss when H1 closes past') : 'SL');
  function renderCard() {
    if (!card) return;
    const L = study && liveSetup();
    let h = `<div class="sigHead"><h3 style="margin:0">AI Entry Lab</h3><span class="tag" style="background:var(--goldBg);color:var(--goldHi)">${learning ? t('Sedang belajar…', 'Learning…') : study ? study.n + ' setups' : t('Belum belajar', 'Not studied')}</span></div>`;
    if (L) {
      const sd = L.s.side === 1 ? 'BUY' : 'SELL';
      h += `<p class="aiP" style="margin-top:6px"><b>${sd}</b> · ${L.up}/${L.near.length} ${t('setup serupa menjadi', 'similar setups worked')} · ${t('Keyakinan', 'Confidence')} ${L.conf}</p>
        ${L.how ? `<p class="aiP"><b>${esc(L.how)}</b></p>` : ''}${L.skip ? '' : `<p class="aiP">Entry ${fmt(L.en)} · ${slW()} ${fmt(L.sl)} · TP ${fmt(L.tp)}</p>`}`;
      if (L.c1 === false) h += `<div class="aiWarn">${t('Candle 1 lawan arah. Dalam kajian, cuma ' + pct(study.c1a.g) + ' setup macam ni menjadi.', 'Candle 1 went against you. Only ' + pct(study.c1a.g) + ' of setups like this worked in the study.')}</div>`;
    } else if (study) {
      h += `<p class="aiP" style="margin-top:6px">${t('Cara entry terbaik', 'Best entry')}: <b>${esc(mName(study.adopted))}</b></p><p class="aiNote" style="margin:0">${t('Tunggu setup baru. AI akan beri plan entry di sini.', 'Waiting for a new setup. The AI plan shows here.')}</p>`;
    } else h += `<p class="aiNote">${t('Tekan untuk AI kaji setup anda.', 'Tap to let the AI study your setups.')}</p>`;
    if (study && !L) h += `<p class="aiNote" style="margin:2px 0 0">${t('Candle 1 ikut arah', 'Candle 1 with you')}: <b style="color:#4cc9b0">${pct(study.c1w.g)}</b> · ${t('lawan arah', 'against')}: <b style="color:#ff8a87">${pct(study.c1a.g)}</b> ${t('menjadi', 'worked')}</p>`;
    if (feed.length) {
      const col = { buy: '#4cc9b0', sell: '#ff8a87', warn: '#ff8a87', ok: '#4cc9b0', learn: 'var(--gold)', win: '#4cc9b0', loss: '#ff8a87' };
      h += `<div style="margin-top:8px;border-top:1px solid rgba(var(--goldRGB),.18);padding-top:6px"><div class="aiNote" style="margin:0 0 4px;color:var(--gold);font-weight:700">${t('UPDATE AI', 'AI UPDATES')}</div>` +
        feed.slice(0, 5).map((e, k) => `<div style="display:flex;gap:6px;font-size:12.5px;line-height:1.35;margin:4px 0"><span style="color:var(--mute);flex:none">${mytDate(e.at).split(' ')[1]}</span><span><span style="color:${col[e.kind] || 'var(--ink2)'}">${esc(lang === 'ms' ? e.ms : e.en)}</span>${e.lesson ? `<br><button type="button" class="aiLink" data-fl="${k}">${t('Lihat gambar', 'See picture')}</button>` : ''}${e.ask ? ` <button type="button" class="aiLink" data-fa="${k}">${t('Tanya AI kenapa', 'Ask AI why')}</button>` : ''}</span></div>`).join('') + '</div>';
    }
    const nl = window.AINews ? AINews.cardLine() : '';
    if (nl) h += `<button type="button" class="aiLink" id="aiNewsLine" style="display:block;text-align:left;text-decoration:none;color:var(--ink2);margin:8px 0 0;font-size:12.5px">${nl} <span style="color:var(--gold)">›</span></button>`;
    const ml = mapLine();
    if (ml) h += `<button type="button" class="aiLink" id="aiMapLine" style="display:block;text-align:left;text-decoration:none;color:var(--ink2);margin:8px 0 0;font-size:12.5px">${ml} <span style="color:var(--gold)">›</span></button>`;
    const cline = zf() ? (window.ZoneAI ? ZoneAI.cardLine() : '') : window.AIC ? window.AIC.cardLine() : '';
    if (study && cline) h += `<button type="button" class="aiLink" id="aiCtlLine" style="display:block;text-align:left;text-decoration:none;color:var(--ink2);margin:8px 0 0;font-size:12.5px;line-height:1.4">${cline} <span style="color:var(--gold)">›</span></button>`;
    h += `<div class="aiCardBtns"><button class="aiBtn pri" type="button" id="aiOpen">AI Lab</button><button class="aiBtn" type="button" id="aiOpenLesson">${t('Lesson', 'Lessons')}</button><button class="aiBtn" type="button" id="aiAskCard">${t('Tanya AI', 'Ask AI')}</button></div>`;
    card.innerHTML = h;
    $('aiOpen').onclick = () => openLab('learn');
    const cl = $('aiCtlLine'); if (cl) cl.onclick = () => openLab('ctl');
    const mlb = $('aiMapLine'); if (mlb) mlb.onclick = () => openLab('map');
    const nlb = $('aiNewsLine'); if (nlb) nlb.onclick = () => openLab('news');
    card.querySelectorAll('[data-fl]').forEach((b) => (b.onclick = () => { const e = feed[+b.dataset.fl]; if (e && e.lesson) openLab('lesson', e.lesson); }));
    card.querySelectorAll('[data-fa]').forEach((b) => (b.onclick = () => { const e = feed[+b.dataset.fa]; if (e && e.ask) openAsk(lang === 'ms' ? e.ask.ms : e.ask.en); }));
    const ab = $('aiAskCard'); if (ab) ab.onclick = () => openAsk('');
    $('aiOpenLesson').onclick = () => openLab('lesson');
  }

  function render() {
    if (!dlg.open && !document.contains(dlg)) return;
    $('aiLang').textContent = lang === 'ms' ? 'BM' : 'EN';
    const tabs = [['learn', t('Apa AI belajar', 'What AI learned')], ['map', t('Peta TF', 'TF map')], ['news', 'News'], ['ctl', t('Kawal AI', 'AI Control')], ['setups', t('Setup AI', 'AI setups')], ['plan', t('Plan live', 'Live plan')], ['lesson', t('Lesson', 'Lessons')], ['log', t('Log', 'Log')]];
    $('aiTabs').innerHTML = tabs.map(([k, n]) => `<button type="button" data-k="${k}" class="${tab === k ? 'on' : ''}">${n}</button>`).join('');
    $('aiTabs').onclick = (e) => { const k = e.target.dataset && e.target.dataset.k; if (k) { tab = k; stopPlayer(); render(); } };
    const body = $('aiBody');
    let h = '';
    if (isPaxg() && weekend(Math.floor(Date.now() / 1000))) h += `<div class="aiWarn" style="background:#2a2414;border-color:#6b5420">${t('Hujung minggu: pasaran gold tutup, PAXG bergerak perlahan. AI tak guna candle hujung minggu.', 'Weekend: the gold market is closed and PAXG moves slowly. The AI leaves weekend candles out.')}</div>`;
    if (learning) h += `<div class="aiCard"><p class="aiP">${t('AI sedang kaji kira-kira 2 bulan candle… (beberapa saat)', 'The AI is studying about 2 months of candles… (a few seconds)')}</p></div>`;
    if (learnErr) h += `<div class="aiWarn">${esc(learnErr)}</div>`;
    if (!study) { body.innerHTML = h + (learning ? '' : `<button class="aiBtn pri" type="button" id="aiLearn">${t('Mula belajar', 'Start learning')}</button>`); bindLearn(); return; }
    if (tab === 'learn') h += learnTab();
    else if (tab === 'map') h += mapTab();
    else if (tab === 'news') h += window.AINews ? AINews.tab() : '';
    else if (zf() && window.ZoneAI && (tab === 'ctl' || tab === 'setups')) h += tab === 'ctl' ? ZoneAI.ctlTab() : ZoneAI.ideas();
    else if (tab === 'ctl' && window.AIC) h += window.AIC.ctlTab();
    else if (tab === 'setups' && window.AIC) h += window.AIC.setupTab();
    else if (tab === 'plan') h += planTab();
    else if (tab === 'lesson') h += lessonTab();
    else h += logTab();
    body.innerHTML = h;
    bindLearn();
    if (zf() && window.ZoneAI) ZoneAI.bind(() => { render(); renderCard(); A.redraw(); });
    else if ((tab === 'ctl' || tab === 'setups') && window.AIC) window.AIC.bind(body, () => { render(); renderCard(); });
    if (tab === 'lesson') initPlayer();
  }
  function bindLearn() { const b = $('aiLearn'); if (b) b.onclick = () => learn(true); }

  function learnTab() {
    const st = study, base = st.meth[0];
    const perDay = st.tradingDays ? (st.n / st.tradingDays).toFixed(1) : '-';
    let h = `<div class="aiCard"><div class="aiK"><div><b>${st.n}</b><span>${t('setup dikaji', 'setups studied')}</span></div><div><b>${st.tradingDays}</b><span>${t('hari dagangan', 'trading days')}</span></div><div><b>${perDay}</b><span>${t('setup / hari', 'setups / day')}</span></div></div>
      <p class="aiNote">${st.zf ? 'Zone Fresh · M5' : esc(st.tf) + ' · ' + esc(st.mode)} · ${esc(st.src)} · ${t('dikemas kini', 'updated')} ${mytDate(st.at)}</p></div>`;
    h += `<div class="aiCard"><h3>${t('Macam mana harga gerak selepas signal', 'How price moves after your signal')}</h3>${pathSvg()}
      <p class="aiNote">${t('Purata laluan harga dalam ATR (1 ATR ≈ ' + Math.round(st.atrPips) + ' pip). Setup yang gagal biasanya terus lawan arah dari candle pertama.', 'Average price path in ATR (1 ATR ≈ ' + Math.round(st.atrPips) + ' pips). Failed setups usually go against you from the very first candle.')}</p></div>`;
    // findings
    const F = [];
    F.push(t(`Bila candle pertama ikut arah, ${pct(st.c1w.g)} setup menjadi. Bila candle pertama lawan arah, cuma ${pct(st.c1a.g)}.`, `When candle 1 goes your way, ${pct(st.c1w.g)} of setups work. When it goes against you, only ${pct(st.c1a.g)}.`));
    F.push(t(`${pct(st.dip03)} setup yang menjadi turun dulu sekurang-kurangnya ${Math.round(st.atrPips * 0.3)} pip sebelum bergerak. SL yang terlalu ketat senang kena.`, `${pct(st.dip03)} of good setups first moved at least ${Math.round(st.atrPips * 0.3)} pips against you. A very tight SL gets hit easily.`));
    const all = [];
    const lab = { sess: t('Sesi', 'Session'), zone: 'Zone', fresh: t('Zone', 'Zone'), emaOk: 'EMA50', mom: 'Momentum', d1: 'D1', h4: 'H4', h1: 'H1', align: t('TF besar sependapat', 'Higher TFs agreeing') };
    const vName = (k, v) => k === 'fresh' ? (v ? t('baru (belum diuji)', 'fresh') : t('dah diuji', 'tested')) : k === 'emaOk' ? (v ? t('ikut EMA50', 'with EMA50') : t('lawan EMA50', 'against EMA50')) : k === 'mom' || k === 'd1' || k === 'h4' || k === 'h1' ? ({ with: t('ikut arah', 'with you'), flat: t('mendatar', 'flat'), against: t('lawan arah', 'against you') }[v]) : k === 'zone' ? 'zone ' + v : v;
    for (const k in st.cond) if (k !== 'align' && !(st.zf && (k === 'zone' || k === 'fresh'))) for (const c of st.cond[k]) if (c.n >= 15) all.push({ k, c, d: c.g - st.goodRate });
    all.sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
    for (const o of all.slice(0, 3)) F.push(t(`${lab[o.k]} ${vName(o.k, o.c.v)}: ${pct(o.c.g)} menjadi (${o.c.n} setup), purata semua ${pct(st.goodRate)}.`, `${lab[o.k]} ${vName(o.k, o.c.v)}: ${pct(o.c.g)} worked (${o.c.n} setups), overall ${pct(st.goodRate)}.`));
    h += `<div class="aiCard"><h3>${t('Apa AI jumpa', 'What the AI found')}</h3>${F.map((x) => `<p class="aiP">• ${esc(x)}</p>`).join('')}
      <p class="aiNote">${t('"Menjadi" = harga gerak 1.5 ATR ikut arah sebelum 1.5 ATR lawan arah.', '"Worked" = price moved 1.5 ATR your way before 1.5 ATR against you.')}</p></div>`;
    // methods
    if (st.zf) h += window.ZoneAI ? ZoneAI.exits() : '';
    else {
    h += `<div class="aiCard"><h3>${t('Cara entry yang AI uji', 'Entry methods the AI tested')}</h3><table class="aiT"><tr><th>${t('Cara', 'Method')}</th><th>${t('Trade', 'Trades')}</th><th>Win</th><th>${t('Purata', 'Avg')}</th><th>${t('Data baru', 'Unseen')}</th></tr>`;
    for (const m of st.meth) h += `<tr class="${m.id === st.adopted ? 'on' : ''}"><td>${m.id === st.adopted ? '⭐ ' : ''}${esc(mName(m.id))}</td><td>${m.all.n}</td><td>${pct(m.all.w)}</td><td class="${m.all.r >= 0 ? 'pos' : 'neg'}">${sR(m.all.r)}</td><td class="${m.test.r >= 0 ? 'pos' : 'neg'}">${m.test.n ? sR(m.test.r) : '-'}</td></tr>`;
    h += `</table><p class="aiNote">${t(`Ujian mudah: SL ikut indicator, TP 1R, tolak spread ${A.S.spreadUsd} USD. AI belajar dari ${st.cut} setup lama, kemudian semak atas ${st.n - st.cut} setup terbaru ("Data baru"). Cara baru cuma dipakai kalau ia menang di kedua-duanya.`, `Simple test: indicator SL, TP 1R, spread ${A.S.spreadUsd} USD taken off. The AI learns from the older ${st.cut} setups, then checks on the newest ${st.n - st.cut} ("Unseen"). A new method is only used if it wins on both.`)}</p>
      ${st.adopted === 'close' ? `<p class="aiP">${t('Keputusan: kekal masuk masa signal close.', 'Decision: keep entering at signal close.')}</p>` : `<p class="aiP">${t('Keputusan: guna', 'Decision: use')} <b>${esc(mName(st.adopted))}</b>.</p>`}</div>`;
    }
    h += `<div class="aiCard"><h3>${t('Had AI ini', 'Limits')}</h3><p class="aiNote" style="margin:0">${t('AI belajar corak dari candle lama, jadi ia makin baik bila data bertambah. Ia tak nampak berita dan tak boleh jamin keputusan. Guna akaun demo dulu sehingga 100+ setup live memberi keputusan positif.', 'The AI learns patterns from past candles, so it improves with more data. It cannot see news and cannot promise results. Use a demo account until 100+ live setups show a positive result.')}</p></div>
      <button class="aiBtn" type="button" id="aiLearn">${t('Belajar semula sekarang', 'Learn again now')}</button>`;
    return h;
  }

  // ---------- TF map: D1 -> M5 ----------
  const TFN = { D: 'D1', H4: 'H4', H1: 'H1', M15: 'M15', M5: 'M5' };
  const ROLE = { D: ['Arah besar', 'Big direction'], H4: ['Arah sederhana', 'Medium direction'], H1: ['Struktur', 'Structure'], M15: ['Setup', 'Setup'], M5: ['Pencetus entry', 'Entry trigger'] };
  function spark(x) {
    const c = x.cl, e = x.em.filter((v) => v === v), all = c.concat(e), mn = Math.min(...all), mx = Math.max(...all), W = 120, H = 32;
    const pt = (a) => a.map((v, i) => (i * W / (a.length - 1)).toFixed(1) + ',' + (H - (v - mn) / (mx - mn || 1) * H).toFixed(1)).join(' ');
    const col = x.trend < 0 ? '#ef5350' : x.trend > 0 ? '#26a69a' : '#aaa';
    return `<svg width="${W}" height="${H}" aria-hidden="true"><polyline points="${pt(e)}" fill="none" stroke="#2962ff" stroke-width="1.2"/><polyline points="${pt(c)}" fill="none" stroke="${col}" stroke-width="1.6"/></svg>`;
  }
  const pill = (v) => v > 0 ? `<span class="aiTag" style="background:var(--upBg);color:#7fe0d4">${t('Naik', 'Up')}</span>` : v < 0 ? `<span class="aiTag" style="background:#3a1d1a;color:#ff8a87">${t('Turun', 'Down')}</span>` : `<span class="aiTag" style="color:#bbb">${t('Mendatar', 'Flat')}</span>`;
  function mapTab() {
    const m = tfMap();
    if (!m || !Object.keys(m).length) { if (!ctxBusy) refreshCtx(false).then(() => { if (dlg.open && tab === 'map') render(); renderCard(); }); return `<div class="aiCard"><p class="aiP">${t('AI sedang ambil candle D1, H4, H1, M15 dan M5…', 'The AI is loading D1, H4, H1, M15 and M5 candles…')}</p></div>`; }
    let h = `<div class="aiCard"><h3>${t('Apa AI nampak sekarang', 'What the AI sees now')}</h3>`;
    const tfs = ['D', 'H4', 'H1', 'M15', 'M5'].filter((k) => m[k]);
    tfs.forEach((k, j) => {
      const x = m[k];
      h += `<div style="display:flex;align-items:center;gap:10px;padding:7px 0;${j ? 'border-top:1px solid var(--line2)' : ''}"><b style="width:40px;color:var(--goldHi)">${TFN[k]}</b><span style="flex:1;font-size:13px">${t(ROLE[k][0], ROLE[k][1])}<br><span class="aiNote">EMA50 ${fmt(x.ema)}${x.brk ? ' · ' + (x.brk > 0 ? t('baru pecah high', 'just broke a high') : t('baru pecah low', 'just broke a low')) : ''}</span></span>${spark(x)}${pill(x.trend)}</div>`;
    });
    const up = tfs.filter((k) => m[k].trend > 0).length, dn = tfs.filter((k) => m[k].trend < 0).length, n = tfs.length;
    h += `</div><div class="aiCard"><h3>${t('Keselarasan', 'Alignment')}</h3><div style="display:flex;height:12px;border-radius:6px;overflow:hidden;background:#222"><div style="width:${up / n * 100}%;background:#26a69a"></div><div style="width:${(n - up - dn) / n * 100}%;background:#444"></div><div style="width:${dn / n * 100}%;background:#ef5350"></div></div>
      <p class="aiP">${up > dn ? t(`<b style="color:#4cc9b0">${up} daripada ${n} TF naik.</b> Arah besar sokong BUY.`, `<b style="color:#4cc9b0">${up} of ${n} timeframes up.</b> The bigger picture favours BUY.`) : dn > up ? t(`<b style="color:#ff8a87">${dn} daripada ${n} TF turun.</b> Arah besar sokong SELL.`, `<b style="color:#ff8a87">${dn} of ${n} timeframes down.</b> The bigger picture favours SELL.`) : t('TF bercampur. Tiada arah jelas.', 'Timeframes are mixed. No clear direction.')}</p>`;
    // what the study learned about higher timeframes
    if (study && study.cond && study.cond.d1) {
      const row = (k) => (study.cond[k] || []).filter((c) => c.n >= 10).map((c) => `<td>${c.v === 'with' ? t('ikut', 'with') : c.v === 'against' ? t('lawan', 'against') : t('datar', 'flat')}: ${pct(c.g)} <span class="aiNote">(${c.n})</span></td>`).join('');
      h += `<table class="aiT" style="margin-top:6px"><tr><th colspan="4">${zf() ? t('Zone Fresh yang menjadi, ikut arah TF besar', 'Zone Fresh setups that worked, by higher-TF direction') : t('Setup SnR yang menjadi, ikut arah TF besar', 'SnR setups that worked, by higher-TF direction')}</th></tr>${['d1', 'h4', 'h1'].map((k) => `<tr><td><b>${k.toUpperCase()}</b></td>${row(k)}</tr>`).join('')}</table>
        <p class="aiNote">${t('Kalau peratus "ikut" tak lebih tinggi dari "lawan", maksudnya arah TF besar belum membantu setup ini dalam data 2 bulan. AI tetap guna dalam gred dan cari gabungan lain.', 'If "with" is not higher than "against", the higher-TF direction has not helped this setup in the 2-month data. The AI still uses it in grades and looks for other combinations.')}</p>`;
    }
    return h + '</div>';
  }
  function mapLine() {
    const m = tfMap(); if (!m) return '';
    const ic = (v) => (v > 0 ? '<span style="color:#4cc9b0">▲</span>' : v < 0 ? '<span style="color:#ff8a87">▼</span>' : '<span style="color:#999">–</span>');
    return ['D', 'H4', 'H1', 'M15', 'M5'].filter((k) => m[k]).map((k) => `${TFN[k]} ${ic(m[k].trend)}`).join(' &nbsp;');
  }

  function planTab() {
    const L = liveSetup();
    if (!L) {
      const I = A.res && A.res.info;
      return `<div class="aiCard"><h3>${t('Plan live', 'Live plan')}</h3><p class="aiP">${t('Tiada setup baru dalam 8 candle terakhir. AI semak setiap kali candle tutup.', 'No new setup in the last 8 candles. The AI checks at every candle close.')}</p>
        ${I ? `<span class="aiTag">${I.inSess ? t('Dalam sesi', 'In session') : t('Luar sesi', 'Out of session')}</span>${zf() ? '' : `<span class="aiTag">${I.inZone ? t('Harga dalam zone: tunggu rejection', 'Price in a zone: wait for rejection') : t('Harga bukan dalam zone', 'Price not in a zone')}</span>`}<span class="aiTag">Trend ${I.upNow ? t('naik', 'up') : t('turun', 'down')}</span>` : ''}
        <p class="aiNote">${t('Cara entry sekarang', 'Current entry method')}: ${esc(mName(study.adopted))}</p></div>`;
    }
    const sd = L.s.side === 1 ? 'BUY' : 'SELL';
    let h = '';
    if (L.c1 === false) h += `<div class="aiWarn">${t(`Candle 1 tutup lawan arah. Dalam kajian, cuma ${pct(study.c1a.g)} setup macam ni menjadi.`, `Candle 1 closed against you. Only ${pct(study.c1a.g)} of setups like this worked in the study.`) + (zf() ? '' : t(' Pertimbang keluar awal atau kecilkan risiko.', ' Consider exiting early or cutting risk.'))}</div>`;
    else if (L.c1 === true) h += `<div class="aiWarn" style="background:#15302b;border-color:#2b6b5f">${t(`Candle 1 ikut arah: ${pct(study.c1w.g)} setup macam ni menjadi dalam kajian.`, `Candle 1 went your way: ${pct(study.c1w.g)} of setups like this worked in the study.`)}</div>`;
    h += `<div class="aiCard"><h3>${sd} · zone ${esc(L.s.zoneTf)} · ${L.age === 0 ? t('candle ini', 'this candle') : L.age + t(' candle lalu', ' candles ago')}</h3>${fanSvg(L.near)}
      ${L.how ? `<p class="aiP"><b>${esc(L.how)}</b></p>` : ''}
      ${L.skip ? '' : `<span class="aiTag">Entry ${fmt(L.en)}</span><span class="aiTag">${slW()} ${fmt(L.sl)}</span><span class="aiTag">TP ${fmt(L.tp)}${L.s.zf ? '' : ' (1R)'}</span>`}<span class="aiTag">${t('Keyakinan', 'Confidence')}: ${L.conf}</span>
      <p class="aiNote">${t('AI cari setup lama yang paling serupa (candle, momentum, zone, sesi, EMA50) dan tunjuk macam mana harga bergerak selepas itu.', 'The AI finds the most similar past setups (candle, momentum, zone, session, EMA50) and shows how price moved after them.')}</p></div>`;
    return h;
  }

  function logTab() {
    if (!log.length) return `<div class="aiCard"><p class="aiP">${t('Belum ada log.', 'No log yet.')}</p></div>`;
    return `<div class="aiCard"><h3>${t('Log pembelajaran', 'Learning log')}</h3>${log.map((e) => `<p class="aiP">• <b>${mytDate(e.at)}</b> · ${e.n} setup · ${t('entry', 'entry')}: ${esc(mName(e.adopted))} (${rv(e.bestR)})${e.note ? '<br><span class="aiNote">' + esc(e.note) + '</span>' : ''}</p>`).join('')}
      <p class="aiNote">${t('AI belajar semula setiap 6 jam bila app terbuka, atau bila anda tekan "Belajar semula".', 'The AI learns again every 6 hours while the app is open, or when you tap "Learn again".')}</p></div>`;
  }

  // ---------- lessons (picture + video) ----------
  let player = null, extraLesson = null;
  const allLessons = () => (extraLesson ? [extraLesson] : []).concat(study.lessons || []);
  function lessonTab() {
    const ls = allLessons();
    if (!ls.length) return `<div class="aiCard"><p class="aiP">${t('Belum cukup setup untuk lesson.', 'Not enough setups for a lesson yet.')}</p></div>`;
    return `<div class="aiCard"><div class="aiPlay" style="margin:0 0 8px">${ls.map((l, k) => `<button type="button" class="aiBtn${k === 0 ? ' pri' : ''}" data-l="${k}">${l.why ? t('Setup ini', 'This setup') : l.kind === 'good' ? t('Setup menjadi', 'Good setup') : t('Setup gagal', 'Failed setup')}</button>`).join('')}</div>
      <div id="aiLTitle" class="aiNote" style="margin:0 0 6px"></div>
      <canvas id="aiCanvas" role="img" aria-label="Lesson chart"></canvas>
      <div class="aiStep" id="aiStep"></div><div class="aiCap" id="aiCap"></div>
      <div class="aiPlay"><button type="button" class="aiBtn" id="aiPrev" aria-label="Previous step">◀</button><button type="button" class="aiBtn pri" id="aiPlayB">▶ ${t('Main video', 'Play video')}</button><button type="button" class="aiBtn" id="aiNext" aria-label="Next step">▶|</button><button type="button" class="aiBtn" id="aiSpd">1×</button></div>
      <p class="aiNote">${t('Tekan ◀ ▶| untuk lihat gambar langkah demi langkah, atau Main video.', 'Use ◀ ▶| to go step by step as pictures, or Play video.')}</p></div>`;
  }
  function lessonSteps(l) {
    if (l.why) {
      const buy = l.side === 1;
      return [
        { from: 8, to: l.si + 1, cap: t(`Signal ${buy ? 'BUY' : 'SELL'} di zone ${l.zone}.`, `${buy ? 'BUY' : 'SELL'} signal at the ${l.zone} zone.`), marks: ['sig'] },
        { to: Math.min(l.bars.length, l.si + 2), hold: 3, cap: t('Tengok candle pertama selepas signal.', 'Watch the first candle after the signal.'), marks: ['sig', l.kind === 'good' ? 'c1ok' : 'c1bad'] },
        { to: l.bars.length, cap: t(l.why.ms, l.why.en), marks: ['sig', l.kind === 'good' ? 'c1ok' : 'c1bad'], end: 5 },
      ];
    }
    if (l.zf) {
      const b = l.side === 1, sd = b ? 'BUY' : 'SELL', ok = l.kind === 'good';
      return [
        { from: 8, to: l.si, cap: t('Harga datang ke zone M5 dalam zone H1. Zone ini masih fresh: harga belum pernah balik ke situ.', 'Price comes to the M5 zone inside an H1 zone. The zone is still fresh: price has not been back to it.'), marks: [] },
        { to: l.si + 1, hold: 4, cap: t(`Sentuhan pertama. Entry ${sd} di tepi zone M5.`, `First touch. ${sd} entry at the edge of the M5 zone.`), marks: ['sig'] },
        { to: l.si + 2, hold: 4, cap: ok ? t(`Candle pertama ikut arah. Dalam kajian AI, ${pct(study.c1w.g)} setup macam ni bergerak ikut arah dulu.`, `Candle 1 goes your way. In the AI study, ${pct(study.c1w.g)} of setups like this moved your way first.`) : t(`Candle pertama lawan arah. Dalam kajian AI, cuma ${pct(study.c1a.g)} setup macam ni bergerak ikut arah dulu.`, `Candle 1 goes against you. In the AI study, only ${pct(study.c1a.g)} of setups like this moved your way first.`), marks: ['sig', ok ? 'c1ok' : 'c1bad'] },
        { to: l.bars.length, cap: ok ? t(`Hasil: ${rv(l.R)} selepas spread.`, `Result: ${rv(l.R)} after spread.`) : t(`Hasil: ${rv(l.R)}. Cut loss hanya bila candle H1 tutup pecah zone H1.`, `Result: ${rv(l.R)}. Cut loss only when an H1 candle closes broken past the H1 zone.`), marks: ['sig', ok ? 'c1ok' : 'c1bad'], end: 3 },
      ];
    }
    const buy = l.side === 1, sd = buy ? 'BUY' : 'SELL';
    const zw = buy ? 'support' : 'resistance';
    const S = [];
    if (l.kind === 'good') {
      S.push({ from: 8, to: l.si, cap: t(`Harga sampai ke zone ${zw} ${l.zone}, kawasan ${buy ? 'pembeli' : 'penjual'} pernah masuk sebelum ini. AI perhati apa berlaku di sini.`, `Price reaches the ${l.zone} ${zw} zone, where ${buy ? 'buyers' : 'sellers'} stepped in before. The AI watches what happens here.`), marks: [] });
      S.push({ to: l.si + 1, hold: 4, cap: t(`Candle ini ada ekor ${buy ? 'bawah' : 'atas'} panjang dan tutup ${buy ? 'tinggi' : 'rendah'}: ${buy ? 'pembeli tolak harga naik' : 'penjual tolak harga turun'}. Ini signal ${sd}.`, `This candle has a long ${buy ? 'lower' : 'upper'} wick and closes ${buy ? 'high' : 'low'}: ${buy ? 'buyers pushed price up' : 'sellers pushed price down'}. This is the ${sd} signal.`), marks: ['sig'] });
      S.push({ to: l.si + 2, hold: 4, cap: t(`Candle pertama lepas signal terus ${buy ? 'naik' : 'turun'}. Dalam kajian AI, bila ini berlaku ${pct(study.c1w.g)} setup menjadi.`, `The first candle after the signal moves your way. In the AI study, ${pct(study.c1w.g)} of setups like this worked.`), marks: ['sig', 'c1ok'] });
      S.push({ to: l.bars.length, cap: t(`Harga sampai TP (${rv(l.R)}). Pelajaran: masuk masa signal close, kemudian tengok candle pertama.`, `Price reaches TP (${rv(l.R)}). Lesson: enter at the signal close, then watch candle 1.`), marks: ['sig', 'c1ok'], end: 3 });
    } else {
      S.push({ from: 8, to: l.si + 1, cap: t(`Setup ini nampak sama: harga sentuh zone ${zw} ${l.zone} dan keluar signal ${sd}.`, `This setup looks the same: price touches the ${l.zone} ${zw} zone and gives a ${sd} signal.`), marks: ['sig'] });
      S.push({ to: l.si + 2, hold: 4.5, cap: t(`Tapi candle pertama tutup ${buy ? 'merah' : 'hijau'}, lawan arah. Dalam kajian AI, bila ini berlaku cuma ${pct(study.c1a.g)} setup menjadi.`, `But candle 1 closes ${buy ? 'red' : 'green'}, against you. In the AI study, only ${pct(study.c1a.g)} of setups like this worked.`), marks: ['sig', 'c1bad'] });
      S.push({ to: l.bars.length, cap: t(`Harga kena SL (${rv(l.R)}). Pelajaran: bila candle pertama lawan arah, AI beri amaran supaya awak keluar awal atau kecilkan risiko.`, `Price hits SL (${rv(l.R)}). Lesson: when candle 1 goes against you, the AI warns you to exit early or cut risk.`), marks: ['sig', 'c1bad'], end: 3 });
    }
    return S;
  }
  function stopPlayer() { if (player && player.timer) { clearTimeout(player.timer); player.timer = null; } }
  function initPlayer() {
    const ls = allLessons(); if (!ls.length) return;
    const cv = $('aiCanvas');
    player = { k: 0, l: ls[0], steps: lessonSteps(ls[0]), step: 0, n: 0, spd: 1, timer: null, cv };
    document.querySelectorAll('#aiBody [data-l]').forEach((b) => (b.onclick = () => {
      stopPlayer(); document.querySelectorAll('#aiBody [data-l]').forEach((x) => x.classList.toggle('pri', x === b));
      const l = ls[+b.dataset.l]; Object.assign(player, { l, steps: lessonSteps(l), step: 0 }); showStep(0);
    }));
    $('aiPrev').onclick = () => { stopPlayer(); showStep(Math.max(0, player.step - 1)); };
    $('aiNext').onclick = () => { stopPlayer(); showStep(Math.min(player.steps.length - 1, player.step + 1)); };
    $('aiSpd').onclick = () => { player.spd = player.spd === 1 ? 2 : player.spd === 2 ? 0.5 : 1; $('aiSpd').textContent = player.spd + '×'; };
    $('aiPlayB').onclick = () => { if (player.timer) { stopPlayer(); setPlayLbl(); return; } play(); };
    showStep(0);
  }
  function setPlayLbl() { const b = $('aiPlayB'); if (b) b.textContent = player.timer ? '❚❚ ' + t('Henti', 'Pause') : '▶ ' + t('Main video', 'Play video'); }
  function showStep(k) {
    const p = player; p.step = k; const st = p.steps[k];
    p.n = st.to; drawLesson();
    $('aiStep').textContent = t('LANGKAH ', 'STEP ') + (k + 1) + ' / ' + p.steps.length;
    $('aiCap').textContent = st.cap;
    const l = p.l;
    $('aiLTitle').textContent = (l.kind === 'good' ? t('Setup menjadi', 'Good setup') : t('Setup gagal', 'Failed setup')) + ' · ' + (l.side === 1 ? 'BUY' : 'SELL') + ' · ' + study.tf + ' · ' + mytDate(l.t * 1000) + ' MYT';
    setPlayLbl();
  }
  function play() {
    const p = player;
    let k = 0, n = p.steps[0].from || 0;
    const tick = () => {
      if (!dlg.open || !$('aiCanvas')) { stopPlayer(); return; }
      const st = p.steps[k];
      if (p.step !== k) { p.step = k; $('aiStep').textContent = t('LANGKAH ', 'STEP ') + (k + 1) + ' / ' + p.steps.length; $('aiCap').textContent = st.cap; }
      if (n < st.to) { n++; p.n = n; drawLesson(); p.timer = setTimeout(tick, 260 / p.spd); return; }
      const hold = (st.hold || st.end || 1.2) * 1000 / p.spd;
      if (k < p.steps.length - 1) { k++; p.timer = setTimeout(tick, hold); } else { p.timer = setTimeout(() => { p.timer = null; setPlayLbl(); }, hold); }
    };
    p.step = -1; p.n = n; p.timer = setTimeout(tick, 10); setPlayLbl();
  }
  function drawLesson() {
    const p = player, l = p.l, cv = p.cv; if (!cv) return;
    const dpr = window.devicePixelRatio || 1, W = cv.clientWidth || 340, H = Math.round(W * 0.78);
    if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); cv.style.height = H + 'px'; }
    const x = cv.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0);
    x.fillStyle = themeVar('--chartBg', '#131722'); x.fillRect(0, 0, W, H);
    const B = l.bars, n = Math.min(p.n, B.length);
    let lo = Infinity, hi = -Infinity; for (const b of B) { lo = Math.min(lo, b.l); hi = Math.max(hi, b.h); }
    lo = Math.min(lo, l.sl, l.tp); hi = Math.max(hi, l.tp, l.sl); const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
    const right = 46, Y = (v) => 10 + (hi - v) / (hi - lo) * (H - 20), bw = (W - right - 8) / B.length, X = (i) => 4 + i * bw + bw / 2;
    x.fillStyle = 'rgba(76,201,176,.16)'; x.fillRect(0, Y(l.zh), W - right, Y(l.zl) - Y(l.zh));
    x.fillStyle = '#4cc9b0'; x.font = '600 10px system-ui'; x.fillText(('ZONE ' + l.zone).toUpperCase(), 6, Y(l.zl) + 12);
    for (let i = 0; i < n; i++) {
      const b = B[i], up = b.c >= b.o; x.strokeStyle = x.fillStyle = up ? '#26a69a' : '#ef5350';
      x.beginPath(); x.moveTo(X(i), Y(b.h)); x.lineTo(X(i), Y(b.l)); x.stroke();
      const tp = Math.min(Y(b.o), Y(b.c)); x.fillRect(X(i) - bw * 0.35, tp, bw * 0.7, Math.max(1, Math.abs(Y(b.o) - Y(b.c))));
    }
    if (n > l.si) {
      const ls = [[l.tp, '#26a69a', 'TP'], [l.en, '#d1d4dc', 'ENTRY'], [l.sl, '#ef5350', l.zf ? 'CUT' : 'SL']].sort((a, b) => b[0] - a[0]);
      let py = -1e9;
      for (const q of ls) {
        const y = Y(q[0]), ly = Math.max(y, py + 17); py = ly;
        x.strokeStyle = q[1]; x.setLineDash([4, 3]); x.beginPath(); x.moveTo(X(l.si), y); x.lineTo(W - right, y); x.stroke(); x.setLineDash([]);
        x.fillStyle = q[1]; x.fillRect(W - right + 2, ly - 8, right - 4, 16); x.fillStyle = '#000'; x.font = '700 9px system-ui'; x.fillText(q[2], W - right + 5, ly + 3);
      }
    }
    const st = p.steps[Math.max(0, p.step)] || p.steps[0];
    x.lineWidth = 2;
    for (const m of st.marks || []) {
      const i = m === 'sig' ? l.si : l.si + 1; if (i >= n) continue;
      const b = B[i], top = m !== 'sig' ? l.side === 1 : l.side !== 1;
      const yy = top ? Y(b.h) - 11 : Y(b.l) + 11;
      x.strokeStyle = themeVar('--gold', '#E8B547'); x.beginPath(); x.arc(X(i), yy, 9, 0, 7); x.stroke();
      const txt = m === 'sig' ? 'Signal' : m === 'c1ok' ? t('Candle 1 ikut ✓', 'Candle 1 ✓') : t('Candle 1 lawan ✗', 'Candle 1 ✗');
      x.fillStyle = themeVar('--gold', '#E8B547'); x.font = '700 11px system-ui';
      x.fillText(txt, Math.min(X(i) + 12, W - right - x.measureText(txt).width - 4), top ? yy - 13 : yy + 22);
    }
    x.lineWidth = 1;
  }


  // ---------- Ask AI: chat about the chart (Claude, with the user's own API key) ----------
  const MODEL = 'claude-opus-5-5';
  const SYSTEM = `You are the AI coach inside a personal XAUUSD (gold) chart app for one trader. The app runs the trader's own indicator "SnR Gold v10.1": support/resistance zones from H1 and M15 swings, a signal when a rejection candle (long wick, strong close) touches a zone, EMA50 for direction, a trading session filter, and a risk level LOW/MED/HIGH. The app's own AI study replays about two months of candles, measures how price moved after every past signal, grades new signals A/B/C from the most similar past setups, and checks candle 1 after the signal.

Each user message comes with a JSON block of the app's current state (price, timeframe, nearest zones, recent signals with AI grades and results, the study summary, recent AI updates) and often a picture of the chart. Use them. Refer to concrete things you can see: zones, candles, signals, prices.

How to answer:
- Reply in the language the trader writes in (usually Malay). Plain, friendly words, short paragraphs, no jargon without a short explanation.
- When asked why a setup worked or failed, name the two or three things that mattered most (zone, candle 1, momentum, session, EMA50, news risk) and what to watch next time.
- Be honest about uncertainty. You cannot see the future or news. Never promise profit or tell the trader to raise risk. This is for learning on a demo account.
- If the picture or data is not enough to answer, say what is missing.`;
  let chat = [];
  let pend = [];
  let sending = false;
  const askDlg = document.createElement('dialog');
  askDlg.id = 'askDlg';
  askDlg.innerHTML = `<div class="aiWrap"><div class="aiTop"><h2>Ask AI</h2><div style="display:flex;gap:6px"><button class="aiBtn" id="askKeyB" type="button" aria-label="API key">🔑</button><button class="aiBtn" id="askClose" type="button" aria-label="Close">✕</button></div></div>
    <div id="askKey" hidden class="aiCard" style="margin-top:10px"></div>
    <div id="askLog" style="margin-top:10px;max-height:52vh;overflow-y:auto"></div>
    <div id="askPend" class="aiPlay" style="margin-top:6px"></div>
    <label class="aiNote" style="display:flex;gap:6px;align-items:center;margin:6px 0 0"><input type="checkbox" id="askSnap" checked> <span id="askSnapL"></span></label>
    <div class="aiPlay" style="margin-top:6px;flex-wrap:nowrap">
      <label class="aiBtn" style="display:grid;place-items:center" aria-label="Camera">📷<input id="askCam" type="file" accept="image/*" capture="environment" hidden></label>
      <label class="aiBtn" style="display:grid;place-items:center" aria-label="Upload picture">📎<input id="askFile" type="file" accept="image/*" multiple hidden></label>
      <textarea id="askIn" rows="2" style="flex:1;min-width:0;background:var(--well);color:var(--ink);border:1px solid rgba(var(--goldRGB),.3);border-radius:10px;padding:8px;font:14px system-ui;resize:none"></textarea>
      <button class="aiBtn pri" id="askSend" type="button"></button>
    </div><p class="aiNote" id="askFoot"></p></div>`;
  document.body.appendChild(askDlg);
  const keyGet = () => LS.get('snr.claudeKey', '');
  function askRenderKey() {
    const k = keyGet();
    $('askKey').innerHTML = `<p class="aiP" style="margin:0 0 6px">${t('API key Anthropic anda (disimpan dalam peranti ini sahaja). Dapatkan di platform.claude.com → API keys. Setiap soalan dengan gambar kira-kira RM0.20.', 'Your Anthropic API key (kept on this device only). Get one at platform.claude.com → API keys. Each question with a picture costs about USD 0.05.')}</p>
      <input id="askKeyIn" type="password" autocomplete="off" placeholder="sk-ant-..." value="${k ? '••••••••' : ''}" style="width:100%;box-sizing:border-box;background:var(--well);color:var(--ink);border:1px solid rgba(var(--goldRGB),.3);border-radius:8px;padding:8px">
      <div class="aiPlay"><button class="aiBtn pri" type="button" id="askKeySave">${t('Simpan', 'Save')}</button><button class="aiBtn" type="button" id="askKeyDel">${t('Padam key', 'Remove key')}</button></div>`;
    $('askKeySave').onclick = () => { const v = $('askKeyIn').value.trim(); if (v && !v.startsWith('••')) LS.set('snr.claudeKey', v); $('askKey').hidden = true; askRender(); };
    $('askKeyDel').onclick = () => { localStorage.removeItem('snr.claudeKey'); askRenderKey(); askRender(); };
  }
  function askRender() {
    $('askSnapL').textContent = t('Hantar gambar chart semasa sekali', 'Send a picture of the current chart too');
    $('askSend').textContent = sending ? '…' : t('Hantar', 'Send');
    $('askIn').placeholder = t('Tanya tentang chart…', 'Ask about the chart…');
    $('askFoot').textContent = keyGet() ? t('Guna Claude Opus 5.5. Untuk belajar sahaja, bukan nasihat kewangan.', 'Uses Claude Opus 5.5. For learning only, not financial advice.') : t('Tekan 🔑 untuk masukkan API key Anthropic dulu.', 'Tap 🔑 to enter your Anthropic API key first.');
    const log = $('askLog');
    log.innerHTML = chat.length ? chat.map((m) => `<div class="aiCard" style="${m.role === 'user' ? 'background:var(--goldBg);margin-left:30px' : 'margin-right:16px'}">${m.role === 'assistant' ? '<b style="color:var(--gold)">AI</b><br>' : ''}${(m.imgs || []).map((u) => `<img src="${u}" alt="" style="max-width:140px;border-radius:6px;display:block;margin-bottom:6px">`).join('')}<div class="aiP" style="white-space:pre-wrap;margin:0">${esc(m.text)}</div></div>`).join('')
      : `<p class="aiNote">${t('Contoh: "Kenapa setup SELL tadi gagal?", "Zone mana paling kuat sekarang?", atau upload screenshot TradingView awak.', 'Try: "Why did the last SELL fail?", "Which zone is strongest now?", or upload a TradingView screenshot.')}</p>`;
    log.scrollTop = log.scrollHeight;
    $('askPend').innerHTML = pend.map((u, k) => `<span style="position:relative"><img src="${u}" alt="" style="height:54px;border-radius:6px"><button type="button" data-pr="${k}" aria-label="Remove" style="position:absolute;top:-6px;right:-6px;border-radius:50%;border:0;width:20px;height:20px">✕</button></span>`).join('');
    $('askPend').querySelectorAll('[data-pr]').forEach((b) => (b.onclick = () => { pend.splice(+b.dataset.pr, 1); askRender(); }));
  }
  function openAsk(prefill) {
    askRender();
    if (prefill) $('askIn').value = prefill;
    if (!askDlg.open) askDlg.showModal();
    if (!keyGet()) { askRenderKey(); $('askKey').hidden = false; }
  }
  $('askClose').onclick = () => askDlg.close();
  $('askKeyB').onclick = () => { askRenderKey(); $('askKey').hidden = !$('askKey').hidden; };
  function readImg(file) {
    return new Promise((ok, bad) => {
      const r = new FileReader();
      r.onload = () => { const im = new Image(); im.onload = () => { const k = Math.min(1, 1400 / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); ok(c.toDataURL('image/jpeg', 0.85)); }; im.onerror = bad; im.src = r.result; };
      r.onerror = bad; r.readAsDataURL(file);
    });
  }
  async function addFiles(e) { for (const f of e.target.files) { try { pend.push(await readImg(f)); } catch (err) {} } e.target.value = ''; askRender(); }
  $('askCam').onchange = addFiles; $('askFile').onchange = addFiles;
  // v41: with SnR Gold hidden, the questions are about Zone Fresh only
  const ZF_SYS = `\n\nIMPORTANT: the older SnR Gold indicator is hidden now. The trader follows ONE setup, "Zone Fresh", and wants it improved, not replaced. Rules: an H1 swing candle (5 candles each side) is the H1 zone, the M5 candle that made its high/low is the M5 zone; enter at the first touch of a zone price has not come back to; cut loss only when an H1 candle closes with more than half of its body outside the H1 zone and the body longer than the wick after it; no entry from 1 hour before to 2 hours after NFP, CPI and FOMC. It is not proven profitable: 2025 lost, 2026 made a little at +30 pips, close to random entries. Say so when it matters. Do not suggest another setup unless asked.`;
  function zfContext() {
    const R = window.ZF && ZF.state.R, B = A.view, lc = B.length ? B[B.length - 1].c : 0, r2 = (x) => +x.toFixed(2), sd = (d) => (d > 0 ? 'BUY' : 'SELL');
    const one = (s) => ({ time_myt: mytDate(s.t * 1000), side: sd(s.d), entry: r2(s.e), cut_loss_if_h1_closes_past: r2(s.far), session: s.sess, result: s.st === 1 ? 'reached +' + ZF.opt.tp + ' pips' : s.st === 2 ? 'cut loss ' + Math.round(s.pips) + ' pips' : 'running' });
    const z = window.ZoneAI && ZoneAI.state.res;
    return { now_myt: mytDate(Date.now()), symbol: A.S.src === 'binance' && !A.demo ? 'PAXGUSDT (tracks gold, a few USD off broker XAUUSD)' : 'XAUUSD', price: lc, timeframe: A.S.tf, setup: 'Zone Fresh', fresh_zones: R ? ZoneCore.fresh(R, lc, 5, ZF.opt.after).map((q) => ({ side: sd(q.d), m5_edge: r2(q.near), h1_low: r2(q.z.lo), h1_high: r2(q.z.hi) })) : [], recent_setups: R ? R.sigs.slice(-8).map(one) : [], ai_study: z ? { setups: z.n, exits_net_pips: z.exits.map((e) => ({ close_at: e.tp, reached_pct: Math.round(e.w), older_70pct: Math.round(e.a), newest_30pct: Math.round(e.b) })), filters_in_use: ZoneAI.state.rules.map(ZoneAI.ruleText) } : null, demo: window.Demo ? { balance: r2(Demo.state.bal), open: Demo.state.open.length } : null };
  }
  function context() {
    if (!A.S.snrOn) return zfContext();
    const res = A.res, B = A.view, last = B[B.length - 1];
    const sigs = res ? res.signals.slice(-6).map((s) => { const ai = signalInfo(s); const q = res.closed.find((x) => x.t === s.t && x.side === s.side); return { time_myt: mytDate(s.t * 1000), side: s.side === 1 ? 'BUY' : 'SELL', risk: s.risk, zone: s.zoneTf, fresh_zone: s.fresh, entry: +s.en.toFixed(2), sl: +s.sl.toFixed(2), tp1: +s.tp1.toFixed(2), ai_grade: ai && ai.grade, candle1_ok: ai && ai.c1, ai_skip: ai && ai.skip, result_R: q ? +q.result.r.toFixed(2) : null }; }) : [];
    const lc = last ? last.c : 0;
    const zones = res ? res.zones.slice().sort((a, b) => Math.abs((a.lo + a.hi) / 2 - lc) - Math.abs((b.lo + b.hi) / 2 - lc)).slice(0, 4).map((z) => ({ type: z.side === 1 ? 'support' : 'resistance', tf: z.tf, low: +z.lo.toFixed(2), high: +z.hi.toFixed(2), risk: z.risk })) : [];
    const st = study ? { setups_studied: study.n, trading_days: study.tradingDays, worked_rate: +study.goodRate.toFixed(2), candle1_with_you_worked: +study.c1w.g.toFixed(2), candle1_against_worked: +study.c1a.g.toFixed(2), best_entry: mName(study.adopted), conditions: study.cond } : null;
    return { now_myt: mytDate(Date.now()), symbol: A.S.src === 'binance' && !A.demo ? 'PAXGUSDT (tracks gold, a few USD off broker XAUUSD)' : 'XAUUSD', price: lc, timeframe: A.S.tf, mode: A.S.mode, chart_info: res && res.info, nearest_zones: zones, recent_signals: sigs, ai_study: st, recent_ai_updates: feed.slice(0, 5).map((e) => e.en) };
  }
  let SDK = null;
  async function send() {
    const q = $('askIn').value.trim();
    if (sending || (!q && !pend.length)) return;
    const key = keyGet();
    if (!key) { askRenderKey(); $('askKey').hidden = false; return; }
    const imgs = pend.slice(); pend = [];
    if ($('askSnap').checked) { const snap = A.snapshot(); if (snap) imgs.unshift(snap); }
    chat.push({ role: 'user', text: q || t('(gambar)', '(picture)'), imgs });
    const ans = { role: 'assistant', text: '…' };
    chat.push(ans); $('askIn').value = ''; sending = true; askRender();
    try {
      if (!SDK) SDK = (await import('./anthropic-sdk.js?v=28')).default;
      const client = new SDK({ apiKey: key, dangerouslyAllowBrowser: true });
      // earlier turns go as text only; pictures only on the newest question
      const msgs = chat.slice(0, -2).map((m) => ({ role: m.role, content: m.text }));
      const content = imgs.map((u) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: u.split(',')[1] } }));
      content.push({ type: 'text', text: (q || t('Terangkan gambar ini.', 'Explain this picture.')) + '\n\nApp state (JSON):\n' + JSON.stringify(context()) });
      msgs.push({ role: 'user', content });
      const stream = client.beta.messages.stream({
        model: MODEL, max_tokens: 16000, system: A.S.snrOn ? SYSTEM : SYSTEM + ZF_SYS, messages: msgs,
        output_config: { effort: 'medium' },
        betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
      });
      ans.text = '';
      stream.on('text', (d) => { ans.text += d; askRender(); });
      const msg = await stream.finalMessage();
      if (msg.stop_reason === 'refusal') ans.text = (ans.text ? ans.text + '\n\n' : '') + t('(AI tak dapat jawab soalan ini.)', '(The AI could not answer this question.)');
      else if (msg.stop_reason === 'max_tokens') ans.text += '…';
      if (!ans.text) ans.text = t('(Tiada jawapan.)', '(No answer.)');
    } catch (e) {
      const st = e && e.status;
      ans.text = SDK && e instanceof SDK.AuthenticationError || st === 401 ? t('API key tak sah. Tekan 🔑 dan masukkan semula.', 'The API key is not valid. Tap 🔑 and enter it again.')
        : SDK && e instanceof SDK.RateLimitError || st === 429 ? t('Terlalu banyak soalan sekejap. Cuba lagi selepas seminit.', 'Too many questions at once. Try again in a minute.')
        : st === 400 && /credit/i.test(e.message || '') ? t('Kredit API habis. Tambah kredit di platform.claude.com.', 'API credit is used up. Add credit at platform.claude.com.')
        : SDK && e instanceof SDK.APIConnectionError ? t('Tak dapat sambung ke AI. Semak internet.', 'Cannot reach the AI. Check the internet connection.')
        : t('Ralat: ', 'Error: ') + ((e && e.message) || e);
    } finally { sending = false; askRender(); }
  }
  $('askSend').onclick = send;
  $('askIn').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
  const tb2 = $('aiBtn');
  if (tb2) {
    const btn = document.createElement('button');
    btn.className = 'tool'; btn.id = 'askBtn'; btn.setAttribute('aria-label', 'Ask AI');
    btn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/><path d="M8 10h8M8 13h5"/></svg><span class="lbl">Ask AI</span>';
    tb2.parentNode.insertBefore(btn, tb2.nextSibling);
    btn.onclick = () => openAsk('');
  }

  // ---------- hooks from app.js ----------
  let lastSigKey = '';
  window.AI = {
    openTab(k) { openLab(k); },
    newsChanged() { renderCard(); if (dlg.open && tab === 'news') render(); },
    onCompute(initial) {
      if (!zf() && window.AIC) window.AIC.onCompute(initial);
      renderCard();
      if (dlg.open && tab === 'plan') render();
      if (initial) { pickStudy(); if (study && Date.now() - study.at > 6 * 3600e3) setTimeout(() => learn(false), 1500); else if (!study && studies && Object.keys(studies).length) setTimeout(() => learn(false), 1500); }
      const res = view(); if (!res || !study || initial || A.replay) { if (res && res.signals.length) { const s = res.signals[res.signals.length - 1]; lastSigKey = s.t + ':' + s.side; } return; }
      explainNew(false);
      const L = liveSetup(); if (!L) return;
      const key = L.s.t + ':' + L.s.side;
      if (key !== lastSigKey && L.age === 0) {
        lastSigKey = key;
        const msg = () => `${L.s.side === 1 ? 'BUY' : 'SELL'} · ${liveSetup().how ? liveSetup().how + ' · ' : ''}${L.skip ? '' : `Entry ${fmt(L.en)} ${slW()} ${fmt(L.sl)} TP ${fmt(L.tp)} · `}${L.up}/${L.near.length} ${t('setup serupa menjadi', 'similar setups worked')}`;
        if (!zf()) notify('AI: ' + msg(), 'ai-' + key); addFeed(msg, L.s.side === 1 ? 'buy' : 'sell');
      }
      if (L.age === 1 && L.c1 === true && !warned.has(key)) {
        warned.add(key);
        addFeed(() => t(`Candle 1 ikut arah: ${pct(study.c1w.g)} setup macam ni menjadi.`, `Candle 1 went your way: ${pct(study.c1w.g)} of setups like this worked.`) + (study.adopted === 'confirm' ? ' ' + t('Entry pada harga tutup candle 1.', 'Entry at candle 1 close.') : ''), 'ok');
      }
      if (L.age === 1 && L.c1 === false && !warned.has(key)) {
        warned.add(key);
        const msg = () => t(`Candle 1 lawan arah. Cuma ${pct(study.c1a.g)} setup macam ni menjadi. `, `Candle 1 went against you. Only ${pct(study.c1a.g)} of setups like this worked. `) + (zf() ? t('Cut loss kekal: bila H1 tutup pecah zone.', 'The cut loss stays: when H1 closes broken past the zone.') : t('Pertimbang keluar awal.', 'Consider exiting early.'));
        notify('AI: ' + msg(), 'ai-c1-' + key); addFeed(msg, 'warn');
      }
    },
    learn, open: openLab, signalInfo, t, notify, mytDate, skey, liveCx,
    addFeed: (fn, kind) => addFeed(fn, kind),
    get study() { return study; },
  };
  renderCard();
  // top-down context: load soon after start, refresh every 10 minutes
  setTimeout(() => refreshCtx(false).then(() => { renderCard(); if (dlg.open && tab === 'map') render(); }), 4000);
  setInterval(() => { if (!document.hidden) refreshCtx(false).then(() => { renderCard(); if (dlg.open && tab === 'map') render(); }); }, 10 * 60e3);
  // learn on start (if the last study is old) and every 6 hours while the app is open
  setTimeout(() => { if (!study || Date.now() - study.at > 6 * 3600e3) learn(false); }, 8000);
  setInterval(() => { if (!document.hidden && (!study || Date.now() - study.at > 6 * 3600e3)) learn(false); }, 10 * 60e3);
})();
