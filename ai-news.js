// AI News for the SnR Gold monitor.
// Reads the economic calendar that a GitHub Action saves every hour (news/thisweek.json + news/history.json,
// from the free Forex Factory weekly feed), warns before high-impact USD news, shades news windows on the chart,
// and studies how gold moved around past news and big spike candles (spikes count as news even if the
// calendar does not list them). Gives a BUY / SELL % from that history. Education only, not financial advice.
(function () {
  'use strict';
  const A = window.APP;
  if (!A) return;
  const $ = (id) => document.getElementById(id);
  const esc = A.esc || ((s) => String(s));
  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  };
  const lang = () => LS.get('snr.aiLang', 'ms');
  const t = (ms, en) => (lang() === 'ms' ? ms : en);
  const pct = (x) => Math.round(x * 100) + '%';
  const MIN = 60;
  const TF_SEC = (window.SnR && SnR.TF_SEC) || { M1: 60, M5: 300, M15: 900, H1: 3600, H4: 14400 };

  // ---------- calendar ----------
  let cal = LS.get('snr.newsCal', []);   // [{t, title, country, impact, forecast, previous, actual}]
  let loadedAt = 0, loadErr = '';
  const RAW = 'https://raw.githubusercontent.com/syafiqfikri4/xauusd-snr/main/';
  async function getJson(url) {
    const r = await fetch(url + '?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) throw new Error(r.status + ' ' + url);
    return r.json();
  }
  async function load() {
    try {
      const out = new Map();
      for (const f of ['news/history.json', 'news/thisweek.json']) {
        // the GitHub copy updates as soon as the hourly job saves it; the site copy is the fallback
        try { const d = await getJson(RAW + f).catch(() => getJson(f)); for (const e of d.events || []) out.set(e.country + '|' + e.title + '|' + e.t, e); } catch (e) { loadErr = e.message; }
      }
      if (out.size) { cal = [...out.values()].sort((a, b) => a.t - b.t); LS.set('snr.newsCal', cal.slice(-1500)); loadErr = ''; }
      loadedAt = Date.now();
    } catch (e) { loadErr = e.message; }
    tick();
  }
  const isUsd = (e) => e.country === 'USD';
  const major = (e) => isUsd(e) && e.impact === 'High';
  const watch = (e) => isUsd(e) && (e.impact === 'High' || e.impact === 'Medium');

  const TYPES = [
    ['NFP', /non-farm|\bnfp\b/i], ['CPI', /\bcpi\b/i], ['PPI', /\bppi\b/i], ['FOMC', /fomc|federal funds|fed chair|powell|monetary policy/i],
    ['PCE', /\bpce\b/i], ['GDP', /\bgdp\b/i], ['Retail', /retail sales/i], ['Claims', /jobless|unemployment claims/i],
    ['Jobs', /unemployment rate|adp|jolts|employment|earnings/i], ['ISM', /\bism\b|\bpmi\b/i],
  ];
  const typeOf = (title) => { for (const [k, re] of TYPES) if (re.test(title)) return k; return 'Other'; };
  const typeName = (k) => ({ Spike: t('Spike (tiada dalam kalendar)', 'Spike (not in calendar)'), Other: t('News lain', 'Other news'), ALL: t('news (semua jenis)', 'news (all types)') }[k] || k);
  // for these, a LOWER number is good for USD
  const lowerGood = (title) => /unemployment|jobless|claims/i.test(title);
  const num = (s) => { if (!s) return null; const m = String(s).replace(/,/g, '').match(/-?\d+(\.\d+)?/); return m ? parseFloat(m[0]) : null; };
  // +1: gold usually up (USD weaker than expected), -1: gold usually down, 0 unknown
  function goldBias(e) {
    const a = num(e.actual), f = num(e.forecast);
    if (a == null || f == null || a === f) return 0;
    const usdGood = lowerGood(e.title) ? a < f : a > f;
    return usdGood ? -1 : 1;
  }

  const nowS = () => Math.floor(Date.now() / 1000);
  const mytHM = (s) => { const d = new Date((s + 8 * 3600) * 1000); return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0'); };
  const dayName = (s) => {
    const d = new Date((s + 8 * 3600) * 1000), n = new Date((nowS() + 8 * 3600) * 1000);
    const diff = Math.round((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate())) / 864e5);
    if (diff === 0) return t('Hari ni', 'Today');
    if (diff === 1) return t('Esok', 'Tomorrow');
    if (diff === -1) return t('Semalam', 'Yesterday');
    return (lang() === 'ms' ? ['Ahad', 'Isnin', 'Selasa', 'Rabu', 'Khamis', 'Jumaat', 'Sabtu'] : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'])[d.getUTCDay()];
  };
  const inTxt = (sec) => {
    if (sec < 0) return t(Math.round(-sec / 60) + ' min lepas', Math.round(-sec / 60) + ' min ago');
    if (sec < 3600) return Math.max(1, Math.round(sec / 60)) + ' min';
    if (sec < 86400) return Math.floor(sec / 3600) + t(' jam ', 'h ') + Math.round((sec % 3600) / 60) + 'm';
    return Math.round(sec / 86400) + t(' hari', ' days');
  };
  const shortName = (e) => { const k = e.type || typeOf(e.title); if (k !== 'Other') return k; const w = e.title.replace(/[^A-Za-z ]/g, ' ').trim().split(/\s+/); return w.length > 1 ? w.map((x) => x[0]).join('').toUpperCase().slice(0, 4) : e.title.slice(0, 8); };

  // normal candle size: ATR, but never below 60% of the median ATR (weekend PAXG candles are tiny, so a
  // normal Monday candle would otherwise look like a 20x spike)
  const medCache = new WeakMap();
  function baseAtr(atr, k) {
    let m = medCache.get(atr);
    if (m == null) { const v = atr.filter((x) => x > 0).slice(-3000).sort((a, b) => a - b); m = v.length ? v[v.length >> 1] : 0; medCache.set(atr, m); }
    const a = atr[k] || 0;
    return Math.max(a, 0.6 * m);
  }
  // ---------- bars helpers ----------
  function idxAtOrAfter(B, ts) {
    let lo = 0, hi = B.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (B[m].t < ts) lo = m + 1; else hi = m; }
    return lo;
  }
  // the bar in which the news came out (bar open <= news time < bar close)
  function barOfNews(B, ts, sec) {
    let i = idxAtOrAfter(B, ts);
    if (i < B.length && B[i].t === ts) return i;
    i -= 1;
    return i >= 0 && ts - B[i].t < sec ? i : -1;
  }

  // ---------- the study ----------
  // B: bars, atr: ATR per bar, items: SnR setups from the AI study ({t, good, R}), sec: bar size in seconds
  function study(B, atr, items, sec) {
    if (!B || B.length < 50) return null;
    const k1h = Math.max(1, Math.round(3600 / sec));
    const from = B[0].t, to = B[B.length - 1].t;
    const ev = [];
    for (const e of cal) if (watch(e) && e.t >= from && e.t <= to) ev.push({ t: e.t, title: e.title, type: typeOf(e.title), impact: e.impact, bias: goldBias(e), src: 'cal' });
    // spikes: a candle 3x bigger than normal with no calendar news within 1 hour
    let lastSpike = -1e12;
    for (let i = 15; i < B.length; i++) {
      const a = baseAtr(atr, i - 1); if (!(a > 0)) continue;
      if (B[i].h - B[i].l >= 3 * a && B[i].t - lastSpike > 3600) {
        lastSpike = B[i].t;
        if (!ev.some((e) => Math.abs(e.t - B[i].t) <= 3600)) ev.push({ t: B[i].t, title: 'Spike', type: 'Spike', impact: 'High', bias: 0, src: 'spike' });
      }
    }
    ev.sort((a, b) => a.t - b.t);
    const rows = [];
    for (const e of ev) {
      const i = barOfNews(B, e.t, sec);
      if (i < 1 || i + k1h >= B.length) continue;
      const b = B[i], a = baseAtr(atr, i - 1) || 1;
      const c1 = Math.sign(b.c - b.o);
      const end = B[i + k1h].c, move = end - b.o;
      let hh = -Infinity, ll = Infinity;
      for (let k = i; k <= i + k1h; k++) { hh = Math.max(hh, B[k].h); ll = Math.min(ll, B[k].l); }
      rows.push({ t: e.t, type: e.type, src: e.src, bias: e.bias, c1, cont: c1 !== 0 && Math.sign(end - b.c) === c1, up: move > 0, pips: Math.abs(move) / 0.1, rangeX: (hh - ll) / a, agree: e.bias !== 0 ? Math.sign(move) === e.bias : null });
    }
    const agg = (l) => {
      const n = l.length, s = l.filter((x) => x.bias !== 0);
      return { n, cont: n ? l.filter((x) => x.cont).length / n : 0, up: n ? l.filter((x) => x.up).length / n : 0, pips: n ? l.reduce((p, x) => p + x.pips, 0) / n : 0, rangeX: n ? l.reduce((p, x) => p + x.rangeX, 0) / n : 0, surN: s.length, sur: s.length ? s.filter((x) => x.agree).length / s.length : 0 };
    };
    const byType = { ALL: agg(rows) };
    for (const k of [...new Set(rows.map((x) => x.type))]) byType[k] = agg(rows.filter((x) => x.type === k));
    // SnR setups taken shortly before news (news lands while the trade is open)
    const evT = rows.map((x) => x.t).concat(ev.filter((e) => !rows.some((r) => r.t === e.t)).map((e) => e.t)).sort((a, b) => a - b);
    const nextEv = (ts) => { const j = idxAtOrAfter(evT.map((x) => ({ t: x })), ts - 5 * MIN); return j < evT.length ? evT[j] : null; };
    const grp = (l) => ({ n: l.length, g: l.length ? l.filter((x) => x.good).length / l.length : 0, r: l.length ? l.reduce((p, x) => p + (x.R && x.R.close != null ? x.R.close : x.r || 0), 0) / l.length : 0 });
    const near = [], far = [];
    for (const it of items || []) { const e = nextEv(it.t); (e != null && e - it.t <= 60 * MIN ? near : far).push(it); }
    const wins = [15, 30, 60].map((w) => {
      const l = (items || []).filter((it) => { const e = nextEv(it.t); return e != null && e - it.t <= w * MIN; });
      return { w, ...grp(l) };
    });
    const base = grp(items || []);
    let avoid = 30;
    for (const x of wins) if (x.n >= 6 && x.g < base.g - 0.05) avoid = x.w;
    return { at: Date.now(), from, to, calN: ev.filter((e) => e.src === 'cal').length, spikeN: ev.filter((e) => e.src === 'spike').length, n: rows.length, byType, near: grp(near), far: grp(far), base, wins, avoid, recent: rows.slice(-8).reverse() };
  }

  // ---------- live ----------
  let ns = null; // the latest news study (set by ai.js)
  function stat(type) {
    if (!ns) return null;
    const s = ns.byType[type];
    return s && s.n >= 5 ? { s, type } : ns.byType.ALL && ns.byType.ALL.n >= 5 ? { s: ns.byType.ALL, type: 'ALL' } : null;
  }
  function nextEvents(n) { const now = nowS(); return cal.filter((e) => watch(e) && e.t >= now - 60 * MIN).slice(0, n || 6); }
  function live() {
    const now = nowS(), B = A.view, res = A.res;
    const sec = TF_SEC[A.S.tf] || 300;
    const out = { next: null, released: null, spike: null };
    const up = cal.filter((e) => watch(e) && e.t > now);
    if (up.length) out.next = up[0];
    const rel = cal.filter((e) => watch(e) && e.t <= now && now - e.t <= 60 * MIN);
    if (rel.length) {
      const e = rel[rel.length - 1], i = B && B.length ? barOfNews(B, e.t, sec) : -1;
      const done = i >= 0 && B[i].done !== false && i < B.length;
      const c1 = done ? Math.sign(B[i].c - B[i].o) : 0;
      const st = stat(typeOf(e.title));
      let buy = null;
      if (st && c1) buy = c1 > 0 ? st.s.cont : 1 - st.s.cont;
      out.released = { e, c1, buy, st, bias: goldBias(e), pips: done ? Math.abs(B[i].c - B[i].o) / 0.1 : 0 };
    }
    if (B && res && res.atr && B.length > 2) {
      const i = B.length - 1, b = B[i].done === false ? B[i - 1] : B[i], j = B[i].done === false ? i - 1 : i, a = baseAtr(res.atr, j - 1);
      if (a > 0 && b.h - b.l >= 3 * a && now - b.t < 30 * MIN && !rel.length) out.spike = { t: b.t, x: (b.h - b.l) / a, dir: Math.sign(b.c - b.o) };
    }
    return out;
  }

  // ---------- header pill + warnings ----------
  const warned = new Set(LS.get('snr.newsWarned', []));
  function warn(key, txt) {
    if (warned.has(key)) return;
    warned.add(key); LS.set('snr.newsWarned', [...warned].slice(-60));
    const b = $('banner');
    if (b) { b.textContent = txt; b.style.background = '#7f1d1d'; b.style.display = 'block'; setTimeout(() => (b.style.display = 'none'), 15000); }
    if (A.S.notif) {
      if (A.beep) A.beep();
      if ('serviceWorker' in navigator && window.Notification && Notification.permission === 'granted') navigator.serviceWorker.ready.then((r) => r.showNotification('SnR News', { body: txt, tag: key })).catch(() => {});
    }
  }
  function pill() {
    let el = $('newsPill');
    if (!el) {
      const ref = $('spdMini'); if (!ref) return;
      el = document.createElement('button'); el.id = 'newsPill'; el.type = 'button';
      el.style.cssText = 'margin-left:6px;font-family:inherit;font-weight:600;font-size:12px;border-radius:99px;padding:2px 8px;border:1px solid var(--line,#3D3D3A);background:transparent;color:var(--ink2,#C2C0B6);cursor:pointer;white-space:nowrap';
      el.onclick = () => { if (window.AI && window.AI.openTab) window.AI.openTab('news'); };
      ref.parentNode.insertBefore(el, ref.nextSibling);
    }
    const L = live(), now = nowS();
    if (L.released) {
      const e = L.released.e;
      el.textContent = '📰 ' + shortName(e) + ' ' + inTxt(e.t - now);
      el.style.color = '#fca5a5'; el.style.borderColor = '#7f1d1d'; el.hidden = false;
    } else if (L.next && L.next.t - now < 3 * 3600) {
      const e = L.next, soon = e.t - now < 60 * MIN;
      el.textContent = '📰 ' + shortName(e) + ' ' + inTxt(e.t - now);
      el.style.color = soon && major(e) ? '#fca5a5' : ''; el.style.borderColor = soon && major(e) ? '#7f1d1d' : ''; el.hidden = false;
    } else el.hidden = true;
    if (L.next && major(L.next)) {
      const e = L.next, s = e.t - now, av = ns ? ns.avoid : 30;
      if (s <= av * MIN && s > 0) warn('w' + e.t + e.title, t(`News dalam ${inTxt(s)}: ${e.title} (impak tinggi). AI: jangan entry baru dari ${mytHM(e.t - av * MIN)} hingga ${mytHM(e.t + 15 * MIN)}.`, `News in ${inTxt(s)}: ${e.title} (high impact). AI: no new entries from ${mytHM(e.t - av * MIN)} to ${mytHM(e.t + 15 * MIN)}.`));
    }
    if (L.released && L.released.c1 && L.released.buy != null && major(L.released.e)) {
      const r = L.released, sd = r.buy >= 0.5 ? 'BUY' : 'SELL', p = Math.max(r.buy, 1 - r.buy);
      warn('r' + r.e.t + r.e.title, t(`${r.e.title} dah keluar. Candle pertama ${r.c1 > 0 ? 'naik' : 'turun'} ${Math.round(r.pips)} pip. Sejarah: ${sd} ${pct(p)} (${r.st.s.n} kali).`, `${r.e.title} is out. First candle ${r.c1 > 0 ? 'up' : 'down'} ${Math.round(r.pips)} pips. History: ${sd} ${pct(p)} (${r.st.s.n} times).`));
    }
  }
  function tick() { try { pill(); } catch (e) {} if (window.AI && window.AI.newsChanged) window.AI.newsChanged(); }

  // ---------- pieces used by ai.js and app.js ----------
  // news windows to shade on the chart (high-impact USD only)
  function windows() { const av = ns ? ns.avoid : 30; return cal.filter(major).map((e) => ({ t0: e.t - av * MIN, t1: e.t + 15 * MIN, t: e.t, label: shortName(e) })); }
  // a SnR signal close to high-impact news (news within 45 min after, or 10 min before)
  function nearSignal(ts) { const e = cal.find((x) => major(x) && x.t - ts <= 45 * MIN && x.t - ts >= -10 * MIN); return e ? shortName(e) : null; }
  // what news happened while this trade was open (within 60 min after entry)?
  function nearTrade(ts, B, i, atr) {
    const e = cal.find((x) => watch(x) && x.t - ts >= -5 * MIN && x.t - ts <= 60 * MIN);
    if (e) return { kind: 'cal', name: e.title, mins: Math.round((e.t - ts) / 60) };
    if (B && atr) for (let k = i + 1; k < Math.min(B.length, i + 13); k++) { const a = baseAtr(atr, k - 1); if (a > 0 && B[k].h - B[k].l >= 3 * a) return { kind: 'spike', mins: Math.round((B[k].t - ts) / 60), x: (B[k].h - B[k].l) / a }; }
    return null;
  }

  function bar(buy, dim) {
    const b = Math.round(buy * 100), s = 100 - b;
    const g = dim ? '#3f6f4f' : '#22c55e', r = dim ? '#7a3b3b' : '#ef4444';
    return `<div style="display:flex;height:22px;border-radius:6px;overflow:hidden;font-weight:700;font-size:12px;color:#fff;margin:6px 0"><div style="width:${Math.max(b, 12)}%;background:${g};display:flex;align-items:center;justify-content:center">BUY ${b}%</div><div style="width:${Math.max(s, 12)}%;background:${r};display:flex;align-items:center;justify-content:center">SELL ${s}%</div></div>`;
  }
  function cardLine() {
    const L = live(), now = nowS();
    if (L.released && L.released.buy != null) return `📰 ${esc(L.released.e.title)} ${t('dah keluar', 'is out')} · BUY ${pct(L.released.buy)} / SELL ${pct(1 - L.released.buy)}`;
    if (L.spike) return `📰 ${t('Spike macam news', 'News-like spike')} (${L.spike.x.toFixed(1)}× ${t('biasa', 'normal')})`;
    if (L.next) return `📰 ${esc(L.next.title)} ${dayName(L.next.t).toLowerCase()} ${mytHM(L.next.t)} (${inTxt(L.next.t - now)})`;
    return cal.length ? `📰 ${t('Tiada news USD besar minggu ni', 'No big USD news this week')}` : '';
  }

  function tab() {
    const L = live(), now = nowS();
    let h = '';
    if (!cal.length) h += `<div class="aiWarn">${t('Kalendar news belum ada. Ia dikemas kini setiap jam oleh GitHub. ', 'No news calendar yet. GitHub updates it every hour. ')}${loadErr ? esc(loadErr) : ''}</div>`;
    // now
    if (L.released) {
      const r = L.released, e = r.e;
      h += `<div class="aiCard"><h3>${t('Sekarang', 'Now')}: ${esc(e.title)} ${t('keluar', 'came out')} ${inTxt(e.t - now)}</h3>`;
      if (e.actual) h += `<p class="aiP">Actual ${esc(e.actual)} vs forecast ${esc(e.forecast || '-')}${r.bias ? ' · ' + (r.bias < 0 ? t('USD lebih kuat dari jangkaan: biasanya gold turun', 'USD stronger than expected: gold usually falls') : t('USD lebih lemah dari jangkaan: biasanya gold naik', 'USD weaker than expected: gold usually rises')) : ''}</p>`;
      if (r.c1) h += `<p class="aiP">${t('Candle pertama selepas news', 'First candle after the news')}: ${r.c1 > 0 ? t('naik', 'up') : t('turun', 'down')} ${r.pips < 1 ? r.pips.toFixed(1) : Math.round(r.pips)} pip.</p>`;
      const ss = r.bias && r.st && r.st.s.surN >= 5 ? r.st.s : null;
      if (ss) h += `<p class="aiNote">${t(`Sejarah actual vs forecast (${ss.surN} kali): gold bergerak ikut arah jangkaan ${pct(ss.sur)} dalam 1 jam.`, `Actual vs forecast history (${ss.surN} times): gold moved the expected way ${pct(ss.sur)} of the time within 1 hour.`)}</p>`;
      if (r.buy != null) h += bar(r.buy) + `<p class="aiNote">${t(`Dari ${r.st.s.n} kali ${typeName(r.st.type)} dalam data, arah candle pertama diteruskan 1 jam kemudian ${pct(r.st.s.cont)}. Sampel kecil: panduan sahaja, bukan pasti.`, `In ${r.st.s.n} past ${typeName(r.st.type)} events in the data, the first candle's direction continued 1 hour later ${pct(r.st.s.cont)} of the time. Small sample: a guide, not a certainty.`)}</p>`;
      else h += `<p class="aiNote">${r.c1 ? t('Belum cukup sejarah untuk kira peratus.', 'Not enough history yet to give a percentage.') : t('Tunggu candle pertama selepas news tutup.', 'Wait for the first candle after the news to close.')}</p>`;
      h += '</div>';
    } else if (L.next) {
      const e = L.next, st = stat(typeOf(e.title));
      h += `<div class="aiCard"><h3>${t('Sebelum news keluar', 'Before the news')}: ${esc(e.title)} (${inTxt(e.t - now)})</h3>`;
      if (st) h += bar(st.s.up, true) + `<p class="aiNote">${t(`Sebelum angka keluar, sejarah ${typeName(st.type)}: gold naik 1 jam selepas ${pct(st.s.up)} (${st.s.n} kali). Hampir 50/50, jadi AI tak teka. Lebih selamat tunggu candle pertama.`, `Before the number is out, ${typeName(st.type)} history: gold was up 1 hour later ${pct(st.s.up)} of the time (${st.s.n} times). Close to 50/50, so the AI does not guess. Safer to wait for the first candle.`)}</p>`;
      else h += `<p class="aiNote">${t('Belum cukup sejarah. Sebelum news, arah biasanya 50/50: tunggu candle pertama.', 'Not enough history yet. Before news the direction is usually 50/50: wait for the first candle.')}</p>`;
      h += '</div>';
    }
    if (L.spike) h += `<div class="aiWarn">${t(`Candle ${mytHM(L.spike.t)} besar ${L.spike.x.toFixed(1)}× biasa tanpa news dalam kalendar: ditanda "macam news". Hati-hati entry baru.`, `Candle ${mytHM(L.spike.t)} is ${L.spike.x.toFixed(1)}× normal with no news in the calendar: marked "news-like". Careful with new entries.`)}</div>`;
    // calendar
    const list = nextEvents(8);
    h += `<div class="aiCard"><h3>${t('News USD akan datang (waktu Malaysia)', 'Upcoming USD news (Malaysia time)')}</h3>` + (list.length ? list.map((e) => `<div style="display:flex;gap:8px;align-items:center;padding:6px 0;border-top:1px solid var(--line,#3D3D3A)"><span style="width:8px;height:8px;border-radius:2px;background:${e.impact === 'High' ? '#ef4444' : '#f97316'};flex:none"></span><span style="width:64px;color:var(--ink2);font-size:12px;flex:none">${dayName(e.t)}<br>${mytHM(e.t)}</span><span style="flex:1;font-size:13px">${esc(e.title)}<br><span style="color:var(--ink2);font-size:12px">${e.actual ? 'Actual ' + esc(e.actual) + ' · ' : ''}Forecast ${esc(e.forecast || '-')} · Prev ${esc(e.previous || '-')}</span></span><span style="font-weight:600;font-size:12px;color:${e.t - now < 3600 ? '#eab308' : 'var(--ink2)'}">${inTxt(e.t - now)}</span></div>`).join('') : `<p class="aiNote">${t('Tiada news USD impak tinggi/sederhana dalam kalendar.', 'No high/medium USD news in the calendar.')}</p>`) + '</div>';
    // learned
    if (ns) {
      const rowsHtml = Object.keys(ns.byType).filter((k) => ns.byType[k].n >= 3).sort((a, b) => ns.byType[b].n - ns.byType[a].n).map((k) => { const s = ns.byType[k]; return `<div style="display:flex;justify-content:space-between;padding:3px 0;font-size:13px"><span>${esc(typeName(k))} · ${s.n}× · ${t('gerak', 'moves')} ${Math.round(s.pips)} pip</span><b>${t('candle 1 diteruskan', 'candle 1 continues')} ${pct(s.cont)}</b></div>`; }).join('');
      const nr = ns.near, fr = ns.far;
      h += `<div class="aiCard"><h3>${t('Apa AI belajar', 'What the AI learned')}</h3>
        <p class="aiNote">${t(`Data: ${ns.calN} news dari kalendar + ${ns.spikeN} spike besar (candle lebih 3× biasa). Kalendar disimpan setiap jam, jadi makin lama makin banyak news dikaji.`, `Data: ${ns.calN} calendar news + ${ns.spikeN} big spikes (candles over 3× normal). The calendar is saved every hour, so more news is studied over time.`)}</p>
        ${rowsHtml || `<p class="aiNote">${t('Belum cukup news untuk kira peratus (perlu sekurang-kurangnya 3 setiap jenis).', 'Not enough news yet to give percentages (needs at least 3 of each type).')}</p>`}
        ${nr.n ? `<div style="display:flex;justify-content:space-between;padding:6px 0 0;margin-top:4px;border-top:1px solid var(--line,#3D3D3A);font-size:13px"><span>${t('Setup SnR yang news datang dalam 1 jam', 'SnR setups with news within 1 hour')} (${nr.n})</span><b style="color:${nr.g < fr.g ? '#ef4444' : '#22c55e'}">${pct(nr.g)} ${t('menjadi', 'work')}</b></div><div style="display:flex;justify-content:space-between;padding:3px 0;font-size:13px"><span>${t('Setup lain', 'Other setups')} (${fr.n})</span><b>${pct(fr.g)} ${t('menjadi', 'work')}</b></div>` : ''}
        <p class="aiNote">${t(`AI elak entry ${ns.avoid} min sebelum news besar hingga 15 min selepas.`, `The AI avoids entries from ${ns.avoid} min before big news to 15 min after.`)}</p></div>`;
    } else h += `<div class="aiCard"><p class="aiNote">${t('AI kaji news bersama kajian setup. Tekan "Kaji semula" dalam tab Apa AI belajar.', 'The AI studies news together with the setup study. Run a new study in the What AI learned tab.')}</p></div>`;
    h += `<p class="aiNote">${t('Sumber kalendar: Forex Factory (feed mingguan percuma), disimpan oleh GitHub setiap jam. Peratus dari sejarah, bukan ramalan pasti.', 'Calendar source: Forex Factory (free weekly feed), saved by GitHub every hour. Percentages come from history, not a sure forecast.')}</p>`;
    return h;
  }

  window.AINews = {
    study, windows, nearSignal, nearTrade, cardLine, tab, live, load,
    setStudy(s) { ns = s || null; tick(); },
    get cal() { return cal; },
  };
  load();
  setInterval(load, 30 * 60e3);
  setInterval(tick, 30e3);
})();
