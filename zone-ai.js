// Zone AI: studies ONLY the Zone Fresh setup and looks for a small improvement to it.
// Data: the setup's own results from Jan 2025 to Dec 2026 (zone-history.js, made by the same engine on real XAUUSD M5
// candles) plus every setup that finishes while the app is in use. It learns on the older 70% and checks on the newest 30%.
// A change is kept only if it is better on both parts AND beats what luck alone finds (the same search on shuffled results).
// Skip filters that pass are applied with a Cancel button; a new exit waits for Agree. It never touches lot or risk.
(function () {
'use strict';
const TPS = [10, 30, 50, 100, 200], DAY = 86400;
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0), sum = (a) => a.reduce((x, y) => x + y, 0);
const bandAge = (h) => (h < 24 ? '<1d' : h < 72 ? '1-3d' : '>3d');
const feat = (s, cut) => ({ sess: s.sess, side: s.d, trend: s.trend, age: bandAge(s.age), size: s.size < cut[0] ? 'S' : s.size < cut[1] ? 'M' : 'L', day: new Date((s.t + 8 * 3600) * 1000).getUTCDay() });
const KEYS = ['sess', 'side', 'trend', 'age', 'size', 'day'];
function gains(F, net, cut, from, to) {
  // best single "skip this group" rule on part [from, cut), with its result on [cut, to)
  const out = [];
  for (const k of KEYS) for (const v of new Set(F.map((f) => f[k]))) {
    let sa = 0, na = 0, sb = 0, nb = 0;
    for (let i = from; i < to; i++) if (F[i][k] === v) { if (i < cut) { sa += net[i]; na++; } else { sb += net[i]; nb++; } }
    if (na >= 15 && nb >= 6 && na <= 0.5 * (cut - from)) out.push({ k, v, na, nb, a: -sa, b: -sb });     // a, b: pips gained by skipping the group
  }
  return out;
}
// rows: {t,d,size,age,trend,sess,p[5]}; tp: exit in use; spread in pips
function study(rows, tp, spread, blocked) {
  rows = rows.slice().sort((a, b) => a.t - b.t);
  const n = rows.length, cut = Math.floor(n * 0.7), ix = TPS.indexOf(tp) < 0 ? 1 : TPS.indexOf(tp), sz = rows.slice(0, cut).map((r) => r.size).sort((a, b) => a - b);
  const q = [sz[Math.floor(cut / 3)], sz[Math.floor(cut * 2 / 3)]], F = rows.map((r) => feat(r, q)), net = rows.map((r) => r.p[ix] - spread);
  const all = gains(F, net, cut, 0, n), best = all.slice().sort((x, y) => y.a - x.a);
  // luck line: the best gain the same search finds on the older part when results are shuffled (seeded, 300 rounds)
  let sd = 20270101; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647, lucky = [], old = net.slice(0, cut);
  for (let r = 0; r < 300; r++) { for (let i = cut - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [old[i], old[j]] = [old[j], old[i]]; } lucky.push(Math.max(0, ...gains(F, old.concat(net.slice(cut)), cut, 0, n).map((g) => g.a))); }
  lucky.sort((a, b) => a - b); const bar = lucky[284];
  const rules = best.filter((g) => g.a > bar && g.b > 0 && !(blocked || []).includes(g.k + ':' + g.v)).slice(0, 1);
  const exits = TPS.map((v, i) => { const x = rows.map((r) => r.p[i] - spread), a = x.slice(0, cut), b = x.slice(cut); return { tp: v, a: sum(a), b: sum(b), w: 100 * rows.filter((r) => r.p[i] === v).length / n, cut: avg(rows.filter((r) => r.p[i] !== v).map((r) => r.p[i])) }; });
  const cur = exits[ix], sug = exits.filter((e, i) => {
    if (i === ix || e.a <= cur.a || e.b <= cur.b || (blocked || []).includes('tp:' + e.tp)) return false;
    const d = rows.map((r) => r.p[i] - r.p[ix]), m = avg(d), se = Math.sqrt(avg(d.map((x) => (x - m) ** 2)) / n); return m > 2.3 * se;   // 4 exits tried: stricter than 2
  }).sort((x, y) => y.b - x.b)[0] || null;
  return { n, cut, q, from: rows[0].t, to: rows[n - 1].t, rules, sug, exits, tp: TPS[ix], tried: all.length + 4, bar, top: best.slice(0, 3), net: sum(net), ta: sum(net.slice(0, cut)), tb: sum(net.slice(cut)), last: rows.slice(-1)[0].t };
}
if (typeof module !== 'undefined' && module.exports) { module.exports = { study, feat }; return; }

const A = window.APP, C = window.ZoneCore;
if (!A || !C) return;
const T = (ms, en) => (window.AI && AI.t ? AI.t(ms, en) : en);
let S = { mode: 'auto', sugg: [], log: [], extra: [], blocked: [], rules: [], res: null, at: 0, tp: 0 };
try { S = Object.assign(S, JSON.parse(localStorage.getItem('snr.zoneAI') || '{}')); } catch (e) { /* start empty */ }
const save = () => { try { localStorage.setItem('snr.zoneAI', JSON.stringify(S)); } catch (e) { /* storage full */ } };
const HISTORY = (window.ZONE_HISTORY || []).map((r) => ({ t: r[0], d: r[1], size: r[2], age: r[3], trend: r[4] ? 'with' : 'against', sess: r[5], p: r.slice(6) }));
const HEND = HISTORY.length ? HISTORY[HISTORY.length - 1].t : 0;
function collect() {
  const Z = window.ZF && ZF.state; if (!Z || !Z.R || A.demo || A.replay || ZF.opt.after) return 0;
  let add = 0; const have = new Set(S.extra.map((r) => r.t + ':' + r.d));
  const first = Z.m5.length ? Z.m5[0].t + 5 * DAY : 0;      // the first days of the loaded candles have no older zones yet
  for (const r of C.grade(Z.m5, Z.R)) if (r.t > HEND && r.t > first && !have.has(r.t + ':' + r.d)) { S.extra.push(r); add++; }
  if (add) { S.extra = S.extra.sort((a, b) => a.t - b.t).slice(-600); save(); }
  return add;
}
function learn() {
  const rows = HISTORY.concat(S.extra); if (rows.length < 100) return null;
  const sp = window.Demo ? Demo.state.set.spread || 3 : 3, old = S.rules, r = study(rows, ZF.opt.tp, sp, S.blocked);
  S.res = r;
  const same = (x) => (y) => y.k === x.k && y.v === x.v;
  // Auto applies what passed; the other modes keep only what the trader applied, and only while it still passes
  S.rules = S.mode === 'auto' ? r.rules : old.filter((x) => r.rules.some(same(x))); S.sugg = r.rules.filter((x) => !S.rules.some(same(x)));
  S.at = Math.floor(Date.now() / 1000); S.tp = ZF.opt.tp; save();
  const added = S.rules.filter((x) => !old.some((y) => y.k === x.k && y.v === x.v)), removed = old.filter((x) => !S.rules.some(same(x)));
  for (const x of added) note('Guna: ' + 'Skip ' + name(x)); for (const x of removed) note('Buang: ' + name(x)); if (added.length || removed.length) save();
  for (const x of added) if (window.AI && AI.notify) AI.notify('AI: ' + ruleText(x), 'zai-' + x.k + x.v);
  return { added, removed, res: r };
}
const DAYS = [['Ahad', 'Sunday'], ['Isnin', 'Monday'], ['Selasa', 'Tuesday'], ['Rabu', 'Wednesday'], ['Khamis', 'Thursday'], ['Jumaat', 'Friday'], ['Sabtu', 'Saturday']];
function name(g) {
  const v = g.v, n = { sess: ['sesi ' + v, v + ' session'], side: v > 0 ? ['BUY', 'BUY'] : ['SELL', 'SELL'], trend: v === 'with' ? ['ikut arah 24 jam', 'with the last 24 h'] : ['lawan arah 24 jam', 'against the last 24 h'],
    age: ['umur zone ' + v, 'zone age ' + v], size: { S: ['zone H1 kecil', 'small H1 zone'], M: ['zone H1 sederhana', 'medium H1 zone'], L: ['zone H1 besar', 'large H1 zone'] }[v], day: g.k === 'day' ? ['hari ' + DAYS[v][0], DAYS[v][1]] : null }[g.k];
  return T(n[0], n[1]);
}
const note = (s) => { S.log.unshift({ at: Date.now(), s }); S.log = S.log.slice(0, 20); };
const ruleText = (g) => T('Langkau Zone Fresh bila ', 'Skip Zone Fresh when ') + name(g);
// reason to leave out this entry, or null
function skip(s) {
  if (S.mode === 'manual' || !S.rules.length || !S.res) return null;
  const f = feat(s, S.res.q), g = S.rules.find((x) => f[x.k] === x.v); return g ? T('Penapis AI: ', 'AI filter: ') + ruleText(g) : null;
}
function tick() { const add = collect(); if (!S.res || S.tp !== ZF.opt.tp || (add && Date.now() / 1000 - S.at > 3600) || Date.now() / 1000 - S.at > DAY) learn(); }
const sg = (v) => (v > 0 ? '+' : '') + Math.round(v).toLocaleString('en-US'), cl = (v) => (v > 0 ? 'pos' : v < 0 ? 'neg' : '');
const ymd = (t) => new Date((t + 8 * 3600) * 1000).toISOString().slice(0, 10);
function cardHtml(O) {
  const sp = window.Demo ? Demo.state.set.spread || 3 : 3, i = TPS.indexOf(O.tp), y = {};
  for (const r of HISTORY.concat(S.extra)) { const k = ymd(r.t).slice(0, 4); (y[k] = y[k] || []).push(r.p[i]); }
  const res = S.res;
  return `<table style="margin-top:4px"><tr><th>${T('Rekod', 'Record')}</th><th>Setup</th><th>+${O.tp}</th><th>${T('Cut purata', 'Avg cut')}</th><th>${T('Bersih', 'Net')}</th></tr>` + Object.keys(y).sort().map((k) => { const a = y[k], w = a.filter((v) => v === O.tp), l = a.filter((v) => v !== O.tp), net = sum(a) - sp * a.length; return `<tr><td>${k}</td><td>${a.length}</td><td>${Math.round(100 * w.length / a.length)}%</td><td>${l.length ? Math.round(avg(l)) : '-'}</td><td class="${cl(net)}">${sg(net)}</td></tr>`; }).join('') + `</table>
    <p class="hint" style="margin:4px 0 0">${T(`Pips selepas spread ${sp}. `, `Pips after ${sp} spread. `)}🤖 ${!res ? '' : S.rules.length ? A.esc(ruleText(S.rules[0])) : res.sug ? T(`AI cadang tutup di +${res.sug.tp} (tunggu Setuju).`, `AI suggests closing at +${res.sug.tp} (waits for Agree).`) : T('AI belum jumpa penambahbaikan yang lulus data baru.', 'The AI has found no improvement that passes new data yet.')}</p>`;
}
// section of the AI report tab
function ideas() {
  const r = S.res; if (!r) return `<div class="aiCard"><p class="aiNote">${T('AI belum kaji setup ini lagi.', 'The AI has not studied this setup yet.')}</p></div>`;
  let h = `<div class="aiCard"><h3>${T('AI kaji Zone Fresh sahaja', 'The AI studies Zone Fresh only')}</h3><p class="aiNote">${r.n} setup · ${ymd(r.from)} → ${ymd(r.to)} · ${T(S.extra.length + ' dari app kau', S.extra.length + ' from your app')}. ${T('Belajar dari 70% lama, semak pada 30% baru.', 'Learns on the older 70%, checks on the newest 30%.')}</p>`;
  h += S.rules.length ? S.rules.map((g, i) => `<div class="dmRow"><span>${A.esc(ruleText(g))}<br><span class="aiNote">${T('data lama', 'old')} ${sg(g.a)} · ${T('data baru', 'new')} ${sg(g.b)} pips</span></span><button class="aiBtn" type="button" data-zai-cancel="${i}">${T('Batal', 'Cancel')}</button></div>`).join('')
    : `<p class="aiP">${T(`<b>Tiada penapis lulus.</b> ${r.tried} idea diuji.`, `<b>No filter passed.</b> ${r.tried} ideas tested.`)}</p>`;
  h += `<table class="aiT"><tr><th>${T('Idea terbaik', 'Best ideas')}</th><th>${T('Data lama', 'Old')}</th><th>${T('Data baru', 'New')}</th></tr>${r.top.map((g) => `<tr><td style="text-align:left">${T('Langkau ', 'Skip ')}${A.esc(name(g))}</td><td class="${cl(g.a)}">${sg(g.a)}</td><td class="${cl(g.b)}">${sg(g.b)}</td></tr>`).join('')}</table>
    <p class="aiNote">${T(`Pips yang berubah. Kena lebih +${Math.round(r.bar)} pada data lama (had nasib semata-mata) dan positif pada data baru.`, `Change in pips. Must beat +${Math.round(r.bar)} on old data (what luck alone finds) and be positive on new data.`)}</p></div>`;
  return h;
}
function exits() {
  const r = S.res; if (!r) return '';
  let h = '';
  h += `<div class="aiCard"><h3>${T('Tutup di mana', 'Where to close')}</h3><table class="aiT"><tr><th></th><th>${T('Capai', 'Reached')}</th><th>${T('Cut purata', 'Avg cut')}</th><th>${T('Lama', 'Old')}</th><th>${T('Baru', 'New')}</th></tr>${r.exits.map((e) => `<tr><td>+${e.tp}${e.tp === r.tp ? ' ●' : ''}</td><td>${e.w.toFixed(0)}%</td><td>${Math.round(e.cut)}</td><td class="${cl(e.a)}">${sg(e.a)}</td><td class="${cl(e.b)}">${sg(e.b)}</td></tr>`).join('')}</table>
    <p class="aiNote">${T('Pips bersih selepas spread. ● = yang dipakai sekarang.', 'Net pips after spread. ● = in use now.')}</p>${r.sug ? `<p class="aiP">${T(`AI cadang tutup di +${r.sug.tp} pips: lebih baik pada data lama dan baru.`, `The AI suggests closing at +${r.sug.tp} pips: better on old and new data.`)}${r.sug.b < 0 ? ' ' + T('Masih rugi, cuma kurang rugi.', 'Still losing, only less.') : ''}</p><div class="aiCardBtns" style="grid-template-columns:1fr 1fr"><button class="aiBtn pri" type="button" id="zaiYes">${T('Setuju', 'Agree')}</button><button class="aiBtn" type="button" id="zaiNo">${T('Tak setuju', 'Disagree')}</button></div>` : ''}</div>`;
  return h;
}
const html = () => ideas() + exits();
// ---------- tabs and line of the AI Lab ----------
const modeName = (m) => ({ manual: 'Manual', suggest: T('AI cadang', 'AI suggests'), auto: 'AI Auto' }[m]);
const perMonth = () => (S.res ? S.res.n / Math.max(1, (S.res.to - S.res.from) / DAY / 30.4) : 0);
const cardLine = () => `${T('Mod', 'Mode')}: <b>${modeName(S.mode)}</b> · ${perMonth().toFixed(0)} ${T('setup sebulan', 'setups a month')} · ${S.mode === 'manual' ? 0 : S.rules.length} ${T('penapis AI', 'AI filters')}${S.sugg.length ? ` · <span style="color:#b388ff">${S.sugg.length} ${T('cadangan', 'suggestions')}</span>` : ''}`;
function ctlTab() {
  let h = `<div class="aiCard"><h3>${T('Mod indicator', 'Indicator mode')}</h3><div class="aiTabs" style="margin:4px 0 8px">${['manual', 'suggest', 'auto'].map((m) => `<button type="button" data-zai-mode="${m}" class="${S.mode === m ? 'on' : ''}">${modeName(m)}</button>`).join('')}</div>
    <p class="aiNote" style="margin:0">${S.mode === 'manual' ? T('Manual: semua setup ditunjuk. AI cuma kira setup serupa.', 'Manual: every setup is shown. The AI only counts similar ones.') : S.mode === 'suggest' ? T('AI cadang: AI cari keadaan yang selalu rugi. Tekan Guna kalau setuju.', 'AI suggests: the AI looks for conditions that keep losing. Tap Apply if you agree.') : T('AI Auto: AI langkau keadaan yang selalu rugi sendiri, hanya bila ia lulus data baru. Boleh Batal.', 'AI Auto: the AI skips losing conditions by itself, only when they pass on new data. You can cancel.')}</p></div>`;
  if (!S.res) return h;
  h += `<div class="aiCard"><div class="aiK"><div><b>${perMonth().toFixed(1)}</b><span>${T('setup sebulan', 'setups a month')}</span></div><div><b>${S.mode === 'manual' ? 0 : S.rules.length}</b><span>${T('penapis aktif', 'active filters')}</span></div><div><b class="${cl(S.res.net)}">${sg(S.res.net)}</b><span>${T('pips bersih, 2 tahun', 'net pips, 2 years')}</span></div></div><p class="aiNote">${T('AI tak akan langkau lebih separuh setup.', 'The AI never skips more than half of the setups.')}</p></div>`;
  if (S.sugg.length && S.mode !== 'manual') h += `<div class="aiCard"><h3>${T('Cadangan AI', 'AI suggestions')}</h3>${S.sugg.map((g, i) => `<div class="dmRow"><span>${A.esc(ruleText(g))}<br><span class="aiNote">${T('data lama', 'old')} ${sg(g.a)} · ${T('data baru', 'new')} ${sg(g.b)} pips</span></span><button class="aiBtn" type="button" data-zai-use="${i}">${T('Guna', 'Apply')}</button></div>`).join('')}</div>`;
  if (S.rules.length) h += `<div class="aiCard"><h3>${T('Penapis aktif', 'Active filters')}</h3>${S.rules.map((g, i) => `<div class="dmRow"><span>${A.esc(ruleText(g))}</span><button class="aiBtn" type="button" data-zai-cancel="${i}">${T('Batal', 'Cancel')}</button></div>`).join('')}</div>`;
  if (S.log.length) h += `<div class="aiCard"><h3>${T('Log perubahan', 'Change log')}</h3>${S.log.slice(0, 8).map((e) => `<p class="aiP">• <span class="aiNote">${A.tMy(Math.floor(e.at / 1000))}</span> ${A.esc(e.s)}</p>`).join('')}</div>`;
  return h;
}
function bind(rerender) {
  document.querySelectorAll('[data-zai-mode]').forEach((b) => { b.onclick = () => { S.mode = b.dataset.zaiMode; note('Mod: ' + modeName(S.mode)); learn(); save(); rerender(); A.refresh(); }; });
  document.querySelectorAll('[data-zai-use]').forEach((b) => { b.onclick = () => { const g = S.sugg[+b.dataset.zaiUse]; if (!g) return; S.rules.push(g); S.sugg = S.sugg.filter((x) => x !== g); note('Guna: Skip ' + name(g)); save(); rerender(); A.refresh(); }; });
  document.querySelectorAll('[data-zai-cancel]').forEach((b) => { b.onclick = () => { const g = S.rules[+b.dataset.zaiCancel]; if (!g) return; S.blocked.push(g.k + ':' + g.v); learn(); rerender(); A.refresh(); }; });
  const y = document.getElementById('zaiYes'), n = document.getElementById('zaiNo');
  if (y) y.onclick = () => { ZF.setTp(S.res.sug.tp); learn(); rerender(); };
  if (n) n.onclick = () => { S.blocked.push('tp:' + S.res.sug.tp); learn(); rerender(); };
}
window.ZoneAI = { tick, learn, skip, cardHtml, html, ideas, exits, ctlTab, cardLine, bind, ruleText, get state() { return S; } };
})();
