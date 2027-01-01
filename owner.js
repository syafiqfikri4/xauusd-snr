// AI Owner: the AI acting as the trader. It runs the indicator on three modes at once in the background
// (Scalping M5, Intraday M15, Swing H1), gives every signal its higher-mode context (with or against the last
// Intraday and Swing signal, inside a Swing zone), and learns from about 5 weeks of history which small filters help.
// A filter is only used if it is better on the older 70% of the data AND on the newest 30% it did not learn from.
// Small filters it applies itself (with a Cancel button); exit and target changes wait for the trader's Agree.
// It never changes lot size or risk. Saturday 06:00 Malaysia time it writes a weekly report.
(function () {
  const A = window.APP;
  if (!A || !window.SnR) return;
  const T = (ms, en) => (window.AI && AI.t ? AI.t(ms, en) : en);
  const TF = SnR.TF_SEC, PIP = 0.1;
  const now = () => Math.floor(Date.now() / 1000);
  const myt = (t) => new Date((t + 8 * 3600) * 1000);
  const weekKey = (t) => { const d = myt(t); const wd = (d.getUTCDay() + 6) % 7; return new Date(d.getTime() - wd * 86400e3).toISOString().slice(0, 10); };
  const weekStart = (wk) => Date.parse(wk + 'T00:00:00Z') / 1000 - 8 * 3600;
  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage full */ } },
  };
  const LANES = [
    { mode: 'Scalping', tf: 'M5', max: 2, n: 1500, learnN: 8000, key: 'lnS', short: 'Scalp' },
    { mode: 'Intraday', tf: 'M15', max: 1, n: 1500, learnN: 4000, key: 'lnI', short: 'Intra' },
    { mode: 'Swing', tf: 'H1', max: 1, n: 1500, learnN: 2500, key: 'lnW', short: 'Swing', minBal: 300 },
  ];
  let O = Object.assign({ rules: [], blocked: [], sugg: [], reports: {}, test: null, lastLearn: 0, tpR: {}, seenRep: '' }, LS.get('snr.owner', {}));
  const save = () => LS.set('snr.owner', O);
  const cache = {};            // mode -> { tf, bars, res, lastT, list }
  let learning = false, refreshing = false, msg = '';

  // ---------- features every signal gets ----------
  const sessOf = (t) => { const h = myt(t).getUTCHours(); return h >= 7 && h < 15 ? 'Asia' : h >= 15 && h < 20 ? 'London' : h >= 20 || h < 2 ? 'New York' : 'Late'; };
  // compact list of a lane's signals for context lookups
  const sigList = (res, tf) => res.signals.map((s) => ({ te: s.t + TF[tf], side: s.side, lo: s.zoneLo, hi: s.zoneHi }));
  function ctxFrom(lists, t, side, price) {
    const last = (L, win) => { let b = null; if (L) for (const s of L) { if (s.te > t) break; if (t - s.te <= win) b = s; } return b; };
    const li = last(lists.Intraday, 86400), ls = last(lists.Swing, 5 * 86400);
    const swz = !!(lists.Swing && price != null && lists.Swing.some((s) => s.te <= t && t - s.te <= 5 * 86400 && price >= s.lo - 3 && price <= s.hi + 3));
    return { intra: li ? (li.side === side ? 'with' : 'against') : 'none', swing: ls ? (ls.side === side ? 'with' : 'against') : 'none', swz };
  }
  const liveLists = () => ({ Intraday: cache.Intraday && cache.Intraday.list, Swing: cache.Swing && cache.Swing.list });
  function featOf(te, side, price, zoneTf, lists) {
    return Object.assign({ sess: sessOf(te), zone: zoneTf, side }, ctxFrom(lists || liveLists(), te, side, price));
  }
  const KEYS = ['sess', 'zone', 'intra', 'swing', 'swz', 'side'];
  function ruleText(r) {
    const v = r.v, W = { with: ['ikut arah', 'with'], against: ['lawan arah', 'against'], none: ['tiada signal', 'no signal'] };
    const ms = { sess: 'sesi ' + v, zone: 'zone ' + v, intra: 'Intraday ' + (W[v] || [v])[0], swing: 'Swing ' + (W[v] || [v])[0], swz: v ? 'dalam zone Swing' : 'luar zone Swing', side: v === 1 ? 'BUY' : 'SELL' }[r.k];
    const en = { sess: v + ' session', zone: v + ' zone', intra: 'Intraday ' + (W[v] || [, v])[1], swing: 'Swing ' + (W[v] || [, v])[1], swz: v ? 'inside a Swing zone' : 'outside Swing zones', side: v === 1 ? 'BUY' : 'SELL' }[r.k];
    return T('Langkau ' + r.mode + ' bila ' + ms, 'Skip ' + r.mode + ' when ' + en);
  }
  const ruleHit = (mode, f) => O.rules.find((r) => r.mode === mode && f && f[r.k] === r.v) || null;

  // ---------- lanes: the indicator on each mode, in the background ----------
  async function laneData(L, n) {
    const raw = await A.get(L.tf, n), bars = raw.filter((b) => b.done !== false);
    if (bars.length < 100) return null;
    const z = SnR.zoneTfs(L.tf, { mode: L.mode, useB: true }), span = bars[bars.length - 1].t - bars[0].t, htf = {};
    for (const tf of new Set([z.a, z.b].filter((x) => x !== L.tf))) htf[tf] = (await A.get(tf, Math.min(5000, Math.ceil(span / TF[tf]) + 80))).filter((b) => b.done !== false);
    const res = SnR.run(bars, L.tf, htf, Object.assign({}, A.engSettings(), { mode: L.mode }));
    return { tf: L.tf, bars, res, lastT: bars[bars.length - 1].t, list: sigList(res, L.tf) };
  }
  // v41: the three old SnR modes only run when one is switched on in the demo settings (or SnR Gold is shown)
  const laneOn = (L) => !!(window.Demo && Demo.state && Demo.state.set[L.key]), anyLane = () => LANES.some(laneOn);
  async function refresh() {
    if (refreshing || A.replay || A.demo || (!anyLane() && !A.S.snrOn)) return;
    refreshing = true;
    try {
      const t = now();
      for (const L of LANES) {
        const c = cache[L.mode];
        if (c && t < c.lastT + 2 * TF[L.tf] + 5) continue;          // no new closed bar on this lane yet
        try { const d = await laneData(L, L.n); if (d) cache[L.mode] = d; } catch (e) { /* source down: try next time */ }
      }
    } finally { refreshing = false; }
  }

  // signals from all lanes that the demo can trade (newest closed bars only; the demo keeps track of what it has seen)
  function entries() {
    const out = [];
    for (const L of LANES) {
      const c = cache[L.mode]; if (!c || !laneOn(L)) continue;
      const B = c.bars, sec = TF[L.tf];
      const st = window.AI && AI.study, confirm = st && st.adopted === 'confirm' && st.tf === L.tf && st.mode === L.mode;
      const onChart = A.S.tf === L.tf && A.S.mode === L.mode && A.res;
      for (const s of c.res.signals) {
        const eb = confirm ? B[s.i + 1] : B[s.i];
        if (!eb || eb.t !== (confirm ? s.t + sec : s.t)) continue;
        const te = eb.t + sec;
        const cs = onChart ? A.res.signals.find((x) => x.t === s.t && x.side === s.side) : null;
        const ai = cs && window.AI && AI.signalInfo ? AI.signalInfo(cs) : null;
        const r0 = Math.abs(s.en - s.sl), tpR0 = r0 > 0 ? Math.abs(s.tp1 - s.en) / r0 : 1, tpR = O.tpR[L.mode] || tpR0, rk = (eb.c - s.sl) * s.side;
        const f = featOf(te, s.side, eb.c, s.zoneTf);
        out.push({ key: 'L:' + L.mode + ':' + L.tf + ':' + s.t + ':' + s.side, lane: L, mode: L.mode, t: te, side: s.side, price: eb.c, sl: s.sl, tp: eb.c + s.side * tpR * rk, rk, r0, tpR,
          slPips: rk / PIP, grade: ai && ai.grade, skip: !!(ai && ai.rule), c1bad: confirm && (eb.c - B[s.i].c) * s.side <= 0, own: ruleHit(L.mode, f), f,
          setup: L.short + ' · ' + s.zoneTf + ' zone', risk: s.risk, tf: L.tf });
      }
    }
    return out.sort((a, b) => a.t - b.t);
  }

  // for the chart: the AI's view of any signal the indicator draws
  const ciCache = new Map();
  function chartInfo(s) {
    const sec = TF[A.S.tf]; if (!sec) return null;
    const key = A.S.tf + A.S.mode + s.t + ':' + s.side + ':' + (cache.Intraday ? cache.Intraday.lastT : 0) + ':' + O.rules.length + ':' + (cache.Swing ? cache.Swing.lastT : 0);
    let v = ciCache.get(key);
    if (!v) {
      const f = featOf(s.t + sec, s.side, s.en, s.zoneTf), r = ruleHit(A.S.mode, f), M = { with: '✓', against: '✗' };
      const parts = [];
      if (A.S.mode !== 'Intraday' && M[f.intra]) parts.push('Intra ' + M[f.intra]);
      if (A.S.mode !== 'Swing' && M[f.swing]) parts.push('Swing ' + M[f.swing]);
      v = { f, rule: r, skip: !!r, why: r ? ruleText(r) : '', tag: parts.join(' ') };
      if (ciCache.size > 400) ciCache.clear();
      ciCache.set(key, v);
    }
    return v;
  }

  // ---------- learning ----------
  function simulate(L, d, lists, spr) {
    const B = d.bars, items = [], ks = [1, 1.5, 2];
    for (const s of d.res.signals) {
      const i = s.i, eb = B[i]; if (!eb || eb.t !== s.t) continue;
      const r0 = Math.abs(s.en - s.sl), cur = r0 > 0 ? Math.abs(s.tp1 - s.en) / r0 : 1, rk = (eb.c - s.sl) * s.side;
      if (!(rk >= 0.5 * r0) || rk < 3 * spr) continue;
      const te = eb.t + TF[L.tf], R = {}, X = {};
      for (const k of [cur].concat(ks)) {
        const tp = eb.c + s.side * k * rk; let r = null, j = i + 1;
        for (; j < B.length && j <= i + 60; j++) {
          const b = B[j], adv = s.side === 1 ? b.l : b.h, fav = s.side === 1 ? b.h : b.l;
          if ((adv - s.sl) * s.side <= 0) { r = -1; break; }
          if ((fav - tp) * s.side >= 0) { r = k; break; }
        }
        if (r == null) { if (j - i <= 60 && j >= B.length) { r = undefined; } else { j = Math.min(B.length - 1, i + 60); r = (B[j].c - eb.c) * s.side / rk; } }
        if (r === undefined) break;                       // trade still running at the end of the data
        const nm = k === cur ? 'cur' : 'k' + k;
        R[nm] = r - spr / rk; X[nm] = B[Math.min(j, B.length - 1)].t + TF[L.tf];
      }
      if (R.cur === undefined || R.k2 === undefined) continue;
      items.push({ te, f: featOf(te, s.side, eb.c, s.zoneTf, lists), R, X, slPips: rk / PIP, mode: L.mode, max: L.max });
    }
    return items;
  }
  const avg = (a, k) => (a.length ? a.reduce((x, it) => x + it.R[k], 0) / a.length : 0);
  function fitRules(mode, train, test, k) {
    const chosen = [], blocked = new Set(O.blocked);
    let trK = train, teK = test;
    for (let round = 0; round < 3; round++) {
      let best = null;
      for (const key of KEYS) {
        const vals = [...new Set(train.map((x) => x.f[key]))];
        for (const v of vals) {
          if (blocked.has(mode + ':' + key + ':' + v) || chosen.some((r) => r.k === key && r.v === v)) continue;
          const sTr = trK.filter((x) => x.f[key] === v), sTe = teK.filter((x) => x.f[key] === v);
          const kTr = trK.filter((x) => x.f[key] !== v), kTe = teK.filter((x) => x.f[key] !== v);
          if (sTr.length < 8 || sTe.length < 3 || kTr.length < 0.5 * train.length) continue;
          const gTr = avg(kTr, k) - avg(trK, k), gTe = avg(kTe, k) - avg(teK, k);
          if (avg(sTr, k) < 0 && avg(sTe, k) < 0 && gTr >= 0.05 && gTe >= 0.03 && (!best || gTr > best.gTr)) best = { k: key, v, gTr, gTe, n: sTr.length + sTe.length, sR: avg(sTr.concat(sTe), k) };
        }
      }
      if (!best) break;
      chosen.push(best);
      trK = trK.filter((x) => x.f[best.k] !== best.v); teK = teK.filter((x) => x.f[best.k] !== best.v);
    }
    return { chosen, trK, teK };
  }
  // what the demo would make per week with these trades, keeping each mode's open-trade limit
  function weeklyPct(items, lot, bal) {
    if (items.length < 2 || !(bal > 0)) return null;
    const weeks = Math.max(1, (items[items.length - 1].te - items[0].te) / (7 * 86400)), open = {};
    let usd = 0, n = 0;
    for (const x of items) {
      const k = O.tpR[x.mode] ? 'k' + O.tpR[x.mode] : 'cur', o = (open[x.mode] || []).filter((tx) => tx > x.te);
      if (o.length >= x.max) { open[x.mode] = o; continue; }
      o.push(x.X[k]); open[x.mode] = o; usd += x.R[k] * x.slPips * lot * 10; n++;
    }
    return { pct: usd / weeks / bal * 100, perWeek: n / weeks };
  }

  async function learn(why) {
    if (learning || A.replay || A.demo || !anyLane()) return O.test;
    learning = true; msg = T('AI sedang belajar 3 mode…', 'AI is studying 3 modes…'); paint();
    try {
      const data = {};
      for (const L of LANES) { try { data[L.mode] = await laneData(L, L.learnN); } catch (e) { data[L.mode] = null; } }
      if (!data.Scalping) { msg = T('Data tak dapat dimuat. Cuba lagi nanti.', 'Could not load data. Try again later.'); return O.test; }
      const lists = { Intraday: data.Intraday ? data.Intraday.list : null, Swing: data.Swing ? data.Swing.list : null };
      const Dm = window.Demo && Demo.state, set = Dm ? Dm.set : { spread: 3, tWeek: 13 }, spr = (set.spread || 3) * PIP;
      const lot = window.Demo && Demo.lotNow ? Demo.lotNow() : 0.01, bal = Dm ? Dm.bal : 100;
      const test = { at: now(), why: why || '', modes: {}, added: [], removed: [], realistic: null, from: 0, to: 0 };
      const oldRules = O.rules.slice(), newRules = [], allKept = [];
      for (const L of LANES.slice(0, 2)) {
        const d = data[L.mode]; if (!d) continue;
        const items = simulate(L, d, lists, spr); if (items.length < 20) { test.modes[L.mode] = { n: items.length, few: true }; continue; }
        const cut = Math.floor(items.length * 0.7), train = items.slice(0, cut), unseen = items.slice(cut);
        const kNow = O.tpR[L.mode] ? 'k' + O.tpR[L.mode] : 'cur';
        const base = { tr: avg(train, kNow), te: avg(unseen, kNow) };
        const fit = fitRules(L.mode, train, unseen, kNow);
        for (const c of fit.chosen) newRules.push({ mode: L.mode, k: c.k, v: c.v, gTr: c.gTr, gTe: c.gTe, n: c.n, sR: c.sR });
        const kept = fit.trK.concat(fit.teK);
        allKept.push(...kept);
        // exits: is another TP (in R) better on old AND unseen data?
        const exits = ['cur', 'k1', 'k1.5', 'k2'].map((k) => ({ k, tr: avg(fit.trK, k), te: avg(fit.teK, k), w: kept.length ? kept.filter((x) => x.R[k] > 0).length / kept.length : 0 }));
        const nowE = exits.find((e) => e.k === kNow), bestE = exits.filter((e) => e.k !== kNow && e.k !== 'cur').sort((a, b) => b.tr - a.tr)[0];
        const groups = [];
        for (const key of KEYS) for (const v of [...new Set(items.map((x) => x.f[key]))]) {
          const a = train.filter((x) => x.f[key] === v), b = unseen.filter((x) => x.f[key] === v);
          groups.push({ k: key, v, n: a.length + b.length, tr: avg(a, kNow), te: avg(b, kNow), nTe: b.length });
        }
        test.modes[L.mode] = { groups, n: items.length, nTr: train.length, nTe: unseen.length, days: Math.round((items[items.length - 1].te - items[0].te) / 86400), base, after: { tr: avg(fit.trK, kNow), te: avg(fit.teK, kNow), n: kept.length }, exits, kNow, cand: KEYS.length };
        if (bestE && bestE.tr > nowE.tr + 0.05 && bestE.te > nowE.te + 0.03) {
          const kv = +bestE.k.slice(1), id = 'exit:' + L.mode + ':' + kv;
          if (!O.blocked.includes(id) && !O.sugg.some((s) => s.id === id)) O.sugg.push({ id, kind: 'exit', mode: L.mode, k: kv, from: nowE, to: bestE, at: now() });
        }
        test.from = test.from ? Math.min(test.from, items[0].te) : items[0].te; test.to = Math.max(test.to, items[items.length - 1].te);
      }
      // small changes: the AI applies them itself, the trader can cancel each one
      for (const r of newRules) if (!oldRules.some((o) => o.mode === r.mode && o.k === r.k && o.v === r.v)) { r.at = now(); test.added.push(r); }
      for (const o of oldRules) if (!newRules.some((r) => r.mode === o.mode && r.k === o.k && r.v === o.v)) test.removed.push(o);
      O.rules = newRules.map((r) => Object.assign({}, oldRules.find((o) => o.mode === r.mode && o.k === r.k && o.v === r.v) || {}, r));
      // realistic weekly % from the data (with the AI filters)
      allKept.sort((a, b) => a.te - b.te);
      const wp = weeklyPct(allKept, lot, bal);
      test.realistic = wp ? wp.pct : null; test.perWeek = wp ? wp.perWeek : null;
      test.lot = lot; test.bal = bal;
      const tw = set.tWeek || 13, rl = test.realistic;
      O.sugg = O.sugg.filter((s) => s.kind !== 'target');
      if (rl != null && rl > 0.5 && rl < tw - 0.5) {
        const v = Math.max(1, Math.round(rl)), id = 'target:' + v;
        if (!O.blocked.includes(id)) O.sugg.push({ id, kind: 'target', v, from: tw, at: now() });
      }
      O.test = test; O.lastLearn = now(); save(); ciCache.clear();
      for (const r of test.added) if (window.AI && AI.notify) AI.notify('AI: ' + ruleText(r) + ' · ' + T('Batal di Laporan kalau tak setuju', 'Cancel it in the Report if you disagree'), 'own-r-' + r.mode + r.k + r.v);
      msg = '';
      return test;
    } finally { learning = false; paint(); A.redraw && A.redraw(); }
  }

  // ---------- weekly report (Saturday 06:00 Malaysia time) ----------
  function dueWeek() {
    const t = now(), d = myt(t), wd = d.getUTCDay(), h = d.getUTCHours();
    return (wd === 6 && h >= 6) || wd === 0 ? weekKey(t) : weekKey(t - 7 * 86400);
  }
  async function makeReport(wk) {
    const Dm = window.Demo && Demo.state; if (!Dm) return null;
    const t0 = weekStart(wk), t1 = t0 + 7 * 86400, set = Dm.set;
    const b0 = Demo.balAt(t0), b1 = Demo.balAt(t1), trades = Dm.closed.filter((c) => c.tx >= t0 && c.tx < t1);
    const pct = b0 > 0 ? (b1 / b0 - 1) * 100 : 0, days = [];
    for (let i = 0; i < 5; i++) { const a = Demo.balAt(t0 + i * 86400), b = Demo.balAt(t0 + (i + 1) * 86400); days.push(a > 0 ? (b / a - 1) * 100 : 0); }
    const by = (fn) => { const g = {}; for (const c of trades) { const k = fn(c); if (k == null) continue; (g[k] = g[k] || []).push(c); } return Object.entries(g).map(([k, a]) => ({ k, n: a.length, w: a.filter((c) => c.usd > 0).length / a.length, usd: a.reduce((s, c) => s + c.usd, 0) })); };
    const perMode = by((c) => c.mode || 'Scalping');
    const groups = [].concat(by((c) => c.f && 'sesi ' + c.f.sess), by((c) => c.f && 'zone ' + c.f.zone), by((c) => c.f && 'Intraday ' + c.f.intra), by((c) => c.f && 'Swing ' + c.f.swing)).filter((g) => g.n >= 2 && g.usd < 0).sort((a, b) => a.usd - b.usd).slice(0, 3);
    const rep = { wk, at: now(), b0, b1, pct, pass: trades.length ? pct >= set.tWeek : null, tWeek: set.tWeek, tDay: set.tDay, dayPass: days.filter((x) => x >= set.tDay).length, days, n: trades.length, w: trades.length ? trades.filter((c) => c.usd > 0).length / trades.length : 0, perMode, worst: groups };
    const zs = window.ZoneAI && set.lnF ? ZoneAI.learn() : null;
    const test = anyLane() ? await learn(T('laporan minggu', 'weekly report')) : null;
    if (zs) rep.test = { added: zs.added.map(ZoneAI.ruleText), removed: zs.removed.map(ZoneAI.ruleText), realistic: null };
    if (test) rep.test = rep.test && !test.added.length ? rep.test : { added: test.added.map(ruleText), removed: test.removed.map(ruleText), realistic: test.realistic };
    O.reports[wk] = rep;
    const ks = Object.keys(O.reports).sort(); while (ks.length > 12) delete O.reports[ks.shift()];
    save();
    if (window.AI && AI.notify) AI.notify('📊 ' + T('Laporan AI minggu ' + wk.slice(5) + ': ' + (pct >= 0 ? '+' : '') + pct.toFixed(1) + '% · ' + (rep.pass ? 'LULUS' : rep.pass == null ? 'tiada trade' : 'GAGAL, AI belajar'), 'AI weekly report ' + wk.slice(5) + ': ' + (pct >= 0 ? '+' : '') + pct.toFixed(1) + '% · ' + (rep.pass ? 'PASSED' : rep.pass == null ? 'no trades' : 'FAILED, AI is learning')), 'own-rep-' + wk);
    return rep;
  }
  async function tick() {
    await refresh();
    const Dm = window.Demo && Demo.state; if (!Dm || learning) return;
    const wk = dueWeek();
    if (!O.reports[wk] && Dm.born < weekStart(wk) + 5 * 86400 && now() > weekStart(wk) + 5 * 86400) { await makeReport(wk); return; }
    if (anyLane() && !O.test && now() - (O.tried || 0) > 3600) { O.tried = now(); save(); await learn(T('kali pertama', 'first time')); }
  }

  // ---------- report UI (inside the demo window, tab "Report") ----------
  const fmtR = (v) => (v > 0 ? '+' : '') + v.toFixed(2) + 'R';
  const cl = (v) => (v > 0 ? 'pos' : v < 0 ? 'neg' : '');
  const pctS = (v) => (v == null ? '-' : (v > 0 ? '+' : '') + v.toFixed(1) + '%');
  let painter = null;
  const paint = () => { if (painter) painter(); };
  function reportHtml() {
    const Dm = window.Demo && Demo.state, set = Dm ? Dm.set : {}, wk = Object.keys(O.reports).sort().pop(), rep = wk ? O.reports[wk] : null, te = O.test;
    let h = '';
    if (msg) h += `<p class="dmNote">${msg}</p>`;
    if (rep) {
      O.seenRep = wk; save();
      h += `<div class="aiCard"><h3>${T('Laporan minggu', 'Week report')} ${wk.slice(5)} <span class="dmPill ${rep.pass ? 'dmOn' : rep.pass == null ? 'dmOff' : 'dmWarn'}">${rep.pass ? T('LULUS', 'PASSED') : rep.pass == null ? T('TIADA TRADE', 'NO TRADES') : T('GAGAL', 'FAILED')}</span></h3>
        <div class="aiK"><div><b class="${cl(rep.pct)}">${pctS(rep.pct)}</b><span>${T('sasaran', 'target')} ${rep.tWeek}%</span></div><div><b>${rep.dayPass}/5</b><span>${T('hari capai', 'days hit')} ${rep.tDay}%</span></div><div><b>${rep.n}</b><span>Trade · ${(rep.w * 100).toFixed(0)}% win</span></div></div>
        ${rep.perMode.length ? `<table class="aiT" style="margin-top:6px"><tr><th>Mode</th><th>Trade</th><th>Win</th><th>$</th></tr>${rep.perMode.map((m) => `<tr><td>${m.k}</td><td>${m.n}</td><td>${(m.w * 100).toFixed(0)}%</td><td class="${cl(m.usd)}">${m.usd.toFixed(2)}</td></tr>`).join('')}</table>` : ''}
        <p class="aiP"><b>${T('Kenapa', 'Why')}:</b> ${rep.worst.length ? rep.worst.map((g) => `${A.esc(g.k)} (${g.n} trade, ${g.usd.toFixed(2)}$)`).join(' · ') + ' ' + T('paling banyak rugi.', 'lost the most.') : rep.n ? T('Tiada kumpulan yang jelas rugi.', 'No group clearly lost.') : T('Tiada trade minggu ini.', 'No trades this week.')}</p>
        ${rep.test ? `<p class="aiP"><b>${T('Diuji dan diubah', 'Tested and changed')}:</b> ${rep.test.added.length ? rep.test.added.map(A.esc).join(' · ') : T('tiada perubahan kecil baru', 'no new small change')}${rep.test.removed.length ? ' · ' + T('dibuang', 'removed') + ': ' + rep.test.removed.map(A.esc).join(' · ') : ''}</p>` : ''}
        <p class="aiP"><b>${T('Pelan minggu depan', 'Next week plan')}:</b> ${rep.pass == null ? T('Tiada trade, jadi tiada apa untuk diubah. AI terus pantau.', 'No trades, so nothing to change. The AI keeps watching.') : rep.pass ? T('Kekal cara sama, AI terus pantau.', 'Keep the same way, the AI keeps watching.') : T('Minggu gagal, jadi AI belajar semula dan guna penapis yang lulus ujian. Lot dan risiko tidak dinaikkan untuk kejar sasaran.', 'The week failed, so the AI learned again and uses the filters that passed its tests. Lot and risk are not raised to chase the target.')}</p></div>`;
    } else h += `<div class="aiCard"><h3>${T('Laporan minggu', 'Week report')}</h3><p class="aiNote">${T('Laporan pertama keluar Sabtu 6 pagi selepas seminggu demo berjalan.', 'The first report comes on Saturday 6 AM after a week of demo trading.')}</p></div>`;
    if (window.ZoneAI && set.lnF) h += ZoneAI.html();
    if (anyLane()) {
    // changes the AI made itself
    h += `<div class="aiCard"><h3>${T('Perubahan kecil yang AI buat sendiri', 'Small changes the AI made itself')}</h3>` + (O.rules.length ? O.rules.map((r, i) => `<div class="dmRow"><span>${A.esc(ruleText(r))}<br><span class="aiNote">${T('Setup yang dilangkau', 'Skipped setups')} ${fmtR(r.sR || 0)} · ${T('lama', 'old')} ${fmtR(r.gTr)} · ${T('baru', 'unseen')} ${fmtR(r.gTe)} ${T('lebih baik', 'better')}</span></span><button class="aiBtn" type="button" data-own-cancel="${i}">${T('Batal', 'Cancel')}</button></div>`).join('')
      : `<p class="aiNote">${T('Tiada lagi. AI hanya ubah bila lebih baik pada data lama DAN data baru.', 'None yet. The AI only changes something when it is better on old AND unseen data.')}</p>`) + '</div>';
    // big changes waiting for the trader
    if (O.sugg.length) h += `<div class="aiCard"><h3>${T('Cadangan besar: perlu kamu setuju', 'Big suggestions: need your OK')}</h3>` + O.sugg.map((s, i) => {
      const txt = s.kind === 'exit' ? T(`${s.mode}: tukar TP ke ${s.k}R. Sekarang ${fmtR(s.from.te)} setiap trade pada data baru, dengan ${s.k}R jadi ${fmtR(s.to.te)}. Win rate jadi ${(s.to.w * 100).toFixed(0)}% (sekarang ${(s.from.w * 100).toFixed(0)}%).`, `${s.mode}: change TP to ${s.k}R. Now ${fmtR(s.from.te)} per trade on unseen data, with ${s.k}R it is ${fmtR(s.to.te)}. Win rate becomes ${(s.to.w * 100).toFixed(0)}% (now ${(s.from.w * 100).toFixed(0)}%).`) + (s.to.te < 0 ? ' ' + T('Masih rugi, cuma kurang rugi.', 'Still losing, only less.') : '')
        : T(`Sasaran minggu realistik dari data: ${s.v}% (sekarang ${s.from}%). Setuju tukar, atau kekal ${s.from}% dan AI terus perbaiki.`, `Realistic weekly target from the data: ${s.v}% (now ${s.from}%). Agree to change, or keep ${s.from}% and the AI keeps improving.`);
      return `<p class="aiP">${txt}</p><div class="aiCardBtns" style="grid-template-columns:1fr 1fr"><button class="aiBtn pri" type="button" data-own-yes="${i}">${s.kind === 'target' ? T('Setuju ', 'Agree ') + s.v + '%' : T('Setuju', 'Agree')}</button><button class="aiBtn" type="button" data-own-no="${i}">${s.kind === 'target' ? T('Tak, kekal ', 'No, keep ') + s.from + '%' : T('Tak setuju', 'Disagree')}</button></div>`;
    }).join('') + '</div>';
    // the latest test
    if (te) {
      h += `<div class="aiCard"><h3>${T('Ujian AI terakhir', 'Latest AI test')}</h3><p class="aiNote">${myt(te.at).toISOString().slice(0, 16).replace('T', ' ')} · ${T('data lama 70% → data baru 30% yang AI tak belajar', 'old 70% of data → newest 30% the AI did not learn from')}</p>
        <table class="aiT"><tr><th>Mode</th><th>Setup</th><th>${T('Asal', 'Before')}</th><th>${T('Lepas AI', 'After AI')}</th></tr>${Object.entries(te.modes).map(([m, x]) => x.few ? `<tr><td>${m}</td><td>${x.n}</td><td colspan="2">${T('terlalu sedikit', 'too few')}</td></tr>` : `<tr><td>${m}</td><td>${x.n} · ${x.days} ${T('hari', 'days')}</td><td class="${cl(x.base.te)}">${fmtR(x.base.te)}</td><td class="${cl(x.after.te)}">${fmtR(x.after.te)}</td></tr>`).join('')}</table>
        <p class="aiNote">${T('R purata setiap trade pada data baru, selepas spread. Diuji', 'Average R per trade on unseen data, after spread. Tested')} ${Object.values(te.modes).reduce((a, x) => a + (x.groups ? x.groups.length : 0), 0)} ${T('penapis (sesi, zone, arah Intraday/Swing, zone Swing, BUY/SELL) dan 4 exit (TP sekarang, 1R, 1.5R, 2R).', 'filters (session, zone, Intraday/Swing direction, Swing zone, BUY/SELL) and 4 exits (current TP, 1R, 1.5R, 2R).')}</p>
        <p class="aiP">${T('Anggaran realistik', 'Realistic estimate')}: <b class="${cl(te.realistic || 0)}">${pctS(te.realistic)}</b> ${T('seminggu', 'per week')} (lot ${(te.lot || 0.01).toFixed(2)}, ${T('baki', 'balance')} $${(te.bal || 0).toFixed(0)}, ~${(te.perWeek || 0).toFixed(0)} trade ${T('seminggu', 'a week')}). ${T('Sasaran kekal', 'Target stays')} ${set.tWeek || 13}%.</p>
        <p class="aiNote">${T('AI tak pernah naikkan lot atau risiko untuk kejar sasaran. Lot cuma ikut baki awal bulan.', 'The AI never raises lot or risk to chase the target. Lot only follows the start-of-month balance.')}</p></div>`;
    }
    }
    const past = Object.keys(O.reports).sort().reverse().slice(1, 5);
    if (past.length) h += `<div class="aiCard"><h3>${T('Minggu lepas', 'Past weeks')}</h3><table class="aiT">${past.map((k) => { const r = O.reports[k]; return `<tr><td>${k.slice(5)}</td><td class="${cl(r.pct)}">${pctS(r.pct)}</td><td>${r.pass ? T('LULUS', 'PASSED') : r.pass == null ? '-' : T('GAGAL', 'FAILED')}</td></tr>`; }).join('')}</table></div>`;
    h += `<div class="aiCardBtns"><button class="aiBtn pri" type="button" id="ownLearn" ${learning ? 'disabled' : ''}>${learning ? T('Sedang belajar…', 'Learning…') : T('Belajar sekarang', 'Learn now')}</button></div>`;
    return h;
  }
  function bind(rerender) {
    painter = rerender;
    if (window.ZoneAI) ZoneAI.bind(rerender);
    document.querySelectorAll('[data-own-cancel]').forEach((b) => { b.onclick = () => { const r = O.rules[+b.dataset.ownCancel]; if (!r) return; O.blocked.push(r.mode + ':' + r.k + ':' + r.v); O.rules = O.rules.filter((x) => x !== r); ciCache.clear(); save(); rerender(); A.redraw(); }; });
    document.querySelectorAll('[data-own-yes]').forEach((b) => { b.onclick = () => { const s = O.sugg[+b.dataset.ownYes]; if (!s) return; if (s.kind === 'exit') O.tpR[s.mode] = s.k; else if (window.Demo) { Demo.state.set.tWeek = s.v; Demo.save(); } O.sugg = O.sugg.filter((x) => x !== s); save(); rerender(); }; });
    document.querySelectorAll('[data-own-no]').forEach((b) => { b.onclick = () => { const s = O.sugg[+b.dataset.ownNo]; if (!s) return; O.blocked.push(s.id); O.sugg = O.sugg.filter((x) => x !== s); save(); rerender(); }; });
    const L = document.getElementById('ownLearn'); if (L) L.onclick = () => { if (window.ZoneAI) ZoneAI.learn(); learn(T('diminta', 'asked')).then(rerender); rerender(); };
  }
  // one line for the demo card
  function cardLine() {
    const wk = Object.keys(O.reports).sort().pop();
    const fresh = wk && O.seenRep !== wk;
    const parts = [];
    if (learning) parts.push(T('AI sedang belajar…', 'AI is learning…'));
    const z = window.ZoneAI && !anyLane() ? ZoneAI.state : null, nr = z ? z.rules.length : O.rules.length, ns = z ? (z.res && z.res.sug ? 1 : 0) : O.sugg.length;
    parts.push(nr + ' ' + T('penapis AI', 'AI filters'));
    if (z && ns) parts.push(ns + ' ' + T('cadangan tunggu kamu', 'suggestions wait for you')); else if (!z && O.sugg.length) parts.push(O.sugg.length + ' ' + T('cadangan tunggu kamu', 'suggestions wait for you'));
    return { text: parts.join(' · '), fresh, wk };
  }

  window.Owner = {
    LANES, lanes: () => LANES, cache: (m) => cache[m], entries, refresh, tick, learn, chartInfo, ruleHit, ruleText,
    reportHtml, bind, cardLine, makeReport, get state() { return O; }, tpR: (m) => O.tpR[m],
  };
})();
