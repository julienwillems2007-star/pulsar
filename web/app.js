// Pulsar - schermen en gedrag
'use strict';
{
  const C = Core, B = Bridge, $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const defaults = { margin: 40, sleepMargin: 18, goal: 8, alerts: true, health: false, healthWrite: false, lastDevice: null, nightStart: null, lastSync: null };

  let real = {}, demoDays = null, set = Object.assign({}, defaults);
  let view = 'puls', range = 7, nightSel = null, openDay = null;
  let link = { state: 'off', name: '', battery: null }, found = [], scanning = false, bpm = null, bpmAt = 0, recent = [];
  let minute = null, highSince = 0, lastAlert = 0, message = '', syncing = false, wipeAsk = false;
  let cache = {};

  const days = () => demoDays || real;
  const today = () => C.dayKey(Date.now());
  const sum = key => cache[key] || (cache[key] = C.summary(days(), key, set));
  const hm = t => new Date(t).toLocaleTimeString('nl', { hour: '2-digit', minute: '2-digit' });
  const mm = m => String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  const dur = m => Math.floor(Math.round(m) / 60) + ' u ' + String(Math.round(m) % 60).padStart(2, '0');
  const fmt = (key, o) => new Date(C.dayStart(key)).toLocaleDateString('nl', o);
  const dayName = key => key === today() ? 'Vandaag' : key === C.addDays(today(), -1) ? 'Gisteren' : fmt(key, { weekday: 'long', day: 'numeric', month: 'long' });
  const cap = s => s[0].toUpperCase() + s.slice(1);
  const restNow = () => { // rusthartslag: vandaag, anders de laatste week
    const v = []; for (let i = 0; i < 7; i++) { const r = sum(C.addDays(today(), -i)).rest; if (r) v.push(r); }
    return v.length ? C.quantile(v, .5) : 65;
  };
  const limitNow = () => restNow() + set.margin;

  // ---------- opslag ----------
  const saveMeta = () => B.save('meta', JSON.stringify(set));
  const saveDay = key => B.save('day-' + key, JSON.stringify(real[key]));
  const dayOf = key => real[key] = real[key] || C.newDay();

  async function load() {
    const files = await B.load();
    for (const name in files) {
      try {
        const v = JSON.parse(files[name]);
        if (name === 'meta') Object.assign(set, v);
        else if (/^day-\d{4}-\d\d-\d\d$/.test(name)) real[name.slice(4)] = Object.assign(C.newDay(), v);
      } catch (e) { console.warn('Onleesbaar bestand', name); }
    }
  }

  // Minuten die Swift opnam, ook met het scherm uit
  async function collect() {
    if (!B.native) return;
    const list = await B.pending();
    if (!list.length) return;
    const touched = new Set();
    for (const [min, v] of list) { const t = min * C.MIN, k = C.dayKey(t); dayOf(k).b[C.minuteOf(t)] = v; touched.add(k); }
    for (const k of touched) await saveDay(k);
    await B.ack(list[list.length - 1][0]); // pas wissen als het hier bewaard is
    cache = {};
  }

  function heart(v) {
    const now = Date.now();
    bpm = v; bpmAt = now;
    recent.push([now, v]); recent = recent.filter(p => now - p[0] < 300000);
    if (!B.native) { // in de browser houden we zelf minuutgemiddelden bij
      const m = Math.floor(now / C.MIN);
      if (minute && minute.m !== m) {
        const t = minute.m * C.MIN, k = C.dayKey(t);
        dayOf(k).b[C.minuteOf(t)] = Math.round(minute.s / minute.n); saveDay(k); cache = {}; minute = null;
      }
      minute = minute || { m, s: 0, n: 0 }; minute.s += v; minute.n++;
    }
    if (set.alerts && !demoDays && v >= limitNow()) {
      highSince = highSince || now;
      if (now - highSince > 60000 && now - lastAlert > 900000) { lastAlert = now; notice('Verhoogde hartslag: ' + v + ' slagen per minuut.'); }
    } else highSince = 0;
    if (view === 'puls') paintLive();
  }

  function notice(text) {
    $('notice').hidden = false; $('notice').innerHTML = esc(text) + ' <button data-act="closeNotice">Sluiten</button>';
  }

  async function syncHealth() {
    if (syncing) return;
    syncing = true; message = 'Gezondheid wordt gelezen…'; if (view === 'link') render();
    try {
      const span = set.lastSync ? 7 : 60;
      const r = await B.healthSync(span);
      if (!r.hr.length && !r.sleep.length) message = 'Geen gegevens gevonden. Kijk in de Gezondheid-app bij Delen > Apps > Pulsar of lezen is toegestaan.';
      else {
        const touched = new Set(), first = C.addDays(today(), -span + 1);
        if (r.hr.length) for (const k in real) if (k >= first) { real[k].h = {}; touched.add(k); }
        if (r.sleep.length) for (const k in real) if (k > first) { real[k].sl = []; touched.add(k); }
        for (const [min, v] of r.hr) { const t = min * C.MIN, k = C.dayKey(t); if (k >= first) { dayOf(k).h[C.minuteOf(t)] = v; touched.add(k); } }
        for (const x of r.sleep) { const k = C.nightKey(x[0]); if (k > first) { dayOf(k).sl.push(x); touched.add(k); } }
        for (const k of touched) await saveDay(k);
        set.lastSync = Date.now(); message = 'Bijgewerkt om ' + hm(set.lastSync) + '.';
      }
      set.health = true; saveMeta(); cache = {};
    } catch (e) { message = String(e.message || e); }
    syncing = false; render(); pushWidget();
  }

  // ---------- tekenen ----------
  const polar = (minuteOfDay, r) => { const a = minuteOfDay / 1440 * 2 * Math.PI - Math.PI / 2; return [180 + r * Math.cos(a), 180 + r * Math.sin(a)].map(x => x.toFixed(1)); };
  const R0 = 104, R1 = 160;

  // Slaap binnen deze dag, als [van, tot] in minuten
  function sleepSpans(s) {
    const a = C.dayStart(s.key), z = C.dayStart(C.addDays(s.key, 1));
    return [s.night, sum(C.addDays(s.key, 1)).night].filter(n => n && n.end > a && n.start < z)
      .map(n => [n.start <= a ? 0 : C.minuteOf(n.start), n.end >= z ? 1439 : C.minuteOf(n.end)]);
  }

  // Zelfde vorm als Shared/WidgetData.swift
  function widgetData() {
    const key = today(), s = sum(key), d = days()[key] || C.newDay(), ring = [], hot = [];
    let last = -1;
    for (let m = 0; m < 1440; m++) if (d.b[m] || d.h[m]) last = m;
    for (let m = 0; m < 1440; m += 20) {
      const v = s.s.slice(m, m + 20).filter(Boolean);
      ring.push(v.length ? Math.round(C.mean(v)) : 0);
      hot.push(s.el.some(e => e.start < m + 20 && e.end > m));
    }
    const o = { day: key, rest: s.rest, avg: s.avg, max: s.max, score: s.night ? s.night.score : null, ring, hot, sleep: sleepSpans(s) };
    if (last >= 0) { o.bpm = d.b[last] || d.h[last]; o.at = C.timeAt(key, last) / 1000; }
    return o;
  }
  let sentWidget = '';
  function pushWidget() {
    if (!B.native) return;
    const text = JSON.stringify(withReal(widgetData));
    if (text === sentWidget) return;
    sentWidget = text;
    B.widget(text).catch(e => console.warn('Widget', e));
  }

  // Voorbeeld van de widget, met de maten uit Widget/PulsarWidget.swift
  function widgetPreview() {
    const d = widgetData(), P = (m, r) => { const a = m / 1440 * 2 * Math.PI - Math.PI / 2; return (100 + 100 * r * Math.cos(a)).toFixed(1) + ' ' + (100 + 100 * r * Math.sin(a)).toFixed(1); };
    const ring = '<svg viewBox="0 0 200 200" aria-hidden="true">' + d.ring.map((v, i) => { const m = i * 20 + 10, l = v ? .04 + .34 * Math.min(1, Math.max(0, (v - 40) / 90)) : .025;
      return `<path d="M${P(m, .62)}L${P(m, .62 + l)}" stroke="var(--${v ? d.hot[i] ? 'orange' : 'cyan' : 'line'})" stroke-width="3.2"/>`; }).join('') +
      d.sleep.map(([f, t]) => `<path d="M${P(f, .56)}A56 56 0 ${t - f > 720 ? 1 : 0} 1 ${P(t, .56)}" fill="none" stroke="var(--s3)" stroke-width="3.5"/>`).join('') +
      `<text class="wnum" x="100" y="112" text-anchor="middle">${d.bpm || '–'}</text><text class="wtime" x="100" y="132" text-anchor="middle">${d.at ? hm(d.at * 1000) : 'geen meting'}</text></svg>`;
    const rows = [['Rust', d.rest], ['Gemiddeld', d.avg], ['Slaapscore', d.score]].map(([n, v]) => `<div><dt>${n}</dt><dd>${v ?? '–'}</dd></div>`).join('');
    const lock = `<div class="lock"><div class="lc"><span>♥</span><b>${d.bpm || '–'}</b></div><div class="lr"><b>${d.bpm || '–'}</b><span>Gemiddeld ${d.avg ?? '–'}<br>Slaapscore ${d.score ?? '–'}</span></div></div>`;
    return `<div class="widgets" role="img" aria-label="Voorbeeld van de widgets voor het beginscherm en het toegangsscherm"><div class="wid"><div>${ring}</div></div>${lock}<div class="wid wide"><div>${ring}<dl>${rows}</dl></div></div></div>`;
  }

  // 24 uur rond: elke spaak is tien minuten, lengte is hartslag, binnenring is slaap
  function dial(s, big, label, now) {
    let grid = '', cool = '', hot = '', arcs = '';
    for (let m = 0; m < 1440; m += 10) {
      const v = s.s.slice(m, m + 10).filter(Boolean);
      const [x0, y0] = polar(m + 5, R0);
      const [gx, gy] = polar(m + 5, R0 + 3); grid += `M${x0} ${y0}L${gx} ${gy}`;
      if (!v.length) continue;
      const mean = C.mean(v), [x1, y1] = polar(m + 5, R0 + 4 + (R1 - R0) * Math.max(0, Math.min(1, (mean - 40) / 90)));
      if (s.el.some(e => e.start < m + 10 && e.end > m)) hot += `M${x0} ${y0}L${x1} ${y1}`; else cool += `M${x0} ${y0}L${x1} ${y1}`;
    }
    for (const [f, t] of sleepSpans(s)) {
      const [ax, ay] = polar(f, 96), [bx, by] = polar(t, 96);
      arcs += `<path d="M${ax} ${ay}A96 96 0 ${t - f > 720 ? 1 : 0} 1 ${bx} ${by}" fill="none" stroke="var(--s3)" stroke-width="5"/>`;
    }
    const hours = [0, 6, 12, 18].map(h => { const [x, y] = polar(h * 60, 171); return `<text x="${x}" y="${+y + 4.5}" text-anchor="middle">${h}</text>`; }).join('');
    const ticks = [...Array(24).keys()].filter(h => h % 6).map(h => { const [x, y] = polar(h * 60, 168), [u, w] = polar(h * 60, 173); return `M${x} ${y}L${u} ${w}`; }).join('');
    const hand = now == null ? '' : (() => { const [x, y] = polar(now, 90), [u, w] = polar(now, 164); return `<path d="M${x} ${y}L${u} ${w}" stroke="var(--ice)" stroke-width="2"/>`; })();
    return `<svg class="dial" id="dial" data-key="${s.key}" viewBox="0 0 360 360" role="img" aria-label="Hartslag rond de klok, gemiddeld ${s.avg || 'onbekend'}">
      <circle cx="180" cy="180" r="${R0}" fill="#071a21"/>
      <circle class="core" id="core" cx="180" cy="180" r="84" fill="none" stroke="var(--cyan)" stroke-width="2" opacity=".35"/>
      <path d="${grid}" stroke="var(--line)" stroke-width="3.2"/><path d="${ticks}" stroke="var(--dim)" stroke-width="1.5"/>
      <path d="${cool}" stroke="var(--cyan)" stroke-width="3.2"/><path d="${hot}" stroke="var(--orange)" stroke-width="3.6"/>
      ${arcs}${hours}${hand}
      <text class="bpm" id="big" x="180" y="205" text-anchor="middle">${big}</text>
      <text class="unitlabel" id="bigLabel" x="180" y="234" text-anchor="middle">${label}</text></svg>
      <p class="read dim" id="read">Raak de ring aan om een tijdstip af te lezen</p>`;
  }

  function dialRead(e) {
    const svg = $('dial'), r = svg.getBoundingClientRect(), k = 360 / r.width;
    const x = (e.clientX - r.left) * k - 180, y = (e.clientY - r.top) * k - 180;
    if (Math.hypot(x, y) < 85) return;
    const m = Math.floor(((Math.atan2(y, x) / 2 / Math.PI + 1.25) % 1) * 144) * 10, s = sum(svg.dataset.key);
    const v = s.s.slice(m, m + 10).filter(Boolean), hot = s.el.some(x => x.start < m + 10 && x.end > m);
    $('read').innerHTML = `${mm(m)} tot ${mm(m + 10)}: ` + (v.length ? `<b>${Math.round(C.mean(v))}</b> slagen per minuut${hot ? ', verhoogd' : ''}` : 'niet gemeten');
  }

  const gauges = a => '<dl class="gauges">' + a.map(([t, v, u]) => `<div><dt>${t}</dt><dd>${v == null ? '–' : v}${v != null && u ? ` <small>${u}</small>` : ''}</dd></div>`).join('') + '</dl>';
  const elevationList = (s) => s.el.length ? '<ul class="list">' + s.el.map(e => `<li><div><span class="grow">${mm(e.start)} tot ${mm(e.end)}<small>${e.asleep ? 'Tijdens je slaap' : 'Terwijl je wakker was'}, ${e.end - e.start} min</small></span><span class="num hot">${e.peak}</span><small>piek</small></div></li>`).join('') + '</ul>' : '<p class="dim">Geen verhogingen gemeten.</p>';

  function lineChart(id, pts, from, to, h, opt = {}) {
    if (pts.length < 2) return '';
    const W = 400, v = pts.map(p => p[1]), lo = Math.floor((Math.min(...v) - 4) / 10) * 10, hi = Math.ceil((Math.max(...v) + 4) / 10) * 10;
    const X = t => 30 + (t - from) / (to - from) * (W - 32), Y = b => 6 + (hi - b) / (hi - lo) * (h - 12);
    let d = '', last = 0;
    for (const [t, b] of pts) { d += (t - last > (opt.gap || 600000) ? 'M' : 'L') + X(t).toFixed(1) + ' ' + Y(b).toFixed(1); last = t; }
    const g = [lo, hi].map(b => `<path d="M30 ${Y(b)}H${W}" stroke="var(--line)"/><text x="0" y="${Y(b) + 4}">${b}</text>`).join('');
    return `<svg id="${id}" viewBox="0 0 ${W} ${h}" role="img" aria-label="Hartslag van ${Math.min(...v)} tot ${Math.max(...v)}">${g}<path d="${d}" fill="none" stroke="var(--cyan)" stroke-width="2" stroke-linejoin="round"/></svg>`;
  }

  // ---------- schermen ----------
  const demoBar = () => demoDays ? '<div class="demo"><span>Dit is voorbeelddata</span><button data-act="demoOff">Sluit voorbeeld</button></div>' : '';

  function puls() {
    const s = sum(today()), d = new Date(), now = d.getHours() * 60 + d.getMinutes(), live = isLive();
    const lastV = s.s.reduce((a, v) => v || a, 0);
    if (!s.minutes && !live) return demoBar() + dial(s, '–', 'nog geen meting', now) +
      '<div class="empty"><h2>Doe je band om en koppel hem</h2><p class="dim">Zodra er metingen binnenkomen, vult de ring zich rond de klok.</p><button class="btn main" data-go="link">Koppelen</button>' + (demoDays ? '' : '<button class="btn" data-act="demoOn">Bekijk met voorbeelddata</button>') + '</div>';
    return demoBar() + dial(s, live ? bpm : lastV, live ? 'live, slagen per minuut' : 'laatste meting', now) +
      gauges([['Rust', s.rest], ['Gemiddeld', s.avg], ['Hoogste', s.max]]) +
      '<div id="live"></div>' +
      `<h3>Verhogingen vandaag</h3>${elevationList(s)}
      <p class="dim" style="margin-top:10px">Telt vanaf ${(s.rest || restNow()) + set.margin} slagen, minstens 3 minuten lang. Je past de grens aan bij Koppelen.</p>`;
  }
  const isLive = () => bpm && Date.now() - bpmAt < 12000;
  function paintLive() {
    if (!$('dial') || view !== 'puls') return;
    const live = isLive();
    if (live) { $('big').textContent = bpm; $('bigLabel').textContent = 'live, slagen per minuut'; $('core').style.setProperty('--beat', 60 / bpm + 's'); }
    else if (bpm) $('bigLabel').textContent = 'laatste meting';
    $('core').classList.toggle('beat', !!live);
    if ($('live')) $('live').innerHTML = live && recent.length > 5 ? '<h3>Laatste 5 minuten</h3>' + lineChart('liveChart', recent, Date.now() - 300000, Date.now(), 110, { gap: 10000 }) : '';
  }

  const PART = { duur: 'Duur', rust: 'Doorslapen', hart: 'Hartslagdaling' };
  const verdict = n => n.score >= 85 ? 'Je sliep heel goed' : n.score >= 70 ? 'Je sliep goed' : n.score >= 50 ? 'Je sliep matig' : 'Je sliep slecht';
  function hypnogram(n) {
    const lanes = n.staged ? [[0, 'Wakker'], [3, 'Rem'], [1, 'Licht'], [2, 'Diep']] : [[0, 'Wakker'], [4, 'Slaap']];
    const W = 400, L = 54, H = lanes.length * 30, X = t => L + (t - n.start) / (n.end - n.start) * (W - L);
    const fill = { 0: 'var(--s0)', 1: 'var(--s1)', 2: 'var(--s2)', 3: 'var(--s3)', 4: 'var(--s1)' };
    return `<svg viewBox="0 0 ${W} ${H + 20}" role="img" aria-label="Slaapverloop van ${hm(n.start)} tot ${hm(n.end)}">` +
      lanes.map(([k, name], i) => `<path d="M${L} ${i * 30 + 25}H${W}" stroke="var(--line)"/><text x="0" y="${i * 30 + 20}">${name}</text>`).join('') +
      n.segs.map(x => { const i = lanes.findIndex(l => l[0] === x[2] || (n.staged && x[2] === 4 && l[0] === 1)); return i < 0 ? '' : `<rect x="${X(x[0]).toFixed(1)}" y="${i * 30 + 7}" width="${Math.max(1.5, X(x[1]) - X(x[0]) - 1).toFixed(1)}" height="18" fill="${fill[x[2]]}"/>`; }).join('') +
      `<text x="${L}" y="${H + 16}">${hm(n.start)}</text><text x="${W}" y="${H + 16}" text-anchor="end">${hm(n.end)}</text></svg>`;
  }
  const nightBtn = () => demoDays ? '' : set.nightStart ? `<button class="btn main" data-act="nightStop">Ik ben wakker</button><p class="dim">Slaapopname loopt sinds ${hm(set.nightStart)}.</p>` : '<button class="btn" data-act="nightStart">Ik ga nu slapen</button>';

  function slaap() {
    const key = nightSel || today(), n = sum(key).night;
    const pager = `<div class="pager"><button data-act="nightPrev" aria-label="Vorige nacht">‹</button><span>${key === today() ? 'Afgelopen nacht' : 'Nacht naar ' + fmt(key, { weekday: 'long', day: 'numeric', month: 'long' })}</span><button data-act="nightNext" aria-label="Volgende nacht" ${key >= today() ? 'disabled' : ''}>›</button></div>`;
    if (!n) return demoBar() + pager + `<div class="empty"><h2>Geen slaap gemeten</h2><p class="dim">Draag je band of horloge in bed, of laat Pulsar je slaap uit Apple Gezondheid lezen. Tik voor het slapen op de knop voor een nauwkeurig begin en einde.</p></div>` + nightBtn();
    const kind = { health: 'Uit Apple Gezondheid: ' + esc(n.source), manual: 'Opgenomen met de slaapknop', hr: 'Schatting op basis van je hartslag, zonder slaapfasen' }[n.kind];
    const el = [...sum(C.addDays(key, -1)).el.filter(e => e.asleep && C.timeAt(C.addDays(key, -1), e.start) >= n.start), ...sum(key).el.filter(e => e.asleep && C.timeAt(key, e.start) < n.end)];
    return demoBar() + pager +
      `<div class="score"><b>${n.score}</b><div><h2>${verdict(n)}</h2><p class="dim">${dur(n.asleep)} geslapen van ${dur((n.end - n.start) / C.MIN)}</p></div></div>` +
      hypnogram(n) + gauges([['Gemiddeld', n.hrAvg], ['Laagste', n.hrMin], ['Wakker', Math.round(n.awake), 'min']]) +
      '<h3>Hartslag tijdens je slaap</h3>' + (lineChart('nightChart', n.beats, n.start, n.end, 120) || '<p class="dim">Niet gemeten.</p>') +
      `<h3>Verhogingen in je slaap</h3>${elevationList({ el })}` +
      '<h3>Zo is je score opgebouwd</h3><div class="bars">' + n.parts.map(p => `<span>${PART[p.id]}</span><i style="--w:${p.got / p.max * 100}%"></i><span>${p.got} van ${p.max}</span>`).join('') + '</div>' +
      (n.staged ? '<h3>Slaapfasen</h3><div class="bars">' + [['Diep', n.deep, '--s2'], ['Licht', n.core, '--s1'], ['Rem', n.rem, '--s3']].map(([a, m, c]) => `<span>${a}</span><i style="--w:${m / n.asleep * 100}%;--c:var(${c})"></i><span>${dur(m)}</span>`).join('') + '</div>' : '') +
      `<p class="dim" style="margin-top:18px">${kind}</p>` + nightBtn();
  }

  const list = (n, skip = 0) => [...Array(n).keys()].map(i => sum(C.addDays(today(), i - n + 1 - skip)));
  const avgOf = (a, f) => { const v = a.map(f).filter(x => x != null); return v.length ? Math.round(C.mean(v)) : null; };

  function log() {
    if (openDay) return dayDetail(openDay);
    const L = list(range), P = list(range, range), avg = avgOf(L, s => s.avg), before = P.filter(s => s.avg).length >= range / 2 ? avgOf(P, s => s.avg) : null;
    const diff = avg != null && before != null ? avg - before : null;
    const head = demoBar() + `<div class="seg">${[7, 30].map(n => `<button data-range="${n}" aria-pressed="${range === n}">${n} dagen</button>`).join('')}</div>`;
    if (avg == null && !L.some(s => s.night)) return head + '<div class="empty"><h2>Je logboek is nog leeg</h2><p class="dim">Elke dag met metingen komt hier te staan, met gemiddelde, slaap en verhogingen.</p></div>';
    const W = 400, H = 190, all = L.filter(s => s.avg), lo = 40, hi = Math.max(120, Math.ceil(Math.max(0, ...all.map(s => s.max)) / 20) * 20);
    const w = (W - 32) / range, X = i => 32 + (i + .5) * w, Y = v => 8 + (hi - v) / (hi - lo) * (H - 16);
    const chart = `<svg viewBox="0 0 ${W} ${H + 20}" role="group" aria-label="Hartslag per dag">` +
      [lo, (lo + hi) / 2, hi].map(v => `<path d="M32 ${Y(v)}H${W}" stroke="var(--line)"/><text x="0" y="${Y(v) + 4}">${v}</text>`).join('') +
      (avg == null ? '' : `<path d="M32 ${Y(avg)}H${W}" stroke="var(--dim)" stroke-dasharray="4 4"/>`) +
      L.map((s, i) => { const bw = Math.min(14, w - 3), show = range === 7 || (range - 1 - i) % 7 === 0;
        return (s.avg ? `<rect x="${X(i) - bw / 2}" y="${Y(s.max)}" width="${bw}" height="${Math.max(2, Y(s.min) - Y(s.max))}" rx="3" fill="var(--s2)"/><rect x="${X(i) - bw / 2}" y="${Y(s.avg) - 2}" width="${bw}" height="4" fill="var(--ice)"/>` : '') +
          (show ? `<text x="${X(i)}" y="${H + 16}" text-anchor="middle">${range === 7 ? fmt(s.key, { weekday: 'short' }) : fmt(s.key, { day: 'numeric', month: 'numeric' })}</text>` : '') +
          `<rect x="${32 + i * w}" y="0" width="${w}" height="${H}" fill="transparent" data-day="${s.key}" style="cursor:pointer"><title>${esc(dayName(s.key))}: gemiddeld ${s.avg || 'onbekend'}, ${s.min || '–'} tot ${s.max || '–'}</title></rect>`; }).join('') + '</svg>';
    return head + `<div class="score"><b>${avg ?? '–'}</b><div><h2>Gemiddeld per dag</h2><p class="dim">${diff == null ? 'Nog geen eerdere periode om mee te vergelijken' : diff === 0 ? 'Gelijk aan de periode ervoor' : Math.abs(diff) + (diff > 0 ? ' hoger' : ' lager') + ' dan de ' + range + ' dagen ervoor'}</p></div></div>` +
      chart + '<p class="dim">Balk: laagste tot hoogste. Witte streep: gemiddelde van die dag.</p>' +
      gauges([['Rust', avgOf(L, s => s.rest)], ['Slaapscore', avgOf(L, s => s.night && s.night.score)], ['Verhogingen', L.reduce((n, s) => n + s.el.length, 0)]]) +
      '<h3>Dag voor dag</h3><ul class="list">' + [...L].reverse().filter(s => s.avg || s.night).map(s => `<li><button data-day="${s.key}"><span class="grow">${esc(cap(dayName(s.key)))}<small>${s.night ? 'Slaap ' + s.night.score + ', ' + dur(s.night.asleep) : 'Geen slaap gemeten'}${s.el.length ? `, ${s.el.length} ${s.el.length === 1 ? 'verhoging' : 'verhogingen'}` : ''}</small></span><span class="num">${s.avg ?? '–'}</span><span aria-hidden="true">›</span></button></li>`).join('') + '</ul>';
  }

  function dayDetail(key) {
    const s = sum(key);
    return demoBar() + `<div class="pager"><button data-act="dayBack" aria-label="Terug naar logboek">‹</button><span>${esc(cap(dayName(key)))}</span><span style="width:48px"></span></div>` +
      dial(s, s.avg ?? '–', 'gemiddeld') + gauges([['Rust', s.rest], ['Laagste', s.min], ['Hoogste', s.max]]) +
      `<h3>Verhogingen</h3>${elevationList(s)}` +
      (s.night ? `<h3>De nacht ervoor</h3><ul class="list"><li><button data-night="${key}"><span class="grow">${verdict(s.night)}<small>${dur(s.night.asleep)}, van ${hm(s.night.start)} tot ${hm(s.night.end)}</small></span><span class="num">${s.night.score}</span><span aria-hidden="true">›</span></button></li></ul>` : '');
  }

  function koppel() {
    const on = link.state === 'on', busy = link.state === 'busy';
    const num = (id, label, sub, min, max, step = 1) => `<div class="row"><label for="f-${id}">${label}<small>${sub}</small></label><input type="number" id="f-${id}" data-set="${id}" min="${min}" max="${max}" step="${step}" inputmode="decimal" value="${set[id]}"></div>`;
    const tog = (id, label, sub) => `<div class="row"><label for="f-${id}">${label}<small>${sub}</small></label><input type="checkbox" id="f-${id}" data-set="${id}" ${set[id] ? 'checked' : ''}></div>`;
    return `<h2>${on ? esc(link.name) + ' is verbonden' : busy ? 'Verbinden met ' + esc(link.name) + '…' : 'Koppel je hartslagband'}</h2>
      <p class="dim">${on ? (link.battery != null ? 'Batterij ' + link.battery + '%. ' : '') + 'Pulsar meet door terwijl je scherm uit is.' : 'Werkt met elke band of elk horloge dat hartslag uitzendt via Bluetooth. Doe een band eerst om, dan pas zendt hij.'}</p>` +
      (on || busy ? '<button class="btn" data-act="unlink">Verbinding verbreken</button>' : `<button class="btn main" data-act="${scanning ? 'scanStop' : 'scan'}">${scanning ? 'Stop met zoeken' : 'Zoek apparaten'}</button>`) +
      (scanning && !found.length ? '<p class="dim">Zoeken…</p>' : '') +
      (!on && !busy && found.length ? '<ul class="list" style="margin-top:12px">' + found.map(d => `<li><button data-device="${esc(d.id)}"><span class="grow">${esc(d.name)}<small>${d.rssi > -65 ? 'Dichtbij' : d.rssi > -85 ? 'In de buurt' : 'Zwak signaal'}</small></span><span>Verbind</span></button></li>`).join('') + '</ul>' : '') +
      `<h3>Apple Gezondheid</h3><p class="dim">Leest hartslag en slaap, ook van je Apple Watch. Alles blijft op je iPhone.</p>
      <button class="btn" data-act="health" ${syncing ? 'disabled' : ''}>${set.health ? 'Nu bijwerken' : 'Verbind met Gezondheid'}</button><p class="dim" id="msg" role="status">${esc(message)}</p>` +
      (B.native ? tog('healthWrite', 'Bandmetingen opslaan in Gezondheid', 'Eén gemiddelde per minuut') : '') +
      '<h3>Verhoging en slaap</h3>' + num('margin', 'Grens overdag', 'Slagen boven je rusthartslag', 10, 120) + num('sleepMargin', 'Grens in je slaap', 'Slagen boven je normale slaaphartslag', 5, 60) +
      num('goal', 'Slaapdoel', 'Uren per nacht', 4, 12, .5) + tog('alerts', 'Melding bij verhoging', 'Na een minuut boven ' + limitNow() + ', met verbonden band') +
      '<h3>Widget</h3><p class="dim">Voor je beginscherm en je toegangsscherm. Houd op je iPhone een lege plek op het beginscherm ingedrukt, tik op Wijzig, dan op Voeg widget toe, en zoek Pulsar.</p>' + widgetPreview() +
      '<h3>Gegevens</h3>' + (demoDays ? '<button class="btn" data-act="demoOff">Sluit voorbeeld</button>' : '<button class="btn" data-act="demoOn">Bekijk met voorbeelddata</button>') +
      (B.native ? '<button class="btn" data-act="export">Exporteer als CSV</button>' : '') +
      (wipeAsk ? '<p style="margin-top:12px">Alle metingen in Pulsar verdwijnen voorgoed. Gezondheid blijft zoals het is.</p><button class="btn main" data-act="wipeYes">Wis alles</button><button class="btn" data-act="wipeNo">Bewaar ze</button>' : '<button class="btn" data-act="wipe">Wis alle metingen</button>') +
      '<p class="dim" style="margin-top:20px">Pulsar is geen medisch hulpmiddel. Heb je klachten of maak je je zorgen over je hartslag, bel dan je huisarts.</p>';
  }

  function status() {
    $('led').className = 'led ' + link.state;
    $('statusText').textContent = link.state === 'on' ? link.name : link.state === 'busy' ? 'Verbinden…' : 'Geen band';
    document.querySelectorAll('nav button').forEach(b => b.dataset.go === view ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  }
  function render(top) {
    const el = $('screen'), y = el.scrollTop;
    el.innerHTML = { puls, slaap, log, link: koppel }[view]();
    el.scrollTop = top ? 0 : y;
    status(); paintLive();
  }
  function go(v) { view = v; openDay = null; if (v === 'slaap') nightSel = null; wipeAsk = false; render(true); }

  const csv = () => 'datum,tijd,hartslag,bron\n' + Object.keys(real).sort().map(k => {
    const d = real[k]; let o = '';
    for (let m = 0; m < 1440; m++) { const v = d.b[m] || d.h[m]; if (v) o += `${k},${mm(m)},${v},${d.b[m] ? 'band' : 'gezondheid'}\n`; }
    return o; }).join('');

  const act = {
    closeNotice() { $('notice').hidden = true; },
    demoOn() { demoDays = C.demo(Date.now(), 62); cache = {}; go('puls'); },
    demoOff() { demoDays = null; cache = {}; nightSel = null; go('puls'); },
    async scan() {
      found = []; scanning = B.native; message = ''; render();
      try { await B.scan(); } catch (e) { scanning = false; notice(String(e.message || e)); }
      render();
    },
    scanStop() { scanning = false; B.stopScan(); render(); },
    unlink() { set.lastDevice = null; saveMeta(); B.disconnect(); },
    health: syncHealth,
    nightStart() { set.nightStart = Date.now(); saveMeta(); render(); },
    nightStop() {
      const a = set.nightStart, z = Date.now(); set.nightStart = null; saveMeta();
      if (z - a < 20 * C.MIN) notice('Korter dan 20 minuten, dus niet bewaard.');
      else if (z - a > 16 * C.HOUR) notice('De opname liep langer dan 16 uur en is niet bewaard.');
      else { const k = C.nightKey(a); dayOf(k).m.push([a, z]); saveDay(k); cache = {}; nightSel = k; }
      render(true);
    },
    nightPrev() { nightSel = C.addDays(nightSel || today(), -1); render(true); },
    nightNext() { nightSel = C.addDays(nightSel || today(), 1); render(true); },
    dayBack() { openDay = null; render(true); },
    export() { B.share('pulsar.csv', csv()).catch(e => notice(String(e.message || e))); },
    wipe() { wipeAsk = true; render(); }, wipeNo() { wipeAsk = false; render(); },
    async wipeYes() { await B.wipe(); real = {}; cache = {}; minute = null; recent = []; set.lastSync = null; set.nightStart = null; await saveMeta(); wipeAsk = false; notice('Alle metingen zijn gewist.'); render(); pushWidget(); }
  };

  document.addEventListener('click', e => {
    const b = e.target.closest('[data-go],[data-act],[data-day],[data-night],[data-range],[data-device]');
    if (!b) return;
    const d = b.dataset;
    if (d.go) go(d.go);
    else if (d.act) act[d.act]();
    else if (d.day) { openDay = d.day; render(true); }
    else if (d.night) { go('slaap'); nightSel = d.night; render(true); }
    else if (d.range) { range = +d.range; render(); }
    else if (d.device) { scanning = false; B.connect(d.device); }
  });
  document.addEventListener('change', e => {
    const id = e.target.dataset.set; if (!id) return;
    if (e.target.type === 'checkbox') set[id] = e.target.checked;
    else { const v = parseFloat(e.target.value.replace(',', '.')); set[id] = isFinite(v) ? Math.min(+e.target.max, Math.max(+e.target.min, v)) : defaults[id]; }
    saveMeta(); cache = {}; config(); render(); pushWidget();
  });
  for (const t of ['pointerdown', 'pointermove']) document.addEventListener(t, e => { if (e.target.closest && e.target.closest('#dial')) dialRead(e); });

  // Rekent met de echte metingen, ook als het voorbeeld openstaat
  function withReal(fn) {
    if (!demoDays) return fn();
    const keep = demoDays, c = cache; demoDays = null; cache = {};
    try { return fn(); } finally { demoDays = keep; cache = c; }
  }
  const config = () => { const limit = withReal(limitNow); return B.config({ limit, alerts: set.alerts, healthWrite: set.healthWrite }); };

  B.listen(e => {
    if (e.type === 'hr') return heart(e.bpm);
    if (e.type === 'found') { const i = found.findIndex(d => d.id === e.id); if (i < 0) found.push(e); else return void (found[i] = e); }
    if (e.type === 'link') { link = { state: e.state, name: e.name || 'Hartslagmeter', battery: e.state === 'on' ? link.battery : null }; if (e.state === 'on') { scanning = false; found = []; if (e.id) { set.lastDevice = e.id; saveMeta(); } if (demoDays) { demoDays = null; cache = {}; } } }
    if (e.type === 'battery') link.battery = e.level;
    if (e.type === 'error') { scanning = false; notice(e.text); }
    if (e.type === 'resume') return void resume();
    if (view === 'link') render(); else status();
  });

  async function resume() {
    await collect().catch(e => notice('Metingen ophalen lukte niet: ' + (e.message || e)));
    config(); render(); pushWidget();
    if (B.native && set.health && Date.now() - (set.lastSync || 0) > 600000) syncHealth();
  }

  (async () => {
    try { await load(); } catch (e) { notice('Je opgeslagen metingen konden niet worden gelezen.'); }
    if (!B.native && !Object.keys(real).length) demoDays = C.demo(Date.now(), 62);
    render(true);
    if (B.native) { await resume(); if (set.lastDevice) B.connect(set.lastDevice).catch(() => {}); }
    setInterval(async () => {
      if (demoDays) cache = {};
      await collect().catch(() => {});
      pushWidget();
      if (view === 'puls') { const r = $('read'), keep = r && r.innerHTML; render(); if (keep) $('read').innerHTML = keep; }
    }, 60000);
    setInterval(paintLive, 5000);
  })();
}
