// SnR Gold v10.1 engine, ported from the Pine v5 script (SnR_Gold_v10_1.pine).
// Bars: {t: unix seconds (bar open, UTC), o, h, l, c}. Only closed bars are passed in.
// Education only. Not financial advice.
(function (root) {
  'use strict';

  const TF_SEC = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D: 86400 };
  const MODES = {
    Scalping: { a: 'H1', b: 'M15', pip: 30, sess: true },
    Intraday: { a: 'H4', b: 'H1', pip: 60, sess: false },
    Swing: { a: 'D', b: 'H4', pip: 150, sess: false },
  };
  const DEFAULTS = {
    mode: 'Scalping', showRisk: 2, maxOpen: 5,
    useB: true, pivotN: 3, maxTest: 3, nShow: 2,
    wickMin: 0.4, clvMin: 0.6, useEma: true, cooldown: 3, fillBars: 6,
    exitMode: 'High win rate', tp2Max: 2.0, slBufAtr: 0.15, minSlAtr: 0.5, maxSlAtr: 3.0,
    useSess: true, sessStart: 900, sessEnd: 240, autoNfp: true,
    pipUsd: 0.10, acctBal: 1000, riskPct: 1.0, contractSz: 100, spreadUsd: 0.30,
  };

  function zoneTfs(chartTf, s) {
    const m = MODES[s.mode] || MODES.Scalping;
    const ch = TF_SEC[chartTf];
    const a = TF_SEC[m.a] < ch ? chartTf : m.a;
    const b = TF_SEC[m.b] < ch ? chartTf : m.b;
    const bOn = s.useB && TF_SEC[b] < TF_SEC[a];
    return { a, b, bOn, pip: m.pip, sessOn: m.sess && s.useSess };
  }

  // Wilder ATR (Pine ta.atr)
  function atr(bars, n) {
    const out = new Array(bars.length).fill(NaN);
    let prev = NaN, sum = 0;
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      const tr = i === 0 ? b.h - b.l : Math.max(b.h - b.l, Math.abs(b.h - bars[i - 1].c), Math.abs(b.l - bars[i - 1].c));
      if (i < n) { sum += tr; if (i === n - 1) { prev = sum / n; out[i] = prev; } }
      else { prev = (prev * (n - 1) + tr) / n; out[i] = prev; }
    }
    return out;
  }

  function ema(bars, n) {
    const out = new Array(bars.length).fill(NaN);
    const k = 2 / (n + 1);
    let prev = NaN, sum = 0;
    for (let i = 0; i < bars.length; i++) {
      if (i < n) { sum += bars[i].c; if (i === n - 1) { prev = sum / n; out[i] = prev; } }
      else { prev = bars[i].c * k + prev * (1 - k); out[i] = prev; }
    }
    return out;
  }

  // Pivot confirmed at bar i (center i-N): strict on the left, >= on the right (like Pine)
  function pivot(bars, i, N, high) {
    const c = i - N;
    if (c - N < 0) return NaN;
    const v = high ? bars[c].h : bars[c].l;
    for (let j = c - N; j <= c + N; j++) {
      if (j === c) continue;
      const x = high ? bars[j].h : bars[j].l;
      if (high ? (j < c ? x >= v : x > v) : (j < c ? x <= v : x < v)) return NaN;
    }
    return v;
  }

  // Zone data for each higher-TF bar i, as "just closed"
  function zoneData(bars, N) {
    const a = atr(bars, 14);
    return bars.map((b, i) => {
      const ph = pivot(bars, i, N, true), pl = pivot(bars, i, N, false);
      const c = i - N;
      return {
        ph, pl,
        phb: c >= 0 ? Math.max(bars[c].o, bars[c].c) : NaN,
        plb: c >= 0 ? Math.min(bars[c].o, bars[c].c) : NaN,
        pt: c >= 0 ? bars[c].t : NaN,
        atr: a[i], c: b.c, h: b.h, l: b.l, t: b.t,
      };
    });
  }

  // Malaysia time helpers (UTC+8, no DST)
  function myt(t) { return new Date((t + 8 * 3600) * 1000); }
  function dayKey(t) { const d = myt(t); return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate(); }
  function weekKey(t) {
    const d = myt(t);
    const day = (d.getUTCDay() + 6) % 7; // Monday = 0
    const mon = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day);
    return Math.floor(mon / 86400000);
  }
  const nyFmt = typeof Intl !== 'undefined' ? new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }) : null;
  function isNfp(t) {
    if (!nyFmt) return false;
    const p = {};
    for (const x of nyFmt.formatToParts(new Date(t * 1000))) p[x.type] = x.value;
    if (p.weekday !== 'Fri' || +p.day > 7) return false;
    const m = (+p.hour) * 60 + (+p.minute);
    return Math.abs(m - 510) <= 30;
  }
  function inSession(t, s) {
    const d = myt(t);
    const m = d.getUTCHours() * 60 + d.getUTCMinutes();
    return s.sessStart <= s.sessEnd ? (m >= s.sessStart && m < s.sessEnd) : (m >= s.sessStart || m < s.sessEnd);
  }

  const riskTxt = (l) => (l === 0 ? 'LOW' : l === 1 ? 'MED' : 'HIGH');
  const tfName = (tf) => (tf === 'D' ? 'D1' : tf);

  // Main run. chart: closed chart bars. htf: {TF: closed bars}. Returns everything the UI needs.
  function run(chart, chartTf, htf, settings) {
    const s = Object.assign({}, DEFAULTS, settings || {});
    const Z = zoneTfs(chartTf, s);
    const hiWin = s.exitMode === 'High win rate';
    const tp1R = hiWin ? 0.7 : 1.0, pFrac = hiWin ? 0.7 : 0.5;
    const zCap = Z.pip * s.pipUsd;
    const riskAmt = s.acctBal * s.riskPct / 100;
    const nmA = tfName(Z.a), nmB = tfName(Z.b);

    const srcBars = { 1: Z.a === chartTf ? chart : (htf[Z.a] || []), 2: Z.b === chartTf ? chart : (htf[Z.b] || []) };
    const zd = { 1: zoneData(srcBars[1], s.pivotN), 2: Z.bOn ? zoneData(srcBars[2], s.pivotN) : [] };
    const ptr = { 1: 0, 2: 0 }, lastClosed = { 1: -1, 2: -1 };

    const atrC = atr(chart, 14), e50 = ema(chart, 50);
    let zones = [];

    function addZone(isHigh, body, wick, t, a, cRef, src) {
      const maxH = Math.min(a * 0.35, zCap), minH = Math.min(a * 0.1, maxH);
      let hi = isHigh ? wick : body, lo = isHigh ? body : wick;
      if (hi - lo > maxH) { if (isHigh) lo = hi - maxH; else hi = lo + maxH; }
      if (hi - lo < minH) { if (isHigh) lo = hi - minH; else hi = lo + minH; }
      for (const z of zones) {
        if (z.src === src && !(hi < z.lo || lo > z.hi)) {
          if (Math.max(hi, z.hi) - Math.min(lo, z.lo) <= maxH) { z.lo = Math.min(lo, z.lo); z.hi = Math.max(hi, z.hi); }
          return;
        }
      }
      zones.push({ lo, hi, side: cRef > hi ? 1 : cRef < lo ? -1 : isHigh ? -1 : 1, test: 0, flip: 0, t1: t, src, kind: isHigh ? 1 : -1 });
    }
    function maintain(src, c, h, l, a) {
      const brk = a * 0.15;
      for (let j = zones.length - 1; j >= 0; j--) {
        const z = zones[j];
        if (z.src !== src) continue;
        let kill = false;
        if (z.side === 1 && c < z.lo - brk) { kill = z.flip >= 1; z.side = -1; z.flip++; z.test = 0; }
        else if (z.side === -1 && c > z.hi + brk) { kill = z.flip >= 1; z.side = 1; z.flip++; z.test = 0; }
        else if ((z.side === 1 && l <= z.hi && c > z.lo) || (z.side === -1 && h >= z.lo && c < z.hi)) { z.test++; kill = z.test >= s.maxTest; }
        if (kill) zones.splice(j, 1);
      }
    }
    function feed(src, t) {
      const arr = srcBars[src], d = zd[src];
      if (!arr.length) return;
      while (ptr[src] + 1 < arr.length && arr[ptr[src] + 1].t <= t) ptr[src]++;
      if (arr[ptr[src]].t > t) return;
      const k = ptr[src] - 1; // last closed HTF bar
      if (k < 0 || k === lastClosed[src]) return;
      lastClosed[src] = k;
      const x = d[k];
      if (!(x.atr > 0)) return;
      maintain(src, x.c, x.h, x.l, x.atr);
      if (!isNaN(x.ph) && !isNaN(x.pt)) addZone(true, x.phb, x.ph, x.pt, x.atr, x.c, src);
      if (!isNaN(x.pl) && !isNaN(x.pt)) addZone(false, x.plb, x.pl, x.pt, x.atr, x.c, src);
    }
    const zoneRisk = (z) => (z.src === 2 ? 1 : 0) + (z.test > 0 ? 1 : 0);

    // stats
    const days = [], weeks = [];
    const tot = { n: 0, w: 0, r: 0, gw: 0, gl: 0, sig: 0, buyN: 0, buyW: 0, sellN: 0, sellW: 0, aN: 0, aW: 0, bN: 0, bW: 0, risk: [{ n: 0, w: 0, r: 0 }, { n: 0, w: 0, r: 0 }, { n: 0, w: 0, r: 0 }] };
    function bucket(list, key, max) {
      if (!list.length || list[list.length - 1].key !== key) { list.push({ key, n: 0, w: 0, r: 0, s: 0 }); if (list.length > max) list.shift(); }
      return list[list.length - 1];
    }
    let D = null, W = null;
    function book(tr, win, net) {
      const rk = tot.risk[tr.lvl]; rk.n++; rk.r += net; if (win) rk.w++;
      D.n++; W.n++; D.r += net; W.r += net; if (win) { D.w++; W.w++; }
      tot.n++; tot.r += net; if (win) tot.w++;
      if (net > 0) tot.gw += net; if (net < 0) tot.gl -= net;
      if (tr.side === 1) { tot.buyN++; if (win) tot.buyW++; } else { tot.sellN++; if (win) tot.sellW++; }
      if (tr.src === 1) { tot.aN++; if (win) tot.aW++; } else { tot.bN++; if (win) tot.bW++; }
      tr.result = { win, r: net };
    }

    let trades = [], closed = [], signals = [], lastSig = -1000;
    const rec = s.rec ? [] : null;

    for (let i = 0; i < chart.length; i++) {
      const b = chart[i];
      D = bucket(days, dayKey(b.t), 7); W = bucket(weeks, weekKey(b.t), 4);
      feed(1, b.t); if (Z.bOn) feed(2, b.t);
      while (zones.length > 60) zones.shift();
      if (rec) {
        // nearest support / resistance at this bar (used by the AI to look for new setups)
        let su = null, re = null, ds = 1e18, dr = 1e18;
        for (const z of zones) {
          if (z.side === 1) { const d = Math.abs(b.c - z.hi); if (d < ds) { ds = d; su = z; } }
          else { const d = Math.abs(z.lo - b.c); if (d < dr) { dr = d; re = z; } }
        }
        const pk = (z) => (z ? { lo: z.lo, hi: z.hi, src: z.src, test: z.test, flip: z.flip } : null);
        rec.push({ s: pk(su), r: pk(re) });
      }

      const A = atrC[i] || 0, E = e50[i];
      const rng = b.h - b.l;
      const clv = rng > 0 ? (b.c - b.l) / rng : 0.5;
      const loWk = Math.min(b.o, b.c) - b.l, hiWk = b.h - Math.max(b.o, b.c);
      const e3 = i >= 3 ? e50[i - 3] : NaN;
      const upOk = !s.useEma || isNaN(E) || b.c > E || E > e3;
      const dnOk = !s.useEma || isNaN(E) || b.c < E || E < e3;
      const sess = !Z.sessOn || inSession(b.t, s);
      const nfp = s.autoNfp && isNfp(b.t);

      // trades
      for (let j = trades.length - 1; j >= 0; j--) {
        const q = trades[j], sd = q.side;
        const slHit = sd === 1 ? b.l <= q.sl : b.h >= q.sl;
        const tp1Hit = sd === 1 ? b.h >= q.tp1 : b.l <= q.tp1;
        const tp2Hit = sd === 1 ? b.h >= q.tp2 : b.l <= q.tp2;
        let done = false, win = false, fr = 0;
        if (q.stage === -1) {
          const filled = sd === 1 ? b.l <= q.en : b.h >= q.en;
          if (filled) {
            if (slHit) { fr = -1; done = true; }
            else { q.stage = 0; q.start = i; }
          } else if (tp1Hit || i >= q.exp) { q.cancelled = true; trades.splice(j, 1); continue; }
        } else if (i > q.start) {
          if (q.stage === 0) {
            if (slHit) { fr = -1; done = true; }
            else if (tp1Hit) {
              q.stage = 1; q.real = pFrac * tp1R; q.sl = q.en; win = true;
              if (tp2Hit) { fr = q.real + (1 - pFrac) * q.r2; done = true; }
              else if (sd === 1 ? b.l <= q.en : b.h >= q.en) { fr = q.real; done = true; }
            }
          } else {
            win = true;
            if (slHit) { fr = q.real; done = true; }
            else if (tp2Hit) { fr = q.real + (1 - pFrac) * q.r2; done = true; }
          }
          if (!done && i - q.start >= 60) {
            const openR = sd === 1 ? (b.c - q.en) / q.risk : (q.en - b.c) / q.risk;
            fr = q.stage === 1 ? q.real + (1 - pFrac) * openR : openR;
            win = q.stage === 1; done = true;
          }
        }
        if (done) { book(q, win, fr - s.spreadUsd / q.risk); q.endT = b.t; closed.push(q); trades.splice(j, 1); }
      }

      // signal
      const can = A > 0 && !nfp && trades.length < s.maxOpen && i - lastSig >= s.cooldown;
      function find(sup) {
        let best = null, bestD = 1e18;
        for (const z of zones) {
          if (z.side !== (sup ? 1 : -1)) continue;
          const touch = sup ? (b.l <= z.hi && b.l >= z.lo - A * 0.5 && b.c > z.lo) : (b.h >= z.lo && b.h <= z.hi + A * 0.5 && b.c < z.hi);
          const d = sup ? Math.abs(b.c - z.hi) : Math.abs(b.c - z.lo);
          if (touch && d < bestD) { bestD = d; best = z; }
        }
        return best;
      }
      const zb0 = can && loWk >= s.wickMin * rng && clv >= s.clvMin ? find(true) : null;
      const zs0 = can && hiWk >= s.wickMin * rng && clv <= 1 - s.clvMin ? find(false) : null;
      const rkB = zb0 ? zoneRisk(zb0) + (upOk ? 0 : 1) + (sess ? 0 : 1) : -1;
      const rkS = zs0 ? zoneRisk(zs0) + (dnOk ? 0 : 1) + (sess ? 0 : 1) : -1;
      let zb = zb0 && Math.min(rkB, 2) <= s.showRisk ? zb0 : null;
      let zs = zs0 && Math.min(rkS, 2) <= s.showRisk ? zs0 : null;
      if (zb && zs) { if (rkS < rkB) zb = null; else zs = null; }
      if (!zb && !zs) continue;

      const side = zb ? 1 : -1, z = zb || zs;
      const lvl = Math.min(side === 1 ? rkB : rkS, 2);
      const why = [];
      if (z.src === 2) why.push(nmB + ' zone');
      if (z.test > 0) why.push('zone tested before');
      if (!(side === 1 ? upOk : dnOk)) why.push('against EMA50');
      if (!sess) why.push('out of session');
      const en = side === 1 ? Math.min(b.c, z.hi) : Math.max(b.c, z.lo);
      const lim = side === 1 ? en < b.c : en > b.c;
      let sl = side === 1 ? Math.min(b.l, z.lo) - s.slBufAtr * A : Math.max(b.h, z.hi) + s.slBufAtr * A;
      if (Math.abs(en - sl) < s.minSlAtr * A) sl = side === 1 ? en - s.minSlAtr * A : en + s.minSlAtr * A;
      const risk = Math.abs(en - sl);
      const tp1 = en + side * tp1R * risk;
      let tp2 = en + side * s.tp2Max * risk;
      // next opposite zone
      let nz = NaN;
      for (const o of zones) {
        if (side === 1 && o.side === -1 && o.lo > en) nz = isNaN(nz) ? o.lo : Math.min(nz, o.lo);
        if (side === -1 && o.side === 1 && o.hi < en) nz = isNaN(nz) ? o.hi : Math.max(nz, o.hi);
      }
      let room = true;
      if (!isNaN(nz)) {
        const edge = nz - side * 0.1 * A;
        if ((side === 1 && edge < tp1) || (side === -1 && edge > tp1)) room = false;
        else if ((side === 1 && edge < tp2) || (side === -1 && edge > tp2)) tp2 = edge;
      }
      if (!room || risk > s.maxSlAtr * A) continue;
      const lot = Math.floor(riskAmt / ((risk + s.spreadUsd) * s.contractSz) * 100) / 100;
      const sig = {
        t: b.t, i, side, lim, lvl, risk: riskTxt(lvl), why, src: z.src, zoneTf: z.src === 1 ? nmA : nmB,
        zoneLo: z.lo, zoneHi: z.hi, fresh: z.test === 0, en, sl, tp1, tp2, r2: Math.abs(tp2 - en) / risk,
        slPips: risk / s.pipUsd, lot,
      };
      signals.push(sig);
      lastSig = i; D.s++; W.s++; tot.sig++;
      trades.push(Object.assign({ stage: lim ? -1 : 0, start: i, exp: i + s.fillBars, real: 0 }, sig, { risk: risk, riskLvl: sig.risk }));
    }

    // nearest zones for drawing
    const last = chart[chart.length - 1];
    const lastE = e50[chart.length - 1], lastE3 = e50[chart.length - 4];
    const upNow = last ? last.c > lastE : true;
    const upOkNow = last ? (!s.useEma || last.c > lastE || lastE > lastE3) : true;
    const dnOkNow = last ? (!s.useEma || last.c < lastE || lastE < lastE3) : true;
    const shown = [];
    if (last) {
      for (const sup of [true, false]) {
        const cand = zones.filter((z) => z.side === (sup ? 1 : -1))
          .sort((x, y) => Math.abs(sup ? last.c - x.hi : x.lo - last.c) - Math.abs(sup ? last.c - y.hi : y.lo - last.c))
          .slice(0, s.nShow);
        for (const z of cand) {
          const against = s.useEma && (sup ? !upOkNow : !dnOkNow);
          const lvl = Math.min(zoneRisk(z) + (against ? 1 : 0), 2);
          shown.push(Object.assign({}, z, { lvl, risk: riskTxt(lvl), tf: z.src === 1 ? nmA : nmB, inZone: last.l <= z.hi && last.h >= z.lo }));
        }
      }
    }
    // trendlines + small S/R bars on the chart timeframe (same rules as the Pine script)
    const tlLen = s.tlLen || 5, tlLook = s.tlLook || 300, tlNum = s.tlNum != null ? s.tlNum : 3;
    const phs = [], pls = [], srBars = [];
    for (let i = 0; i < chart.length; i++) {
      const ph = pivot(chart, i, tlLen, true), pl = pivot(chart, i, tlLen, false), a = atrC[i] || 0;
      if (!isNaN(ph)) { phs.push([i - tlLen, ph]); if (phs.length > 40) phs.shift(); srBars.push({ i: i - tlLen, y: ph + a * 0.15, up: false }); }
      if (!isNaN(pl)) { pls.push([i - tlLen, pl]); if (pls.length > 40) pls.shift(); srBars.push({ i: i - tlLen, y: pl - a * 0.15, up: true }); }
    }
    const lastI = chart.length - 1, atrL = atrC[lastI] || 0;
    function trends(pts, up) {
      const cand = [];
      for (let a = 0; a < pts.length - 1; a++) {
        const [ax, ay] = pts[a];
        if (ax < lastI - tlLook) continue;
        let best = NaN, bk = -1;
        for (let k = a + 1; k < pts.length; k++) {
          const yk = pts[k][1];
          if (up ? yk < ay : yk > ay) break;
          const sl = (yk - ay) / (pts[k][0] - ax);
          if (isNaN(best) || (up ? sl < best : sl > best)) { best = sl; bk = k; }
        }
        if (bk >= 0 && (up ? best > 0 : best < 0) && !cand.some((c) => c.bk === bk)) cand.push({ a, bk, sl: best });
      }
      return cand.slice(-tlNum).map((c) => {
        const [ax, ay] = pts[c.a], bx = pts[c.bk][0];
        let ex = lastI + (s.tlExt != null ? s.tlExt : 5), broken = false;
        for (let x = bx + 1; x <= lastI; x++) {
          const lv = ay + c.sl * (x - ax), c0 = chart[x].c;
          if (up ? c0 < lv - atrL * 0.3 : c0 > lv + atrL * 0.3) { ex = x; broken = true; break; }
        }
        return { x1: ax, y1: ay, x2: ex, y2: ay + c.sl * (ex - ax), up, broken };
      });
    }
    const tlines = chart.length ? trends(pls, true).concat(trends(phs, false)) : [];
    return {
      tlines, srBars: srBars.slice(-160), rec,
      zones: shown, signals, trades, closed, days, weeks, tot, ema: e50, atr: atrC,
      info: { nmA, nmB, bOn: Z.bOn, upNow, inZone: shown.some((z) => z.inZone), inSess: last ? (!Z.sessOn || inSession(last.t, s)) : true, tfA: Z.a, tfB: Z.b },
    };
  }

  const api = { run, zoneTfs, TF_SEC, MODES, DEFAULTS, dayKey, weekKey };
  if (typeof module !== 'undefined') module.exports = api; else root.SnR = api;
})(this);
