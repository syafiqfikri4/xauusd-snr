// AI Control for the SnR Gold monitor.
// 1) Learns "skip rules" from the AI study (setup types that keep losing) and, in AI Auto mode, applies them to the
//    indicator by fading those signals, but never lets quality setups per day fall below the user's minimum.
// 2) Runs the setup discovery (ai-discover.js) and tracks each new setup: paper (shown on the chart, not counted)
//    -> live after 14 days with a positive paper result, or when the user taps "Use now".
// Everything runs on the device. Education only, not financial advice.
(function () {
  'use strict';
  const A = window.APP, AI = window.AI, D = window.AIDiscover;
  if (!A || !AI || !D) return;
  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  };
  const t = (ms, en) => AI.t(ms, en);
  const esc = A.esc, fmt = A.fmt;
  const pct = (x) => Math.round(x * 100) + '%';
  const sR = (r) => (r >= 0 ? '+' : '') + r.toFixed(2) + 'R';
  const DAY = 86400;

  const ctl = Object.assign({ mode: 'auto', minDay: 6, log: [], per: {} }, LS.get('snr.aiCtl', {}));
  // rules and AI setups are kept per chart timeframe (same key as the AI study)
  const PER0 = () => ({ rules: [], blocked: [], setups: [], sugg: [], disc: null, stat: null });
  if (P().setups || P().rules) { // data from app v30 (one set for everything) goes to the current timeframe
    const k = AI.skey(); ctl.per[k] = Object.assign(PER0(), { rules: P().rules || [], blocked: P().blocked || [], setups: P().setups || [], sugg: P().sugg || [], disc: P().disc || null, stat: P().stat || null });
    for (const f of ['rules', 'blocked', 'setups', 'sugg', 'disc', 'stat']) delete ctl[f];
  }
  function P() { const k = AI.skey(); if (!ctl.per[k]) ctl.per[k] = PER0(); return ctl.per[k]; }
  const save = () => LS.set('snr.aiCtl', ctl);

  // ---------- skip rules ----------
  const momB = (f) => (f.mom > 0.5 ? 'with' : f.mom < -0.5 ? 'against' : 'flat');
  const val = (f, k) => (k === 'mom' ? momB(f) : k === 'side' ? (f.side === 1 ? 'BUY' : 'SELL') : f[k]);
  const NAMES = {
    zone: (v) => [`zone ${v}`, `${v} zone`],
    sess: (v) => [`sesi ${v}`, `${v} session`],
    mom: (v) => ({ with: ['momentum ikut arah', 'momentum with you'], flat: ['momentum mendatar', 'flat momentum'], against: ['harga datang laju', 'price rushing in'] }[v]),
    emaOk: (v) => (v ? ['ikut EMA50', 'with EMA50'] : ['lawan EMA50', 'against EMA50']),
    fresh: (v) => (v ? ['zone baru', 'fresh zone'] : ['zone dah diuji', 'tested zone']),
    side: (v) => [v, v],
    lvl: (v) => [`risiko ${['LOW', 'MED', 'HIGH'][v]}`, `${['LOW', 'MED', 'HIGH'][v]} risk`],
    d1: (v) => ['D1 ' + { with: 'ikut arah', against: 'lawan arah', flat: 'mendatar' }[v], 'D1 ' + { with: 'with you', against: 'against you', flat: 'flat' }[v]],
    h4: (v) => ['H4 ' + { with: 'ikut arah', against: 'lawan arah', flat: 'mendatar' }[v], 'H4 ' + { with: 'with you', against: 'against you', flat: 'flat' }[v]],
    h1: (v) => ['H1 ' + { with: 'ikut arah', against: 'lawan arah', flat: 'mendatar' }[v], 'H1 ' + { with: 'with you', against: 'against you', flat: 'flat' }[v]],
  };
  const ruleName = (conds) => { const p = conds.map(([k, v]) => NAMES[k](v)); return { ms: p.map((x) => x[0]).join(' + '), en: p.map((x) => x[1]).join(' + ') }; };
  const hit = (f, r) => r.conds.every(([k, v]) => val(f, k) === v);
  const active = () => (ctl.mode === 'manual' ? [] : P().rules);
  function ruleHit(f) { return active().find((r) => hit(f, r)) || null; }

  // R of an item with the adopted entry method; null = the method takes no trade (e.g. no confirm candle)
  const rOf = (x) => (x.rm === undefined ? x.r : x.rm);
  function measure(items, rules, days) {
    const kept = items.filter((x) => rOf(x) != null && !rules.some((r) => hit(x.f, r)));
    const s = D.stats(kept.map(rOf));
    return { n: kept.length, perDay: kept.length / days, w: s.w, r: s.r };
  }
  function candidates(items) {
    const keys = ['zone', 'sess', 'mom', 'emaOk', 'fresh', 'side', 'lvl', 'd1', 'h4', 'h1'];
    const vals = {};
    for (const k of keys) vals[k] = [...new Set(items.map((x) => val(x.f, k)))].filter((v) => v !== undefined);
    const out = [];
    for (let a = 0; a < keys.length; a++) {
      for (const va of vals[keys[a]]) {
        out.push([[keys[a], va]]);
        for (let b = a + 1; b < keys.length; b++) for (const vb of vals[keys[b]]) out.push([[keys[a], va], [keys[b], vb]]);
      }
    }
    return out;
  }
  // rules that lost on the learning 75% AND on the newest 25%
  function learnRules(study) {
    const items = study.items, cut = study.cut || Math.floor(items.length * 0.75);
    const tr = items.slice(0, cut), te = items.slice(cut);
    const res = [];
    for (const conds of candidates(items)) {
      const m = (l) => D.stats(l.filter((x) => rOf(x) != null && conds.every(([k, v]) => val(x.f, k) === v)).map(rOf));
      const a = m(tr), b = m(te);
      if (a.n < 15 || b.n < 5 || a.r > -0.15 || b.r >= 0) continue;
      const key = conds.map((c) => c.join('=')).join('|');
      res.push(Object.assign({ key, conds, train: a, test: b, harm: -a.r * a.n }, ruleName(conds)));
    }
    res.sort((x, y) => y.harm - x.harm);
    // drop rules that are just a narrower copy of a stronger one
    const keep = [];
    for (const r of res) if (!keep.some((k) => k.conds.every((c) => r.conds.some((d) => d[0] === c[0] && d[1] === c[1])))) keep.push(r);
    return keep.slice(0, 12);
  }
  const aiPerDay = () => P().setups.filter((s) => s.stage === 'live').reduce((a, s) => a + s.perDay, 0);

  function feed(ms, en, kind) { AI.addFeed(() => t(ms, en), kind || 'learn'); }
  function logChange(ms, en, undo) { ctl.log.unshift({ at: Date.now(), ms, en, undo }); ctl.log = ctl.log.slice(0, 30); }

  function applyRules(study) {
    const days = study.tradingDays || study.days || 1, items = study.items;
    const good = learnRules(study);
    // AI-added rules that no longer pass are removed
    for (const r of P().rules.slice()) {
      if (r.by === 'ai' && !good.some((g) => g.key === r.key)) {
        P().rules = P().rules.filter((x) => x !== r);
        logChange(`Buang peraturan "${r.ms}": data baru tak sokong lagi`, `Removed rule "${r.en}": new data no longer supports it`);
      }
    }
    const fresh = good.filter((g) => !P().rules.some((r) => r.key === g.key) && !P().blocked.includes(g.key));
    const before = measure(items, P().rules, days);
    P().sugg = [];
    for (const g of fresh) {
      const after = measure(items, P().rules.concat([g]), days);
      const total = after.perDay + aiPerDay();
      const fits = total >= ctl.minDay;
      const cur = measure(items, P().rules, days);
      const s = Object.assign({}, g, { before: cur, after, fits });
      if (ctl.mode === 'auto' && fits && after.r > cur.r) {
        P().rules.push({ key: g.key, conds: g.conds, ms: g.ms, en: g.en, by: 'ai', at: Date.now(), train: g.train, test: g.test });
        logChange(`Skip "${g.ms}" (${pct(g.train.w)} menang, ${sR(g.train.r)}; data baru ${sR(g.test.r)})`, `Skip "${g.en}" (${pct(g.train.w)} won, ${sR(g.train.r)}; unseen ${sR(g.test.r)})`, { rule: g.key });
        feed(`AI Auto: skip setup "${g.ms}". Purata ${sR(cur.r)} → ${sR(after.r)}, ${(after.perDay + aiPerDay()).toFixed(1)} setup berkualiti sehari.`,
          `AI Auto: skipping "${g.en}" setups. Average ${sR(cur.r)} → ${sR(after.r)}, ${(after.perDay + aiPerDay()).toFixed(1)} quality setups a day.`);
      } else P().sugg.push(s);
    }
    P().stat = { before0: measure(items, [], days), now: measure(items, P().rules, days), days };
    // per zone type: before vs after the AI
    const zones = [...new Set(items.map((x) => x.f.zone))];
    P().stat.zones = zones.map((z) => {
      const l = items.filter((x) => x.f.zone === z);
      const b0 = D.stats(l.map((x) => x.r));
      const a0 = measure(l, P().rules, days);
      return { z, before: b0, after: a0 };
    });
  }

  // ---------- new setups ----------
  let disc = null; // last discovery data (in memory) for paper tracking
  function track(data) {
    const now = Date.now() / 1000;
    const out = D.discover(data);
    disc = out;
    const N = data.B.length;
    // update tracked setups with the latest candles
    for (const s of P().setups) {
      const occ = D.occurrences(out.M[s.side], s.mask, 12, N, 3).filter((i) => !isNaN(out.R[s.side][i]));
      s.all = D.stats(occ.map((i) => out.R[s.side][i]));
      s.perDay = +(occ.length / out.days).toFixed(2);
      const paper = occ.filter((i) => data.B[i].t >= s.foundAt);
      s.paper = D.stats(paper.map((i) => out.R[s.side][i]));
      if (s.stage === 'paper' && now - s.foundAt >= 14 * DAY && s.paper.n >= 5 && s.paper.r > 0) {
        s.stage = 'live'; s.liveAt = Date.now();
        feed(`Setup AI "${s.ms}" lulus 2 minggu paper (${s.paper.n} trade, ${sR(s.paper.r)}). Sekarang LIVE di chart.`, `AI setup "${s.en}" passed 2 weeks of paper (${s.paper.n} trades, ${sR(s.paper.r)}). Now LIVE on the chart.`, 'ok');
      }
      if ((s.paper.n >= 8 && s.paper.r < -0.2) || (s.all.n >= 30 && s.all.r < -0.05)) {
        s.stage = 'dropped';
        feed(`Setup AI "${s.ms}" dibuang: keputusan terbaru negatif (${sR(s.paper.n >= 8 ? s.paper.r : s.all.r)}).`, `AI setup "${s.en}" dropped: recent results are negative (${sR(s.paper.n >= 8 ? s.paper.r : s.all.r)}).`, 'warn');
      }
    }
    P().setups = P().setups.filter((s) => s.stage !== 'dropped' || Date.now() - (s.droppedAt || (s.droppedAt = Date.now())) < 7 * DAY * 1000);
    for (const f of out.found) {
      if (P().setups.some((s) => s.id === f.id)) continue;
      if (P().setups.filter((s) => s.stage !== 'dropped').length >= 6) break;
      P().setups.push(Object.assign({}, f, { stage: 'paper', foundAt: Math.floor(now), paper: { n: 0, w: 0, r: 0 } }));
      feed(`AI jumpa setup baru: ${f.side === 1 ? 'BUY' : 'SELL'} "${f.ms}". Data lama ${pct(f.train.w)} (${sR(f.train.r)}), data baru ${pct(f.test.w)} (${sR(f.test.r)}). Mula paper 2 minggu.`,
        `AI found a new setup: ${f.side === 1 ? 'BUY' : 'SELL'} "${f.en}". Learning data ${pct(f.train.w)} (${sR(f.train.r)}), unseen ${pct(f.test.w)} (${sR(f.test.r)}). Starting 2 weeks of paper.`, 'learn');
    }
    const sides = out.found.map((f) => f.side);
    P().disc = { at: Date.now(), tried: out.tried, passed: out.passedTrain, found: out.found.length, days: out.days, sell: sides.filter((x) => x === -1).length, buy: sides.filter((x) => x === 1).length, move: data.B.length ? data.B[data.B.length - 1].c - data.B[0].c : 0 };
  }

  // called by ai.js after every study
  function afterLearn(ctx) {
    try {
      track({ B: ctx.B, atr: ctx.r.atr, ema: ctx.r.ema, rec: ctx.r.rec, spread: ctx.spread, cx: ctx.cx });
      applyRules(ctx.study);
      save();
      lastLive = '';
      onCompute(true);
    } catch (e) { console.warn('AI control', e); }
  }

  // ---------- AI setups on the live chart ----------
  let sigs = [], lastLive = '';
  function onCompute(initial) {
    const res = A.res;
    sigs = [];
    if (!res || !res.rec || !P().setups.length) return;
    const B = A.closedBars, data = { B, atr: res.atr, ema: res.ema, rec: res.rec, cx: AI.liveCx() };
    if (B.length !== res.atr.length) return;
    for (const s of P().setups) {
      if (s.stage === 'dropped') continue;
      for (const o of D.scan(data, s, Math.max(12, B.length - 400))) sigs.push(Object.assign(o, { stage: s.stage, ms: s.ms, nm: s.en, all: s.all }));
    }
    sigs.sort((a, b) => a.i - b.i);
    const last = sigs[sigs.length - 1];
    if (!initial && !A.replay && last && last.i === B.length - 1) {
      const key = last.id + ':' + last.t;
      if (key !== lastLive) {
        lastLive = key;
        const sd = last.side === 1 ? 'BUY' : 'SELL';
        const st = last.stage === 'live' ? '' : ' (paper)';
        feed(`◆ Setup AI${st}: ${sd} "${last.ms}". Entry ${fmt(last.en)} · SL ${fmt(last.sl)} · TP ${fmt(last.tp)}`, `◆ AI setup${st}: ${sd} "${last.nm}". Entry ${fmt(last.en)} · SL ${fmt(last.sl)} · TP ${fmt(last.tp)}`, last.side === 1 ? 'buy' : 'sell');
        if (last.stage === 'live' && AI.notify) AI.notify(`AI ◆ ${sd}: ${t(last.ms, last.nm)} · Entry ${fmt(last.en)} SL ${fmt(last.sl)} TP ${fmt(last.tp)}`, 'aic-' + key);
      }
    } else if (initial && last) lastLive = last.id + ':' + last.t;
  }

  // ---------- UI (tabs inside the AI Lab dialog) ----------
  const modeName = (m) => ({ manual: t('Manual', 'Manual'), suggest: t('AI cadang', 'AI suggests'), auto: t('AI Auto', 'AI Auto') }[m]);
  function quality() {
    const st = P().stat; if (!st) return null;
    const live = aiPerDay();
    const paper = P().setups.filter((x) => x.stage === 'paper').reduce((a, x) => a + x.perDay, 0);
    return { snr: st.now.perDay, ai: live, paper, total: st.now.perDay + live, r: st.now.r, r0: st.before0.r, n0: st.before0.perDay };
  }
  function ctlTab() {
    const q = quality();
    let h = `<div class="aiCard"><h3>${t('Mod indicator', 'Indicator mode')}</h3><div class="aiTabs" style="margin:4px 0 8px">${['manual', 'suggest', 'auto'].map((m) => `<button type="button" data-mode="${m}" class="${ctl.mode === m ? 'on' : ''}">${modeName(m)}</button>`).join('')}</div>
      <p class="aiNote" style="margin:0">${ctl.mode === 'manual' ? t('Manual: semua signal SnR ditunjuk seperti biasa. AI cuma beri gred.', 'Manual: every SnR signal is shown as usual. The AI only grades them.')
        : ctl.mode === 'suggest' ? t('AI cadang: AI cari setup yang selalu rugi dan cadangkan. Awak tekan Guna kalau setuju.', 'AI suggests: the AI finds setup types that keep losing and suggests skipping them. Tap Apply if you agree.')
        : t('AI Auto: AI pudarkan setup yang selalu rugi sendiri, hanya bila ia juga rugi pada data baru. Setiap perubahan dicatat dan boleh Undo.', 'AI Auto: the AI fades setup types that keep losing by itself, only when they also lose on unseen data. Every change is logged and can be undone.')}</p>
      <div style="display:flex;align-items:center;gap:8px;margin-top:8px"><label for="aicMin" class="aiP" style="margin:0">${t('Minimum setup berkualiti sehari', 'Minimum quality setups a day')}</label>
      <input id="aicMin" type="number" min="1" max="20" step="1" value="${ctl.minDay}" style="width:64px;height:32px;border-radius:8px;border:1px solid rgba(var(--goldRGB),.35);background:var(--well);color:#fff;padding:0 8px;font-size:15px"></div>
      <p class="aiNote">${t('AI tak akan buang setup kalau bilangan jatuh bawah nombor ni.', 'The AI never skips setups if that would take the count below this number.')}</p></div>`;
    if (!P().stat) return h + `<div class="aiCard"><p class="aiP">${t('Tekan "Belajar semula" dalam tab pertama supaya AI kaji dulu.', 'Run a study first (first tab).')}</p></div>`;
    h += `<div class="aiCard"><h3>${t('Setup berkualiti sehari', 'Quality setups a day')}</h3><div class="aiK"><div><b>${q.snr.toFixed(1)}</b><span>SnR</span></div><div><b style="color:#b388ff">${q.ai.toFixed(1)}</b><span>${t('setup AI (live)', 'AI setups (live)')}</span></div><div><b>${q.total.toFixed(1)}</b><span>${t('jumlah', 'total')}</span></div></div>
      <p class="aiNote">${t('Purata setiap setup SnR', 'Average per SnR setup')}: ${sR(q.r0)} → <b style="color:${q.r >= q.r0 ? '#4cc9b0' : '#ff8a87'}">${sR(q.r)}</b> ${t('dengan cara entry AI dan peraturan skip', 'with the AI entry method and skip rules')}.</p>${q.paper ? `<p class="aiNote"><span style="color:#b388ff">◆ ${t('Setup AI paper', 'AI setups on paper')}: +${q.paper.toFixed(1)} ${t('sehari', 'a day')}</span> ${t('(nampak di chart, belum dikira sampai lulus paper)', '(shown on the chart, not counted until they pass paper)')}</p>` : ''}${q.total < ctl.minDay ? `<div class="aiWarn" style="background:#2a2414;border-color:#6b5420;margin:6px 0 0">${t(`Bawah minimum ${ctl.minDay} sehari, jadi AI tak buang setup SnR lagi.${q.paper ? ` Bila setup AI paper lulus, jumlah naik ke ~${(q.total + q.paper).toFixed(1)} sehari.` : ''}`, `Below the minimum of ${ctl.minDay} a day, so the AI skips no SnR setups yet.${q.paper ? ` When the AI paper setups pass, this rises to ~${(q.total + q.paper).toFixed(1)} a day.` : ''}`)}</div>` : ''}</div>`;
    if (P().rules.length) h += `<div class="aiCard"><h3>${t('Peraturan skip aktif', 'Active skip rules')}</h3>${P().rules.map((r) => `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:5px 0;border-top:1px solid var(--line2)"><span class="aiP" style="margin:0">${esc(t(r.ms, r.en))}<br><span class="aiNote">${r.by === 'ai' ? 'AI' : t('Awak', 'You')} · ${t('data lama', 'learning')} ${sR(r.train.r)} · ${t('data baru', 'unseen')} ${sR(r.test.r)}</span></span><button type="button" class="aiBtn" data-undo="${esc(r.key)}">Undo</button></div>`).join('')}</div>`;
    if (P().sugg.length) h += `<div class="aiCard"><h3>${ctl.mode === 'auto' ? t('Tak diguna (jaga minimum)', 'Not applied (keeps the minimum)') : t('Cadangan AI', 'AI suggestions')}</h3>${P().sugg.slice(0, 5).map((s) => `<div style="padding:6px 0;border-top:1px solid var(--line2)"><p class="aiP" style="margin:0">${t('Skip', 'Skip')} <b>${esc(t(s.ms, s.en))}</b></p><p class="aiNote" style="margin:2px 0 4px">${t('Data lama', 'Learning')} ${s.train.n} · ${pct(s.train.w)} · ${sR(s.train.r)} · ${t('data baru', 'unseen')} ${sR(s.test.r)}. ${t('Kesan', 'Effect')}: ${(s.before.perDay + aiPerDay()).toFixed(1)} → ${(s.after.perDay + aiPerDay()).toFixed(1)} ${t('sehari', 'a day')}, ${sR(s.before.r)} → ${sR(s.after.r)}${s.fits ? '' : ' · ' + t('bawah minimum', 'below the minimum')}</p><button type="button" class="aiBtn" data-apply="${esc(s.key)}">${t('Guna', 'Apply')}</button></div>`).join('')}</div>`;
    if (P().stat.zones && P().stat.zones.length) h += `<div class="aiCard"><h3>${t('Setup lama diperbaiki', 'Old setups improved')}</h3><table class="aiT"><tr><th>Setup</th><th>${t('Sebelum', 'Before')}</th><th>${t('Selepas AI', 'With AI')}</th></tr>${P().stat.zones.map((z) => `<tr><td>${t('Rejection zone ', 'Rejection ')}${esc(z.z)}</td><td>${pct(z.before.w)} · ${sR(z.before.r)}</td><td style="color:${z.after.r >= z.before.r ? '#4cc9b0' : '#ff8a87'}">${pct(z.after.w)} · ${sR(z.after.r)}</td></tr>`).join('')}</table><p class="aiNote">${t('Selepas AI = cara entry AI + peraturan skip, pada data 2 bulan.', 'With AI = AI entry method + skip rules, on the 2-month data.')}</p></div>`;
    if (ctl.log.length) h += `<div class="aiCard"><h3>${t('Log perubahan', 'Change log')}</h3>${ctl.log.slice(0, 8).map((e) => `<p class="aiP">• <span class="aiNote">${AI.mytDate(e.at)}</span> ${esc(t(e.ms, e.en))}</p>`).join('')}</div>`;
    return h;
  }
  const STAGES = ['found', 'old', 'unseen', 'paper', 'live'];
  function pipe(s) {
    const at = s.stage === 'live' ? 4 : 3;
    const lab = [t('Jumpa', 'Found'), t('Data lama', 'Old data'), t('Data baru', 'Unseen'), t('Paper 2 minggu', 'Paper 2 wk'), 'Live'];
    return `<div style="display:flex;gap:4px;margin:6px 0">${STAGES.map((_, k) => `<div style="flex:1;text-align:center;font-size:11px;padding:5px 2px;border-radius:6px;background:${k < at ? 'var(--upBg)' : k === at ? 'var(--goldBg)' : 'var(--well)'};color:${k < at ? '#7fe0d4' : k === at ? 'var(--goldHi)' : '#8a8f98'};font-weight:${k === at ? 700 : 500}">${lab[k]}</div>`).join('')}</div>`;
  }
  function setupTab() {
    let h = `<div class="aiCard"><h3>${t('Macam mana AI cipta setup', 'How the AI invents setups')}</h3><p class="aiNote" style="margin:0">${t('AI pecahkan setiap candle kepada blok mudah: TF kecil (zone, sweep, wick, engulfing, pullback EMA50, breakout, momentum, sesi) dan TF besar (trend D1/H4, H1 pecah struktur, pullback EMA50 H1, level swing H4, sweep high/low semalam). Kemudian cuba gabungan 2-3 blok. Hanya gabungan yang untung pada data lama DAN data baru disimpan, kemudian diuji 2 minggu secara paper sebelum jadi live.', 'The AI breaks each candle into simple blocks: small TF (zone, sweep, wick, engulfing, EMA50 pullback, breakout, momentum, session) and higher TF (D1/H4 trend, H1 structure break, H1 EMA50 pullback, H4 swing level, sweep of the previous day high/low). Then it tries combinations of 2-3 blocks. Only combinations that made money on old AND unseen data are kept, then paper-tested for 2 weeks before going live.')}</p>`;
    if (P().disc) {
      const d = P().disc;
      h += `<p class="aiNote">${t(`Kajian terakhir: ${d.tried} gabungan diuji, ${d.passed} lulus data lama, ${d.found} lulus data baru.`, `Last search: ${d.tried} combinations tried, ${d.passed} passed old data, ${d.found} passed unseen data.`)}${d.found && (d.sell === 0 || d.buy === 0) ? ' ' + t(`Semua yang lulus ialah ${d.buy ? 'BUY' : 'SELL'}: harga ${d.move < 0 ? 'turun' : 'naik'} ${Math.abs(d.move).toFixed(0)} dalam tempoh ini, jadi AI akan semak semula bila pasaran berubah.`, `Everything that passed is ${d.buy ? 'BUY' : 'SELL'}: price ${d.move < 0 ? 'fell' : 'rose'} ${Math.abs(d.move).toFixed(0)} over this period, so the AI rechecks as the market changes.`) : ''}</p>`;
    }
    h += '</div>';
    const list = P().setups.filter((s) => s.stage !== 'dropped');
    if (!list.length) h += `<div class="aiCard"><p class="aiP">${t('Belum ada setup baru yang lulus. AI cuba lagi setiap kali belajar.', 'No new setup has passed yet. The AI tries again at every study.')}</p></div>`;
    for (const s of list) {
      const sd = s.side === 1 ? 'BUY' : 'SELL';
      h += `<div class="aiCard"><p class="aiP" style="margin:0"><b style="color:#b388ff">◆ ${sd} · ${esc(t(s.ms, s.en))}</b></p>${pipe(s)}
        <p class="aiNote" style="margin:0">${t('Data lama', 'Old data')} ${s.train.n} · ${pct(s.train.w)} · ${sR(s.train.r)} · ${t('data baru', 'unseen')} ${s.test.n} · ${pct(s.test.w)} · ${sR(s.test.r)} · ${s.perDay}/${t('hari', 'day')}</p>
        <p class="aiNote" style="margin:2px 0 6px">${s.stage === 'live' ? t('Live: dikira dalam setup berkualiti dan beri notifikasi.', 'Live: counted as a quality setup and sends alerts.') : t(`Paper sejak ${AI.mytDate(s.foundAt * 1000)}: ${s.paper.n} trade${s.paper.n ? ', ' + pct(s.paper.w) + ' · ' + sR(s.paper.r) : ''}. Live selepas 14 hari jika untung.`, `Paper since ${AI.mytDate(s.foundAt * 1000)}: ${s.paper.n} trades${s.paper.n ? ', ' + pct(s.paper.w) + ' · ' + sR(s.paper.r) : ''}. Goes live after 14 days if positive.`)}</p>
        ${s.stage === 'paper' ? `<button type="button" class="aiBtn" data-live="${esc(s.id)}">${t('Guna sekarang', 'Use now')}</button> ` : `<button type="button" class="aiBtn" data-paper="${esc(s.id)}">${t('Balik ke paper', 'Back to paper')}</button> `}<button type="button" class="aiBtn" data-drop="${esc(s.id)}">${t('Buang', 'Remove')}</button></div>`;
    }
    h += `<div class="aiCard"><h3>${t('Had jujur', 'Honest limits')}</h3><p class="aiNote" style="margin:0">${t('Banyak gabungan diuji, jadi ada yang nampak bagus secara kebetulan. Sebab tu setiap setup mesti lulus data baru dan paper dulu. Setup AI cuma dalam app ini; Pine di TradingView tak berubah sendiri.', 'Many combinations are tried, so some look good by luck. That is why each setup must pass unseen data and paper first. AI setups live only in this app; the Pine script on TradingView does not change by itself.')}</p></div>`;
    return h;
  }
  function bind(root, rerender) {
    root.querySelectorAll('[data-mode]').forEach((b) => (b.onclick = () => {
      ctl.mode = b.dataset.mode;
      logChange(`Mod ditukar ke ${modeName(ctl.mode)}`, `Mode changed to ${modeName(ctl.mode)}`);
      if (ctl.mode === 'auto' && AI.study) applyRules(AI.study);
      save(); A.redraw(); rerender();
    }));
    const mi = root.querySelector('#aicMin');
    if (mi) mi.onchange = () => {
      const v = Math.max(1, Math.min(20, Math.round(+mi.value || 6)));
      ctl.minDay = v;
      // when the minimum goes up, AI rules are dropped (newest first) until the count fits again
      if (AI.study && P().stat) {
        while (P().rules.some((r) => r.by === 'ai') && measure(AI.study.items, P().rules, P().stat.days).perDay + aiPerDay() < v) {
          const r = P().rules.filter((x) => x.by === 'ai').pop(); P().rules = P().rules.filter((x) => x !== r);
          logChange(`Buang "${r.ms}" untuk capai minimum ${v} sehari`, `Removed "${r.en}" to reach the minimum of ${v} a day`);
        }
        applyRules(AI.study);
      }
      save(); A.redraw(); rerender();
    };
    root.querySelectorAll('[data-undo]').forEach((b) => (b.onclick = () => {
      const r = P().rules.find((x) => x.key === b.dataset.undo); if (!r) return;
      P().rules = P().rules.filter((x) => x !== r);
      if (!P().blocked.includes(r.key)) P().blocked.push(r.key);
      logChange(`Undo: "${r.ms}" ditunjuk semula (AI tak akan skip lagi)`, `Undo: "${r.en}" shown again (the AI will not skip it again)`);
      if (AI.study) applyRules(AI.study);
      save(); A.redraw(); rerender();
    }));
    root.querySelectorAll('[data-apply]').forEach((b) => (b.onclick = () => {
      const s = P().sugg.find((x) => x.key === b.dataset.apply); if (!s) return;
      P().rules.push({ key: s.key, conds: s.conds, ms: s.ms, en: s.en, by: 'user', at: Date.now(), train: s.train, test: s.test });
      P().blocked = P().blocked.filter((k) => k !== s.key);
      logChange(`Awak guna: skip "${s.ms}"`, `You applied: skip "${s.en}"`);
      if (AI.study) applyRules(AI.study);
      save(); A.redraw(); rerender();
    }));
    const set = (id, fn) => { const s = P().setups.find((x) => x.id === id); if (s) { fn(s); save(); onCompute(true); A.redraw(); rerender(); } };
    root.querySelectorAll('[data-live]').forEach((b) => (b.onclick = () => set(b.dataset.live, (s) => { s.stage = 'live'; s.liveAt = Date.now(); logChange(`Setup AI "${s.ms}" dijadikan live oleh awak`, `You set AI setup "${s.en}" live`); })));
    root.querySelectorAll('[data-paper]').forEach((b) => (b.onclick = () => set(b.dataset.paper, (s) => { s.stage = 'paper'; })));
    root.querySelectorAll('[data-drop]').forEach((b) => (b.onclick = () => set(b.dataset.drop, (s) => { s.stage = 'dropped'; s.droppedAt = Date.now(); logChange(`Setup AI "${s.ms}" dibuang oleh awak`, `You removed AI setup "${s.en}"`); })));
  }
  function cardLine() {
    const q = quality();
    const paper = P().setups.filter((s) => s.stage === 'paper').length;
    return `${t('Mod', 'Mode')}: <b>${modeName(ctl.mode)}</b>${q ? ` · ${q.total.toFixed(1)} ${t('setup berkualiti/hari', 'quality setups/day')}` : ''}${paper ? ` · <span style="color:#b388ff">◆ ${paper} ${t('setup AI paper', 'AI setups on paper')}</span>` : ''}`;
  }

  window.AIC = {
    afterLearn, onCompute, ruleHit, ctlTab, setupTab, bind, cardLine,
    get mode() { return ctl.mode; },
    signals: () => sigs,
  };
  // first run after an update: the AI has no discovery yet, so study now instead of waiting 6 hours
  setTimeout(() => { if (A.S.snrOn && !P().disc && !A.replay) AI.learn(false); }, 9000);
})();
