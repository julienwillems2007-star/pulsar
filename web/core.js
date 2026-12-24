// Pulsar - rekenlogica. Geen scherm, geen Bluetooth: alleen pure functies, zodat alles testbaar is.
//
// Een dag ziet er zo uit:
//   { b: {minuut: bpm},              band-metingen (minuut van de dag, 0..1439)
//     h: {minuut: bpm},              metingen uit Apple Gezondheid
//     sl: [[start, eind, fase, bron]],  slaapsegmenten uit Gezondheid (ms)
//     m: [[start, eind]] }           nachten opgenomen met de slaapknop
// Een nacht hoort bij de dag waarop je wakker wordt (alles tussen 18:00 en 18:00).
(function (root) {
  const MIN = 60000, HOUR = 3600000;
  const STAGE = { AWAKE: 0, CORE: 1, DEEP: 2, REM: 3, ASLEEP: 4, INBED: 5 };
  const MAX_HOLD = 6; // een horloge meet soms maar om de 5 min: waarde zo lang vasthouden

  const pad = n => String(n).padStart(2, '0');
  const dayKey = t => { const d = new Date(t); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const dayStart = key => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
  const addDays = (key, n) => { const [y, m, d] = key.split('-').map(Number); return dayKey(new Date(y, m - 1, d + n, 12)); };
  const minuteOf = t => { const d = new Date(t); return d.getHours() * 60 + d.getMinutes(); };
  const timeAt = (key, minute) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d, 0, minute).getTime(); };
  const nightKey = t => { const d = new Date(t); return dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() + 6)); };
  const newDay = () => ({ b: {}, h: {}, sl: [], m: [] });
  const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
  const quantile = (a, q) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.floor((s.length - 1) * q)]; };

  // Bluetooth Heart Rate Measurement (karakteristiek 0x2A37)
  function parseHeartRate(view) {
    if (view.byteLength < 2) return null;
    const flags = view.getUint8(0), wide = flags & 1;
    if (wide && view.byteLength < 3) return null;
    if ((flags & 6) === 4) return null; // sensor meldt: geen huidcontact
    const bpm = wide ? view.getUint16(1, true) : view.getUint8(1);
    return bpm >= 25 && bpm <= 250 ? bpm : null;
  }

  // 1440 waarden, 0 = niet gemeten. De band gaat voor op Gezondheid.
  function series(day) {
    const out = new Array(1440).fill(0);
    if (!day) return out;
    let last = 0, at = -99;
    for (let i = 0; i < 1440; i++) {
      const v = day.b[i] || day.h[i];
      if (v) { last = v; at = i; }
      if (last && i - at < MAX_HOLD) out[i] = last;
    }
    // niet voorbij de allerlaatste meting doortrekken
    for (let i = at + 1; i < 1440 && at >= 0; i++) out[i] = 0;
    return out;
  }

  // Rusthartslag: laagste gemiddelde over een aaneengesloten half uur
  function resting(s) {
    let best = null, sum = 0, run = 0;
    for (let i = 0; i < s.length; i++) {
      if (!s[i]) { sum = 0; run = 0; continue; }
      sum += s[i]; run++;
      if (run > 30) { sum -= s[i - 30]; run = 30; }
      if (run === 30 && (best === null || sum / 30 < best)) best = sum / 30;
    }
    return best === null ? null : Math.round(best);
  }

  function heartRange(days, start, end) {
    const out = [], cache = {};
    for (let t = Math.floor(start / MIN) * MIN; t < end; t += MIN) {
      const k = dayKey(t);
      if (!cache[k]) cache[k] = series(days[k]);
      const v = cache[k][minuteOf(t)];
      if (v) out.push([t, v]);
    }
    return out;
  }

  // Langste blok segmenten met onderbrekingen van hoogstens 90 min (dutjes vallen zo af)
  function mainBlock(segs) {
    const s = [...segs].sort((a, b) => a[0] - b[0]);
    const blocks = [];
    let end = 0;
    for (const x of s) {
      if (!blocks.length || x[0] - end > 90 * MIN) { blocks.push([]); end = 0; }
      blocks[blocks.length - 1].push(x);
      end = Math.max(end, x[1]);
    }
    const len = b => b.reduce((n, x) => n + x[1] - x[0], 0);
    return blocks.sort((a, b) => len(b) - len(a))[0] || [];
  }

  function healthNight(segs) {
    const bySource = {};
    for (const x of segs) if (x[2] !== STAGE.INBED) (bySource[x[3]] = bySource[x[3]] || []).push(x);
    let best = null, bestValue = -1;
    for (const src in bySource) {
      const block = mainBlock(bySource[src]);
      const asleep = block.reduce((n, x) => n + (x[2] ? x[1] - x[0] : 0), 0);
      if (!asleep) continue;
      const staged = block.some(x => x[2] >= 1 && x[2] <= 3);
      const value = asleep + (staged ? 1e10 : 0); // een bron met slaapfasen weet meer
      if (value > bestValue) { bestValue = value; best = { block, src, staged }; }
    }
    return best;
  }

  // Zonder slaapgegevens: zoek de lange, rustige periode in de hartslag van de nacht.
  function estimateNight(days, key) {
    const from = timeAt(key, -240), to = timeAt(key, 660); // 20:00 tot 11:00
    const pts = heartRange(days, from, to);
    if (pts.length < 180) return null;
    const v = new Array(Math.round((to - from) / MIN)).fill(0);
    for (const [t, b] of pts) v[Math.round((t - from) / MIN)] = b;
    const smooth = v.map((x, i) => { const w = v.slice(Math.max(0, i - 7), i + 8).filter(Boolean); return x && w.length ? mean(w) : 0; });
    const base = quantile(smooth.filter(Boolean), .2);
    const calm = smooth.map(x => x > 0 && x <= base * 1.15);
    let best = null, start = -1, last = -1;
    const close = () => { if (start >= 0 && (!best || last - start > best[1] - best[0])) best = [start, last]; };
    calm.forEach((ok, i) => {
      if (!ok) return;
      if (start < 0 || i - last > 21) { close(); start = i; }
      last = i;
    });
    close();
    if (!best || best[1] - best[0] < 180) return null;
    // minstens twee uur ervan moet tussen 00:00 en 07:00 liggen
    if (Math.min(best[1], 660) - Math.max(best[0], 240) < 120) return null;
    return calmSegments(calm, best[0], best[1] + 1, from);
  }

  function calmSegments(calm, a, b, from) {
    const segs = [];
    for (let i = a; i < b; i++) {
      const k = calm[i] ? STAGE.ASLEEP : STAGE.AWAKE, p = segs[segs.length - 1];
      if (p && p[2] === k) p[1] = from + (i + 1) * MIN;
      else segs.push([from + i * MIN, from + (i + 1) * MIN, k, 'hr']);
    }
    return segs;
  }

  // Slaapknop: begin en einde staan vast, onrustige minuten komen uit de hartslag.
  function manualNight(days, start, end) {
    const pts = heartRange(days, start, end);
    if (pts.length < 30) return [[start, end, STAGE.ASLEEP, 'knop']];
    const n = Math.max(1, Math.round((end - start) / MIN)), v = new Array(n).fill(0);
    for (const [t, b] of pts) { const i = Math.round((t - start) / MIN); if (i >= 0 && i < n) v[i] = b; }
    const base = quantile(pts.map(p => p[1]), .3);
    const calm = v.map((x, i) => { const w = v.slice(Math.max(0, i - 3), i + 4).filter(Boolean); return !w.length || mean(w) <= base * 1.2; });
    return calmSegments(calm, 0, n, start);
  }

  function night(days, key, goalHours) {
    const day = days[key];
    let segs = null, kind = null, staged = false, source = '';
    if (day && day.sl.length) {
      const h = healthNight(day.sl);
      if (h) { segs = h.block; kind = 'health'; staged = h.staged; source = h.src; }
    }
    if (!segs && day && day.m.length) {
      const m = [...day.m].sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]))[0];
      segs = manualNight(days, m[0], m[1]); kind = 'manual';
    }
    if (!segs) { segs = estimateNight(days, key); kind = 'hr'; }
    if (!segs || !segs.length) return null;

    const start = segs[0][0], end = Math.max(...segs.map(x => x[1]));
    const total = k => segs.reduce((n, x) => n + (x[2] === k ? x[1] - x[0] : 0), 0) / MIN;
    const deep = total(2), rem = total(3), core = total(1);
    const asleep = Math.min(deep + rem + core + total(4), (end - start) / MIN);
    const awake = Math.max(0, (end - start) / MIN - asleep);
    const beats = heartRange(days, start, end), hr = beats.map(p => p[1]);
    const n = { key, kind, source, staged, segs, start, end, deep, rem, core, asleep, awake, beats,
      hrAvg: hr.length >= 30 ? Math.round(mean(hr)) : null, hrMin: hr.length >= 30 ? Math.min(...hr) : null };
    return Object.assign(n, score(n, days, goalHours || 8));
  }

  // Score = duur (50) + ononderbroken (30) + daling van je hartslag t.o.v. de dag ervoor (20)
  function score(n, days, goalHours) {
    const clamp = x => Math.max(0, Math.min(1, x));
    const parts = [
      { id: 'duur', max: 50, got: Math.round(50 * clamp(n.asleep / (goalHours * 60))) },
      { id: 'rust', max: 30, got: Math.round(30 * clamp((n.asleep / (n.asleep + n.awake) - .7) / .28)) }
    ];
    const before = heartRange(days, n.start - 14 * HOUR, n.start - HOUR).map(p => p[1]);
    if (n.hrAvg && before.length >= 60) {
      n.dip = Math.round((1 - n.hrAvg / mean(before)) * 100);
      parts.push({ id: 'hart', max: 20, got: Math.round(20 * clamp(n.dip / 20)) });
    }
    const max = parts.reduce((a, p) => a + p.max, 0), got = parts.reduce((a, p) => a + p.got, 0);
    return { score: Math.round(got / max * 100), parts };
  }

  // Verhogingen: minstens 3 min boven je grens. In je slaap ligt de grens lager.
  function elevations(days, key, opt) {
    const s = series(days[key]), rest = opt.rest || resting(s) || 65;
    const inSleep = new Array(1440).fill(false);
    let sleepLimit = Infinity;
    for (const n of opt.nights || []) {
      if (!n || !n.hrAvg) continue;
      const base = quantile(n.beats.map(p => p[1]), .5);
      // "wakker" is zonder horloge zelf uit de hartslag afgeleid: een piek daar hoort nog bij de nacht
      for (const x of n.segs) if (x[2] !== STAGE.AWAKE || (n.kind !== 'health' && x[1] - x[0] < 30 * MIN))
        for (let t = x[0]; t < x[1]; t += MIN) if (dayKey(t) === key) inSleep[minuteOf(t)] = true;
      sleepLimit = Math.min(sleepLimit, base + opt.sleepMargin);
    }
    const out = [];
    let cur = null;
    const flush = () => { if (cur && cur.end - cur.start >= 3) { cur.avg = Math.round(cur.sum / cur.n); out.push(cur); } cur = null; };
    for (let i = 0; i < 1440; i++) {
      const v = s[i], asleep = inSleep[i], limit = asleep ? sleepLimit : rest + opt.margin;
      if (v && v >= limit) {
        if (cur && cur.asleep !== asleep) flush();
        if (!cur) cur = { start: i, end: i + 1, peak: 0, sum: 0, n: 0, asleep };
        cur.end = i + 1; cur.sum += v; cur.n++;
        if (v > cur.peak) { cur.peak = v; cur.peakAt = i; }
      } else if (cur && i - cur.end >= 3) flush();
    }
    flush();
    return out;
  }

  // Alles van één dag bij elkaar
  function summary(days, key, set) {
    const s = series(days[key]), v = s.filter(Boolean);
    const tonight = night(days, key, set.goal), next = night(days, addDays(key, 1), set.goal);
    let rest = resting(s);
    const el = elevations(days, key, { rest, margin: set.margin, sleepMargin: set.sleepMargin, nights: [tonight, next] });
    return { key, s, minutes: v.length, avg: v.length ? Math.round(mean(v)) : null, min: v.length ? Math.min(...v) : null,
      max: v.length ? Math.max(...v) : null, rest, night: tonight, el };
  }

  // Voorbeelddata, elke keer gelijk (vaste reeks "toeval")
  function demo(now, count) {
    let seed = 41;
    const r = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const days = {}, today = dayKey(now), get = k => days[k] = days[k] || newDay();
    const sleep = {};
    for (let i = count; i >= -1; i--) {
      const k = addDays(today, -i), late = r() < .35;
      let t = timeAt(k, -75 + Math.round(r() * 60) + (late ? 110 : 0));
      const wake = timeAt(k, 395 + Math.round(r() * 60));
      const segs = [];
      const plan = [1, 2, 1, 3, 1, 2, 1, 3, 0, 1, 2, 3, 1, 3, 0, 1, 3, 1];
      for (let j = 0; t < wake; j++) {
        const f = plan[j % plan.length];
        const len = [6 + r() * (late ? 60 : 12), 22 + r() * 26, Math.max(8, 34 - j * 2) + r() * 12, 12 + j * 1.3 + r() * 12][f];
        const e = Math.min(wake, t + Math.round(len) * MIN);
        if (e <= now) segs.push([t, e, f, 'Voorbeeldhorloge']);
        t = e;
      }
      sleep[k] = segs;
      if (segs.length && segs[segs.length - 1][1] === wake) get(k).sl = segs;
    }
    for (let i = count; i >= 0; i--) {
      const k = addDays(today, -i), d = get(k), base = 57 + 3 * Math.sin(i / 5) + r() * 2;
      const sport = r() < .4 ? 1050 + Math.round(r() * 90) : -1, stress = r() < .5 || !i ? 560 + Math.round(r() * (i ? 320 : 60)) : -1;
      const dream = r() < .3 || !i ? 130 + Math.round(r() * 160) : -1;
      const map = new Array(1440).fill(-1);
      for (const kk of [k, addDays(k, 1)]) for (const x of sleep[kk] || [])
        for (let t = x[0]; t < x[1]; t += MIN) if (dayKey(t) === k) map[minuteOf(t)] = x[2];
      let drift = 0;
      for (let m = 0; m < 1440; m++) {
        if (timeAt(k, m) >= now) break;
        drift = drift * .93 + (r() - .5) * 4.2;
        let v = map[m] >= 0 ? base + [13, 2, -3, 5][map[m]] : base + 17 + 6 * Math.sin((m - 420) / 170);
        if (sport > 0 && m >= sport && m < sport + 46) v = base + 38 + 52 * Math.sin((m - sport) / 46 * Math.PI);
        if (stress > 0 && m >= stress && m < stress + 18) v += 42 * Math.sin((m - stress) / 18 * Math.PI);
        if (dream > 0 && map[m] > 0 && m >= dream && m < dream + 9) v += 27;
        d.b[m] = Math.round(v + drift);
      }
    }
    return days;
  }

  root.Core = { MIN, HOUR, STAGE, dayKey, dayStart, addDays, minuteOf, timeAt, nightKey, newDay, mean, quantile,
    parseHeartRate, series, resting, heartRange, night, elevations, summary, demo };
})(typeof window === 'undefined' ? globalThis : window);
