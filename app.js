/* Page code: fetches forecasts, remembers them for dead zones, and draws the results. */
{
const E = Engine, D = ROUTE_DATA, P = D.points, $ = id => document.getElementById(id);
const ROUTES = {
  north: { name: 'Casper & Billings', roads: 'I-80, I-25, I-90' },
  monida: { name: 'Utah & Butte', roads: 'I-80, I-15, I-90' },
  boise: { name: 'Utah & Boise', roads: 'I-80, I-84, US-395, I-90' },
};
const LEVELS = ['Good', 'Slow down', 'Rough', 'Stop'];
const VERDICT = {
  go: ['0', 'Go'], care: ['2', 'Rough'], partway: ['3', 'Part way'], wait: ['3', 'Wait'], early: ['n', 'Too early'], open: ['0', 'OK so far'],
};
const LINKS = [['Kansas', 'https://www.kandrive.gov'], ['Nebraska', 'https://511.nebraska.gov'], ['Wyoming', 'https://www.wyoroad.info'], ['Montana', 'https://www.511mt.net'], ['Idaho', 'https://511.idaho.gov'], ['Utah', 'https://www.udottraffic.utah.gov'], ['Oregon', 'https://tripcheck.com'], ['Washington', 'https://wsdot.com/travel/real-time/mountainpasses']];

const el = (tag, attrs = {}, ...kids) => { const n = document.createElement(tag); for (const k in attrs) if (attrs[k] != null) n.setAttribute(k, attrs[k]); n.append(...kids.filter(x => x != null)); return n; };
const SVG = 'http://www.w3.org/2000/svg';
const sv = (tag, attrs, text) => { const n = document.createElementNS(SVG, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); if (text) n.textContent = text; return n; };
// Every rating has its own shape as well as a colour.
const SHAPE = { 0: 'M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1z', 1: 'M8 1 15.5 14.5H.5z', 2: 'M8 .5 15.5 8 8 15.5.5 8z', 3: 'M5 .8h6L15.2 5v6L11 15.2H5L.8 11V5z', n: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2z' };
const MARK = { 0: 'M4.8 8.2 7 10.5l4.2-4.6', 1: 'M8 6v4M8 12v.5', 2: 'M8 4.5v4.2M8 11v.5', 3: 'M5.5 5.5l5 5M10.5 5.5l-5 5', n: '' };
function shape(l) { const g = sv('g', {}); g.append(sv('path', { d: SHAPE[l], fill: l === 'n' ? 'var(--bg)' : `var(--l${l})`, stroke: l === 'n' ? 'var(--ln)' : 'none', 'stroke-width': 2 }), sv('path', { d: MARK[l], fill: 'none', stroke: l === 1 || l === 2 || l === '1' || l === '2' ? '#111' : '#fff', 'stroke-width': 1.8, 'stroke-linecap': 'round' })); return g; }
function icon(l) { const s = sv('svg', { viewBox: '0 0 16 16', class: 'ic', 'aria-hidden': 'true' }); s.append(shape(l)); return s; }

// ---- Settings: this phone only, or carried in a link after the # (never sent to a server) ----
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
const okDate = s => /^\d{4}-\d\d-\d\d$/.test(s || '') && !isNaN(Date.parse(s));
const clampN = (v, a, b, d) => Number.isFinite(+v) && +v ? Math.min(b, Math.max(a, Math.round(+v))) : d;
const cfg = Object.assign({ rig: 'yukon', first: '', count: 8, depart: 6, maxDrive: 12, speed: {}, stop: {}, fill: {}, mpg: {}, from: 'sterling' }, load('cfg', {}));
const q = new URLSearchParams(location.hash.slice(1));
if ([...q].length) {
  if (E.RIGS[q.get('rig')]) cfg.rig = q.get('rig');
  if (okDate(q.get('first'))) cfg.first = q.get('first');
  if (q.has('days')) cfg.count = clampN(q.get('days'), 1, 14, 8);
  if (q.has('leave')) cfg.depart = clampN(q.get('leave'), 4, 12, 6);
  if (q.has('hours')) cfg.maxDrive = +q.get('hours') === 9 ? 9 : 12;
  save('cfg', cfg); history.replaceState(null, '', location.pathname + location.search);
}
if (!P[cfg.from]) cfg.from = 'sterling';

// ---- Dates ----
const fmtD = (iso, o = { weekday: 'short', month: 'short', day: 'numeric' }) => new Intl.DateTimeFormat('en-US', { ...o, timeZone: 'UTC' }).format(Date.parse(iso));
const fmtT = (ms, tz) => new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz }).format(Math.round(ms / 9e5) * 9e5);
const fmtDT = (ms, tz) => new Intl.DateTimeFormat('en-US', { weekday: 'short', hour: 'numeric', timeZone: tz }).format(ms);
const hrs = h => { const m = Math.round(h * 4) * 15; return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ' ' + m % 60 + ' min' : ''}`; };

// ---- Forecasts ----
const N = 24 * 18, ids = Object.keys(P);
const S = Storms, STALE = 36e5, needs = () => !wx || Date.now() - wx.at > STALE || (!wx.storm && Date.now() - wx.at > 6e4);
let wx = load('wx', null), busy = false, problem = '';
async function getJSON(url, ms = 20000) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), ms);
  try { const r = await fetch(url, { signal: c.signal }); if (!r.ok) throw Error(r.status); return await r.json(); } finally { clearTimeout(t); }
}
async function pool(list, n, fn) { const q = [...list]; await Promise.all(Array.from({ length: n }, async () => { while (q.length) await fn(q.shift()); })); }
async function refresh() {
  if (busy) return; busy = true; $('refresh').disabled = true; $('refresh').textContent = 'Updating…';
  const t0 = Math.floor(Date.now() / 864e5) * 864e5 - 864e5, nws = {}; let storm = null, om = {}, omOK = false, alerts = null;
  const omURL = 'https://api.open-meteo.com/v1/forecast?' + new URLSearchParams({ latitude: ids.map(i => P[i].lat), longitude: ids.map(i => P[i].lon), hourly: 'temperature_2m,wind_gusts_10m,snowfall,rain,visibility,weather_code', forecast_days: 16, past_days: 1, timeformat: 'unixtime', wind_speed_unit: 'mph', temperature_unit: 'fahrenheit', precipitation_unit: 'inch' });
  const stormURL = 'https://api.open-meteo.com/v1/forecast?' + new URLSearchParams({ latitude: S.POINTS.map(p => p.lat), longitude: S.POINTS.map(p => p.lon), daily: 'snowfall_sum,wind_gusts_10m_max,weather_code', models: Object.keys(S.MODELS), forecast_days: 16, timezone: 'America/Denver', wind_speed_unit: 'mph', precipitation_unit: 'inch' });
  const zones = [...new Set(ids.flatMap(i => P[i].zones))];
  await Promise.all([
    getJSON(omURL, 30000).then(j => { om = E.parseOpenMeteo(j, ids); omOK = true; }).catch(() => {}),
    getJSON(stormURL, 30000).then(j => { storm = { at: Date.now(), ...S.parse(j) }; }).catch(() => {}),
    getJSON('https://api.weather.gov/alerts/active?zone=' + zones.join(',')).then(j => { alerts = j.features.map(f => slim(f.properties)); }).catch(() => {}),
    pool(ids, 6, async i => { for (let k = 0; k < 2 && !nws[i]; k++) try { nws[i] = E.parseNWS(await getJSON('https://api.weather.gov/gridpoints/' + P[i].grid), t0, N); } catch { /* the other source covers it */ } }),
  ]);
  const got = Object.keys(nws).length;
  if (omOK || got > ids.length / 2) {
    const F = {}, r = x => x == null ? null : Math.round(x * 100) / 100;
    for (const i of ids) { const f = E.merge(om[i], nws[i]); if (f) { for (const k of ['temp', 'gust', 'snow', 'rain', 'ice', 'vis']) f[k] = f[k].map(r); F[i] = f; } }
    wx = { at: Date.now(), F, om: omOK, nws: got, alerts, storm: storm || (wx && wx.storm) || null };
    problem = ''; if (!save('wx', wx)) problem = 'This phone would not save the forecast for offline use.';
  } else problem = wx ? 'Could not update. Showing the last saved forecast.' : 'Could not reach the forecast services. Check your signal and tap Refresh.';
  busy = false; $('refresh').disabled = false; $('refresh').textContent = 'Refresh'; draw();
}
const slim = p => ({ event: p.event, head: p.headline, text: [p.description, p.instruction].filter(Boolean).join('\n\n'), from: Date.parse(p.onset || p.effective), to: Date.parse(p.ends || p.expires), at: ids.filter(i => P[i].zones.some(z => ((p.geocode || {}).UGC || []).includes(z))) });

// ---- Compute every option ----
let picked = null, touched = false;
function forecasts() {
  const F = {}; for (const i in (wx ? wx.F : {})) F[i] = { ...wx.F[i], alerts: [] };
  for (const a of (wx && wx.alerts) || []) { const level = E.alertLevel(a.event); if (level) for (const i of a.at) if (F[i]) F[i].alerts.push({ from: a.from, to: a.to, level, text: a.event }); }
  return F;
}
function options() {
  const F = forecasts();
  const now = Date.now(), tz = P[cfg.from].tz; let today = E.localDate(now, tz);
  if (E.localHour(now, tz) > 17) today = E.addDays(today, 1);
  const onRoad = cfg.from !== 'sterling', first = !onRoad && cfg.first > today ? cfg.first : today;
  const routes = Object.keys(ROUTES).filter(r => D.routes[r].includes(cfg.from));
  const settings = { depart: cfg.depart, maxDrive: cfg.maxDrive, stretch: cfg.maxDrive === 9 ? 10 : 13.5 }, list = [];
  for (let k = 0; k < cfg.count; k++) for (const route of routes) {
    const r = E.simulate(D, F, { route, rig: cfg.rig, from: cfg.from, date: E.addDays(first, k), now, speed: cfg.speed[cfg.rig], stopMin: cfg.stop[cfg.rig], settings });
    r.key = r.date + route; r.cost = E.cost(r, first); r.show = r.coverage < 0.95 && r.verdict === 'go' ? 'open' : r.verdict; list.push(r);
  }
  return { list, routes, first, best: list.reduce((a, b) => !a || b.cost < a.cost ? b : a, null) };
}

// ---- Words ----
const place = id => P[id].name;
function lead(r) { return E.dayDiff(E.localDate(Date.now(), P[r.from].tz), r.date); }
function confidence(r) { const d = lead(r) + r.days.length - 1; return d <= 3 ? 'Forecast confidence is good.' : d <= 6 ? 'Forecast confidence is fair. Check again the day before.' : 'This is a long-range outlook and will change.'; }
function story(r) {
  if (r.verdict === 'early') return 'The forecast doesn’t reach this far yet.';
  const d1 = r.days[0], out = [];
  if (d1.waited) { const go = r.days.find(d => !d.waited); out.push(`${place(d1.blocker.id)} has stop conditions that day.`, go ? `First clear start is ${fmtD(go.date)}.` : 'No clear start in the forecast.'); }
  const nights = []; for (const d of r.days.slice(0, -1)) if (!d.waited || nights.length) { const l = nights[nights.length - 1]; if (l && l.to === d.to) l.n++; else nights.push({ to: d.to, n: 1 }); }
  if (nights.length) out.push('Overnight in ' + nights.map(n => place(n.to) + (n.n > 1 ? ` (${n.n} nights)` : '')).join(', then ') + '.');
  if (r.stopped && !d1.waited) out.push(`Stopping short because of ${place(r.stopped.blocker.id)}: ${r.stopped.blocker.reasons[0].text.toLowerCase()}.`);
  if (r.finished) { const e = r.days[r.days.length - 1]; out.push(`Arrive ${fmtD(r.arriveDate)}, about ${fmtT(r.arriveMs, P[e.to].tz)}${r.coverage < .95 ? ' if the rest holds' : ''}.`); }
  else out.push('No way through within the forecast.');
  if (r.coverage < .95 && r.coverage > 0) out.push(`The forecast covers ${Math.round(r.coverage * 100)}% of the drive.`);
  return out.join(' ');
}

// ---- Draw ----
function draw() {
  save('cfg', cfg); controls();
  const o = options(), { list, best } = o;
  if (!touched || !list.some(r => r.key === picked)) picked = best && best.key;
  const sel = list.find(r => r.key === picked);
  const age = wx ? (Date.now() - wx.at) / 6e4 : 0;
  if (wx && best) {
    const v = best.verdict, name = ROUTES[best.route].name;
    $('headline').textContent = v === 'early' ? 'Too early to call' : v === 'wait' ? `Wait until ${fmtD((best.days.find(d => !d.waited) || best.days[best.days.length - 1]).date)}` : `Best bet: ${fmtD(best.date)} by ${name}`;
    const end = E.localDate(Math.max(...Object.values(wx.F).map(f => { let i = f.temp.length - 1; while (i > 0 && f.temp[i] == null) i--; return f.t0 + i * E.HOUR; })), 'America/Denver');
    $('sub').textContent = v === 'early' ? `Forecasts reach ${fmtD(end)}. The first day you're comparing is ${fmtD(o.first)}.` : story(best) + ' ' + confidence(best);
  } else { $('headline').textContent = busy ? 'Loading forecasts…' : 'No forecast yet'; $('sub').textContent = ''; }
  const st = []; if (problem) st.push(problem);
  if (wx) {
    st.push(`Updated ${age < 1.5 ? 'just now' : age < 90 ? Math.round(age) + ' min ago' : age < 2880 ? Math.round(age / 60) + ' hours ago' : Math.round(age / 1440) + ' days ago'}.`);
    if (age > 360) st.push('That is old: refresh before relying on it.');
    if (!wx.om) st.push('The long-range forecast is unavailable right now, so only about a week is covered, and visibility isn’t checked.');
    if (wx.nws < ids.length) st.push(`${ids.length - wx.nws} of ${ids.length} places have no National Weather Service forecast right now.`);
    if (!wx.alerts) st.push('Weather alerts could not be loaded.');
  }
  $('status').textContent = st.join(' ');
  grid(o); map(sel); storms(sel); detail(sel); showNow(sel); helpBox(); alerts(sel);
}
function controls() {
  $('rigs').replaceChildren(...Object.entries(E.RIGS).map(([k, r]) => { const b = el('button', { type: 'button', 'aria-pressed': k === cfg.rig }, r.name); b.onclick = () => { cfg.rig = k; touched = false; draw(); }; return b; }));
  $('from').value = cfg.from; $('first').value = cfg.first; $('count').value = cfg.count; $('depart').value = cfg.depart; $('pace').value = cfg.maxDrive;
  $('speed').value = cfg.speed[cfg.rig] || E.RIGS[cfg.rig].speed;
  $('stoptime').value = rig().stopMin; $('fill').value = fillEvery(); $('mpg').value = rig().mpg;
}
function grid({ list, routes, first, best }) {
  const head = el('tr', {}, el('th', { scope: 'col' }, 'Leave'), ...routes.map(r => el('th', { scope: 'col' }, ROUTES[r].name)));
  const dates = [...new Set(list.map(r => r.date))];
  $('grid').replaceChildren(el('thead', {}, head), el('tbody', {}, ...dates.map(d => el('tr', {}, el('th', { scope: 'row' }, fmtD(d, { weekday: 'short' }), el('br'), fmtD(d, { month: 'short', day: 'numeric' })),
    ...routes.map(route => {
      const r = list.find(x => x.date === d && x.route === route), [l, label] = VERDICT[r.show];
      const lv = r.show === 'go' || r.show === 'open' ? r.worst : l;
      const sub = r.verdict === 'early' ? '' : r.finished ? `Arrive ${fmtD(r.arriveDate, { weekday: 'short' })} ${+r.arriveDate.slice(8)}` : 'No way through';
      const b = el('button', { type: 'button', 'aria-pressed': r.key === picked, title: story(r) }, icon(lv), label, el('small', {}, sub + (r.key === best.key && r.verdict !== 'early' ? ' · best' : '')));
      b.onclick = () => { picked = r.key; touched = true; draw(); if (innerWidth < 900) $('detail').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); };
      return el('td', {}, b);
    })))));
  $('gridnote').textContent = 'Tap one to see the full plan below.';
}
$('key').replaceChildren(...LEVELS.map((t, i) => el('li', {}, icon(i), t)), el('li', {}, icon('n'), 'No forecast'));

const LABELS = { sterling: [0, 20, 'middle'], kearney: [16, -11, 'middle'], cheyenne: [6, 22, 'start'], casper: [-10, 5, 'end'], buffalo: [10, 5, 'start'], billings: [4, -11, 'start'], bozeman: [2, 20, 'middle'], butte: [-8, 16, 'end'], missoula: [8, -8, 'start'], postfalls: [-4, -12, 'start'], ogden: [11, 5, 'start'], rawlins: [0, 21, 'middle'], idahofalls: [10, 5, 'start'], boise: [0, 21, 'middle'], pendleton: [8, 21, 'end'], tremonton: [-9, 14, 'end'] };
function map(sel) {
  const W = 480, x0 = -121.4, x1 = -96.6, y1 = 48.7, y0 = 37.2, k = Math.cos(43 * Math.PI / 180), s = (W - 16) / ((x1 - x0) * k), H = (y1 - y0) * s;
  const X = lon => 8 + (lon - x0) * k * s, Y = lat => (y1 - lat) * s, m = $('map');
  m.setAttribute('viewBox', `0 0 ${W} ${Math.round(H)}`); m.replaceChildren();
  const path = key => 'M' + D.legs[key].line.map(c => X(c[0]).toFixed(1) + ' ' + Y(c[1]).toFixed(1)).join('L');
  for (const key in D.legs) m.append(sv('path', { d: path(key), fill: 'none', stroke: 'var(--ln)', 'stroke-width': 3, 'stroke-linejoin': 'round' }));
  if (!sel) return;
  $('maptitle').textContent = `${ROUTES[sel.route].name}, leaving ${fmtD(sel.date)}`;
  const rt = D.routes[sel.route], at = rt.indexOf(cfg.from), lv = {}, stops = new Set();
  for (const d of sel.days) { for (const t of d.steps) lv[t.id] = t.level == null ? 'n' : t.level; if (d.blocker && d.waited) lv[d.blocker.id] = 3; }
  if (sel.stopped) lv[sel.stopped.blocker.id] = 3;
  for (const d of sel.days.slice(0, -1)) stops.add(d.to);
  for (let i = at; i < rt.length - 1; i++) m.append(sv('path', { d: path(rt[i] + '-' + rt[i + 1]), fill: 'none', stroke: 'var(--link)', 'stroke-width': 5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
  for (const i of rt.slice(at)) { const l = lv[i] ?? 'n', z = l >= 2 ? 1.15 : .8, g = shape(l); g.setAttribute('transform', `translate(${X(P[i].lon) - 8 * z} ${Y(P[i].lat) - 8 * z}) scale(${z})`); g.append(sv('title', {}, `${place(i)}: ${l === 'n' ? 'no forecast' : LEVELS[l]}`)); m.append(g); }
  for (const i in LABELS) { const [dx, dy, a] = LABELS[i], on = rt.includes(i); if (!on && ['kearney', 'rawlins'].includes(i)) continue; m.append(sv('text', { x: X(P[i].lon) + dx, y: Y(P[i].lat) + dy, 'text-anchor': a, opacity: on ? 1 : .65 }, place(i) + (stops.has(i) ? ' (night)' : ''))); }
}
// ---- Storm tracker ----
const STORM = ['Quiet', 'Some weather', 'Storm', 'Major storm'];
let cellKey = null;
// Solid = both models agree. Hollow = only one shows it.
function stormIcon(c) {
  if (c.level == null) return icon('n');
  if (!c.level) { const s = sv('svg', { viewBox: '0 0 16 16', class: 'ic', 'aria-hidden': 'true' }); s.append(sv('circle', { cx: 8, cy: 8, r: 2, fill: 'var(--ln)' })); return s; }
  if (c.level === 1 || c.agree) return icon(c.level);
  const s = sv('svg', { viewBox: '-1 -1 18 18', class: 'ic', 'aria-hidden': 'true' });
  s.append(sv('path', { d: SHAPE[c.level], fill: 'none', stroke: `var(--l${c.level})`, 'stroke-width': 2 }), sv('path', { d: MARK[c.level], fill: 'none', stroke: 'var(--ink)', 'stroke-width': 1.8, 'stroke-linecap': 'round' })); return s;
}
const inches = n => n < 0.5 ? 'little or no snow' : n < 1.5 ? 'about 1 in' : `about ${Math.round(n)} in`;
const span = (a, b) => a === b ? fmtD(a) : `${fmtD(a)} to ${fmtD(b)}`;
function snowText([us, eu]) {
  const lo = Math.round(Math.min(us, eu)), hi = Math.round(Math.max(us, eu));
  if (!hi) return 'Mostly wind, little snow';
  return lo < 1 ? `Up to ${hi} in of snow on the ${us > eu ? 'US' : 'European'} model, little on the other` : lo === hi ? `About ${hi} in of snow` : `${lo} to ${hi} in of snow`;
}
function stormSteps(sel) { return !sel ? [] : sel.days.flatMap(d => d.steps.map(t => ({ region: S.regionOf(P[t.id]), day: E.localDate(t.ms, 'America/Denver') }))); }
function storms(sel) {
  const data = wx && wx.storm, list = $('stormlist'), tb = $('stormgrid'), today = E.localDate(Date.now(), 'America/Denver');
  $('stormscroll').hidden = $('stormcell').hidden = $('stormkey').hidden = !data;
  if (!data) { tb.replaceChildren(); return list.replaceChildren(el('p', { class: 'note' }, busy || !wx ? 'Loading…' : 'The storm outlook could not be loaded. Tap Refresh to try again.')); }
  const steps = stormSteps(sel), mine = new Set(steps.map(s => s.region)), found = S.storms(data).filter(s => s.to >= today);
  const old = Date.now() - data.at > 6 * STALE ? [el('p', { class: 'small' }, `This storm outlook is ${Math.round((Date.now() - data.at) / 36e5)} hours old.`)] : [];
  list.replaceChildren(...old, ...(found.length ? found.map(s => {
    const m = S.meets(s, steps, E.addDays), ahead = E.dayDiff(today, s.from);
    const sure = s.chance === 'likely' ? 'Both models show it' : s.chance === 'possible' ? 'Only one model rates this a storm; the other is weaker or has it elsewhere' : 'Only one model reaches this far';
    const far = ahead > 7 ? ', and it is over a week away, so details will change' : '';
    const hit = !m ? 'It misses the plan you have selected.' : m.when === 'near' ? `Close call: it's in ${S.REGIONS[m.region].name} within two days of your selected plan, and storm timing often shifts.` : m.when === 'during' ? `Your selected plan meets it ${fmtD(m.day)} in ${S.REGIONS[m.region].name}.` : `Your selected plan crosses ${S.REGIONS[m.region].name} the day after it, ${fmtD(m.day)}. Expect leftover snow or ice.`;
    const agreed = s.cells.some(c => c.agree);
    return el('div', { class: 'storm' }, el('h3', {}, stormIcon({ level: s.major ? 3 : 2, agree: agreed }), ` ${s.major ? 'Major storm' : 'Storm'} ${s.chance === 'likely' ? 'likely' : 'possible'}, ${span(s.from, s.to)}`),
      el('p', {}, `${s.regions.map(r => S.REGIONS[r].name).join('; ')}.`), el('p', {}, `Worst-hit region: ${snowText(s.totals).replace(/^[A-Z](?=[a-z])/, x => x.toLowerCase())}. Gusts to ${s.gust} mph.${s.ice ? ' Freezing rain risk.' : ''}`), el('p', {}, el('b', {}, hit)), el('p', { class: 'small' }, `${sure}${far}.`));
  }) : [el('p', { class: 'note' }, 'No widespread storms in the outlook right now.')]));
  const C = S.cells(data), idx = data.days.map((d, i) => i).filter(i => data.days[i] >= today && Object.values(C).some(r => r[i].level != null)), tripDays = new Set(steps.map(s => s.day));
  const at = $('stormscroll').scrollLeft;
  tb.replaceChildren(el('thead', {}, el('tr', {}, el('td'), ...idx.map(i => el('th', { scope: 'col', class: tripDays.has(data.days[i]) ? 'trip' : null }, fmtD(data.days[i], { weekday: 'short' }), el('br'), fmtD(data.days[i], { day: 'numeric' }))))),
    el('tbody', {}, ...Object.keys(C).map(r => el('tr', {}, el('th', { scope: 'row', class: mine.has(r) ? null : 'off' }, S.REGIONS[r].name), ...idx.map(i => {
      const c = C[r][i], k = r + c.day, path = steps.some(s => s.region === r && s.day === c.day), label = c.level == null ? 'No forecast' : STORM[c.level] + (c.level >= 2 && !c.agree ? ' (one model only)' : '');
      const b = el('button', { type: 'button', class: path ? 'path' : null, 'aria-pressed': k === cellKey, 'aria-label': `${S.REGIONS[r].name}, ${fmtD(c.day)}: ${label}`, title: label }, stormIcon(c));
      b.onclick = () => { cellKey = k; tb.querySelectorAll('[aria-pressed=true]').forEach(x => x.setAttribute('aria-pressed', 'false')); b.setAttribute('aria-pressed', 'true'); cellText(c, label, path); };
      if (k === cellKey) cellText(c, label, path);
      return el('td', {}, b);
    })))));
  $('stormscroll').scrollLeft = at;
}
function cellText(c, label, path) {
  const one = (m, i) => c.by[i] ? `${m}: ${inches(c.by[i].snow)}, gusts ${c.by[i].gust} mph${c.by[i].ice >= .1 ? ', freezing rain' : ''}.` : `${m}: no forecast this far out.`;
  $('stormcell').replaceChildren(el('b', {}, `${S.REGIONS[c.region].name}, ${fmtD(c.day)}: ${label}.`), ` ${Object.values(S.MODELS).map(one).join(' ')}${path ? ' You would be here that day.' : ''}`);
}
$('stormkey').replaceChildren(...[[{ level: 1 }, 'Some weather'], [{ level: 2, agree: true }, 'Storm'], [{ level: 3, agree: true }, 'Major storm'], [{ level: 3, agree: false }, 'Hollow: one model only']].map(([c, t]) => el('li', {}, stormIcon(c), t)), el('li', {}, el('span', { class: 'pathkey' }), 'Your selected plan'));

function detail(r) {
  const box = $('detail'); if (!r || !wx) return box.replaceChildren();
  const out = [el('h2', {}, `${fmtD(r.date, { weekday: 'long', month: 'long', day: 'numeric' })} by ${ROUTES[r.route].name}`), el('p', {}, story(r))];
  if (r.verdict !== 'early') out.push(el('p', { class: 'small' }, `${Math.round(r.miles).toLocaleString()} miles, ${hrs(r.drive)} of driving plus stops, about ${hrs(r.dark)} of it in the dark. ${ROUTES[r.route].roads}.`));
  if (cfg.from === 'sterling' || ['kearney', 'northplatte', 'sidney', 'cheyenne'].includes(cfg.from)) out.push(el('p', { class: 'note' }, r.route === 'north' ? 'Cheyenne is the decision point: I-25 north for this route, or stay on I-80 for the Utah routes.' : 'Two decision points: Cheyenne (I-80 west, or I-25 north instead) and Tremonton, Utah (I-15 to Butte, or I-84 to Boise).'));
  out.push(el('p', { class: 'small' }, fuelNote()));
  const days = el('div', { class: 'days' }), at = Planner.marks(D, r.route), all = Planner.along(D, PLACES, r.route); let n = 0, since = 0, asked = false;
  for (const d of r.days) {
    const sec = el('div'); days.append(sec);
    if (d.waited) { sec.append(el('h3', {}, `${fmtD(d.date)}: wait in ${place(d.from)}`), el('p', {}, d.blocker ? `${place(d.blocker.id)}: ${d.blocker.reasons.map(x => x.text).join(', ')}.` : 'No town within reach.')); continue; }
    sec.append(el('h3', {}, `Day ${++n}, ${fmtD(d.date)}: to ${place(d.to)}`), el('p', { class: 'small' }, `${Math.round(d.mi)} miles, ${hrs(d.drive)} driving, ${hrs((d.arrive - d.depart) / E.HOUR)} door to door`));
    const li = t => el('li', {}, el('time', {}, fmtT(t.ms, P[t.id].tz)), icon(t.level == null ? 'n' : t.level), el('div', {}, el('b', {}, place(t.id)), ` ${P[t.id].st}`, t.level > 1 ? `\u00a0– ${LEVELS[t.level]}` : '', el('small', {}, t.level == null ? 'No forecast yet' : (t.reasons.map(x => x.text).join('; ') || 'No concerns') + `. ${Math.round(t.temp)}°F, gusts ${Math.round(t.gust)} mph${t.dark > 0.05 && t !== d.steps[0] ? ', dark' : ''}`)));
    const ul = el('ol', { class: 'steps' }, ...d.steps.map(li)); sec.append(d.steps.some(t => t.level != null) ? ul : el('details', {}, el('summary', { class: 'small' }, 'Drive times by town (no forecast yet)'), ul));
    if (d.why === 'blocked') { ul.append(li(d.blocker)); sec.append(el('p', { class: 'note' }, `Stop in ${place(d.to)}. ${place(d.blocker.id)} is the problem ahead.`)); }
    const plan = Planner.planDay(d, all, at, { rig: cfg.rig, fillEvery: fillEvery(), sinceFill: since }); since = plan.sinceFill;
    sec.append(stopsBlock(plan, P[d.to].tz, d.from)); if (d.to !== 'postfalls') { sec.append(sleepBlock(d, r.route, at, !asked)); asked = true; }
  }
  out.push(days, el('p', { class: 'small' }, 'Times are local to each place.')); box.replaceChildren(...out);
}
function alerts(sel) {
  const box = $('alerts'); if (!wx || !wx.alerts || !sel) return box.replaceChildren();
  const rt = D.routes[sel.route].slice(D.routes[sel.route].indexOf(cfg.from)), now = Date.now();
  const list = wx.alerts.filter(a => a.to > now && a.at.some(i => rt.includes(i))).sort((a, b) => E.alertLevel(b.event) - E.alertLevel(a.event) || a.from - b.from);
  box.replaceChildren(el('h2', {}, `Weather alerts on this route now (${list.length})`), ...(list.length ? list.map(a => {
    const w = a.at.filter(i => rt.includes(i)), tz = P[w[0]].tz, s = el('summary', {}, el('span', {}, icon(E.alertLevel(a.event)), `${a.event}: ${w.map(place).join(', ')}`, el('span', { class: 'small', style: 'display:block' }, `${fmtDT(a.from, tz)} to ${fmtDT(a.to, tz)}`)));
    return el('details', {}, s, el('p', {}, a.text));
  }) : [el('p', {}, 'None in force right now.')]));
}

// ---- Stops, hotels, help ----
const rig = () => ({ ...E.RIGS[cfg.rig], ...(cfg.speed[cfg.rig] ? { speed: cfg.speed[cfg.rig] } : {}), ...(cfg.stop[cfg.rig] ? { stopMin: cfg.stop[cfg.rig] } : {}), ...(cfg.mpg[cfg.rig] ? { mpg: cfg.mpg[cfg.rig] } : {}) });
const family = () => cfg.rig === 'yukon', range = () => rig().mpg * rig().tank;
const fillEvery = () => Math.min(cfg.fill[cfg.rig] || 200, Math.floor(range() * .07) * 10);   // never plan past about 70% of a tank
const fuelNote = () => `Fuel: fill up about every ${fillEvery()} miles. A ${rig().tank} gallon tank at ${rig().mpg} mpg runs dry near ${Math.round(range() / 10) * 10}, sooner into a headwind. “Regular” can be 85 octane in Wyoming, Montana, Idaho and Utah: ${family() ? 'the Yukon needs 91.' : 'the F-150 needs at least 87.'}`;
const link = (url, text) => el('a', { href: url, target: '_blank', rel: 'noopener' }, text);
const mapTo = (text, lat, lon) => link(`https://www.google.com/maps/search/?api=1&query=${lat},${lon}`, text);
const callBtn = (phone, name) => phone ? el('a', { href: 'tel:+1' + phone, 'aria-label': `Call ${name}` }, 'Call') : null;
const offText = m => m < .3 ? 'by the highway' : `${m.toFixed(1)} mi off`;
const join = parts => parts.flatMap((p, i) => i ? [' ', p] : [p]);
function stopItem(o, tz) {
  const s = o.stop, f = s.fuel, li = el('li', {}, el('b', {}, o.ms ? fmtT(o.ms, tz) + ' ' : '', `${s.n}, ${s.st}`));
  if (o.min) li.append(el('span', { class: 'tag' }, `${o.min} min`)); if (o.fill) li.append(el('span', { class: 'tag fuel' }, 'Fill up'));
  if (o.ahead != null) li.append(el('span', { class: 'tag' }, `${Math.round(o.ahead)} mi ahead`));
  const line = (label, l) => l && l.length ? li.append(el('small', {}, label + ': ', ...l.flatMap((x, i) => [i ? ', ' : '', mapTo(x[0], x[1], x[2]), ` (${offText(x[3])})`]))) : 0;
  line('Fuel', f);
  if (s.food) li.append(el('small', {}, 'Food: ' + s.food.join(', ')));
  if (family()) { line('Playground', s.play); line('Dogs', s.dogs); line('Indoors', s.indoor); }
  if (family() && o.long && (s.play || s.dogs)) {
    const why = [o.temp != null && o.temp < 15 ? `about ${Math.round(o.temp)}°F` : '', o.dark ? 'dark' : '', o.level >= 2 ? 'rough weather' : ''].filter(Boolean);
    if (why.length) li.append(el('small', {}, `Likely ${why.join(' and ')} by then. ${s.indoor ? 'Use the indoor option and keep the dog walk short.' : 'Keep it short, or skip to a stop with somewhere indoors.'}`));
  }
  return li;
}
function stopsBlock(plan, tz, from) {
  const box = el('div', {}, el('h4', {}, 'Suggested stops'), !plan.fillStart ? '' : el('p', {}, el('span', { class: 'tag fuel', style: 'margin:0 6px 0 0' }, 'Fill up'), `in ${place(from)} before you leave.`));
  box.append(plan.stops.length ? el('ol', { class: 'stops' }, ...plan.stops.map(o => stopItem(o, P[near(o.stop)].tz || tz))) : el('p', {}, 'Short day: no planned stop needed.'));
  if (plan.others.length) box.append(el('details', {}, el('summary', { class: 'small' }, `Other places to stop (${plan.others.length})`), el('ol', { class: 'stops' }, ...plan.others.map(s => stopItem({ stop: s })))));
  return box;
}
const near = s => ids.reduce((a, b) => Planner.miles(s.lat, s.lon, P[b].lat, P[b].lon) < Planner.miles(s.lat, s.lon, P[a].lat, P[a].lon) ? b : a);
// ---- Hotels: the planned town, plus the towns just before and after it ----
const POOL = { in: 'indoor pool', out: 'outdoor pool', pool: 'pool (ask if indoor and open)' };
function hotelList(id) {
  const h = PLACES.hotels[id]; if (!h) return el('p', {}, 'No hotels listed here.');
  const list = family() ? h.fam : h.solo;
  const items = list.map(x => {
    const extra = family() ? [x.bf ? 'free breakfast' : '', POOL[x.pool] || ''].filter(Boolean).join(', ') : '';
    const dogs = !family() ? null : x.ok ? `Dogs: ${x.dog}${x.fee ? `. Fee ${x.fee}` : ''}.` : `Dogs: call first. ${x.dog ? x.dog + '.' : 'No pet rule found.'}${x.fee ? ` Fee ${x.fee}.` : ''}`;
    const where = `${x.n}, ${x.a || ''}, ${x.c}, ${P[id].st}`;
    return el('li', {}, el('div', { class: 'call' }, el('div', {}, el('b', {}, link('https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(where), x.n)),
      dogs ? el('small', {}, dogs) : null, extra ? el('small', {}, extra[0].toUpperCase() + extra.slice(1) + '.') : null, el('small', {}, `${x.c}, ${offText(x.off)}`)), callBtn(x.ph, x.n)));
  });
  return el('div', {}, el('ul', { class: 'stops' }, ...items), family() && h.skip ? el('p', { class: 'small' }, `Skip: ${h.skip}.`) : null);
}
function rentals(id, date) {
  const st = { KS: 'Kansas', NE: 'Nebraska', WY: 'Wyoming', MT: 'Montana', UT: 'Utah', ID: 'Idaho', OR: 'Oregon', WA: 'Washington' }[P[id].st], town = place(id) === 'Tri-Cities' ? 'Kennewick' : place(id).split(' / ')[0], next = E.addDays(date, 1);
  return el('p', { class: 'pair' }, link(`https://www.airbnb.com/s/${encodeURIComponent(town + '--' + st)}/homes?` + new URLSearchParams({ checkin: date, checkout: next, adults: 2, children: 3, pets: 2 }), 'Airbnb with dogs'),
    link('https://www.vrbo.com/search?' + new URLSearchParams({ destination: `${town}, ${st}`, startDate: date, endDate: next, adults: 5 }), 'Vrbo (turn on “pets allowed”)'), el('span', { class: 'small' }, 'Rentals are harder to cancel if the weather turns.'));
}
function townRow(id, ms, tag, date, open) {
  const a = E.assess(forecasts()[id], ms);
  return el('details', { class: 'town', open: open ? '' : null }, el('summary', {}, el('span', {}, icon(a.level == null ? 'n' : a.level), `${place(id)}, ${P[id].st}`, el('span', { class: 'small' }, ` ${fmtT(ms, P[id].tz)}${tag ? ', ' + tag : ''}`))), hotelList(id), family() ? rentals(id, date) : null);
}
function later(route, at, mile, ms, latest, max) {
  const r = rig(), out = [];
  for (const id of D.routes[route]) if (at[id] > mile + 10 && PLACES.hotels[id] && out.length < max) { const t = ms + (at[id] - mile) / (r.speed * .94) * (1 + r.stopMin / 60) * E.HOUR; if (t <= latest) out.push({ id, ms: t }); }
  return out;
}
function askText() {
  return el('p', { class: 'note' }, el('b', {}, 'When you call: '), family() ? 'Two queens tonight for two dogs, one over 40 lb? Total with pet fees (aim under $200)? Pool open? Well-lit parking for about 40 ft of truck and trailer, without backing out?' : 'One room tonight? Well-lit parking for about 45 ft of truck and trailer, without backing out?');
}
function sleepBlock(d, route, at, ask) {
  const sooner = d.steps.slice(1, -1).filter(t => PLACES.hotels[t.id]).slice(-2), beyond = later(route, at, at[d.to], d.arrive, E.toUTC(d.date, 23, P[d.to].tz), 2);
  return el('div', {}, el('h4', {}, 'Where to sleep'), el('p', { class: 'small' }, 'Call in the afternoon, once you know how the day is going. Times are arrivals.'), ask ? askText() : null,
    ...sooner.map(t => townRow(t.id, t.ms, 'stop sooner', d.date)), townRow(d.to, d.arrive, 'planned', d.date, true), ...beyond.map(t => townRow(t.id, t.ms, 'push on', d.date)));
}
// ---- What now? Position is used on this phone only and is not saved. ----
let here = null, nowOpen = false;
function whatNow() {
  nowOpen = true; $('nowout').replaceChildren(el('p', {}, 'Finding you…'));
  const done = pos => { here = pos; if (pos) $('helpbox').hidden = false; draw(); };
  if (!navigator.geolocation) return done(null);
  navigator.geolocation.getCurrentPosition(p => done({ lat: p.coords.latitude, lon: p.coords.longitude, at: Date.now() }), () => done(null), { maximumAge: 6e4, timeout: 15000 });
}
function showNow(sel) {
  const box = $('nowout'); if (!nowOpen || !sel) return;
  let route = sel.route, mile, msg;
  if (here) {
    const spots = Object.keys(D.routes).map(r => ({ r, ...Planner.locate(D, r, here.lat, here.lon) })), min = Math.min(...spots.map(x => x.off));
    const hit = spots.find(x => x.r === route && x.off < min + 3) || spots.find(x => x.off === min); route = hit.r; mile = hit.mile;
    if (min > 30) return box.replaceChildren(el('p', { class: 'note' }, `You're about ${Math.round(min)} miles from these routes, so there is nothing useful to show yet.`));
  } else { mile = Planner.marks(D, route)[cfg.from]; msg = `Couldn't get your location, so this is from ${place(cfg.from)}. Allow location for this site, or change “Starting from”.`; }
  const at = Planner.marks(D, route), rt = D.routes[route], ahead = Planner.along(D, PLACES, route).filter(s => s.fuel && s.mile > mile + 2).map(s => ({ stop: s, ahead: s.mile - mile }));
  const town = rt.reduce((a, b) => Math.abs(at[b] - mile) < Math.abs(at[a] - mile) ? b : a), now = Date.now(), date = E.localDate(now, P[town].tz);
  const good = ahead.filter(o => o.ahead < 130).sort((a, b) => Planner.score(b.stop, family()) - b.ahead * .025 - Planner.score(a.stop, family()) + a.ahead * .025)[0], fuel = ahead.find(o => o.stop.big) || ahead[0];
  const beds = later(route, at, mile, now, now + 7 * E.HOUR, 4);
  const start = rt.filter(i => P[i].town && at[i] <= mile + 5).pop() || rt[0];
  const out = [el('p', { class: msg ? 'note' : 'small' }, msg || `Near ${place(town)}, on ${ROUTES[route].name}.`)];
  if (good) out.push(el('h4', {}, 'Best stop ahead'), el('ol', { class: 'stops' }, stopItem(good)));
  if (fuel && fuel !== good) out.push(el('h4', {}, fuel.stop.big ? 'Next big fuel stop' : 'Next fuel'), el('ol', { class: 'stops' }, stopItem(fuel)));
  out.push(el('h4', {}, 'Hotel towns ahead'), ...(beds.length ? [askText(), ...beds.map(b => townRow(b.id, b.ms, `${Math.round(at[b.id] - mile)} mi`, date))] : [el('p', {}, 'None within about 7 hours.')]));
  const row = el('p', { class: 'pair' });
  if (here && start !== cfg.from && start !== 'postfalls') { const b = el('button', { type: 'button' }, `Plan the rest from ${place(start)}`); b.onclick = () => { cfg.from = start; touched = false; draw(); }; row.append(b); }
  const c = el('button', { type: 'button' }, 'Close'); c.onclick = () => { nowOpen = false; box.replaceChildren(); }; row.append(c); out.push(row);
  box.replaceChildren(...out);
}
const FAR = 150;
function helpBox() {
  const p = here || P[cfg.from], h = Planner.help(PLACES, p.lat, p.lon);
  const row = (label, x) => x && x.mi > FAR ? el('li', {}, el('b', {}, label), el('small', {}, `None listed within ${FAR} miles. ${label === 'Emergency vet' ? 'Call the closest vet and ask for their after-hours number.' : 'Search in your map app.'}`)) : x ? el('li', {}, el('div', { class: 'call' }, el('div', {}, el('b', {}, label), el('small', {}, mapTo(x.name, x.lat, x.lon), `, about ${Math.round(x.mi)} mi in a straight line`)), callBtn(x.phone, x.name))) : null;
  $('help').replaceChildren(el('p', {}, el('b', {}, 'Life-threatening: call 911.'), ` Nearest to ${here ? 'your last known spot. Tap “What now?” to update it.' : place(cfg.from) + '. Tap “What now?” to use your location.'}`),
    el('ul', { class: 'stops' }, ...[row('Hospital', h.er), family() ? row('Emergency vet', h.v24) : null, family() ? row('Closest vet (check hours)', h.vet) : null, row('Tire or trailer repair (check hours)', h.tire)].filter(Boolean)));
}

// ---- Fixed content and events ----
$('links').replaceChildren(...LINKS.map(([n, u]) => el('li', {}, el('a', { href: u, target: '_blank', rel: 'noopener' }, n))));
const L = E.LIMITS, lim = (n, a, u) => el('tr', {}, el('th', { scope: 'row' }, n), ...[0, 1, 2].map(i => el('td', {}, a[i] == null ? '–' : a[i] + u)));
$('limits').replaceChildren(el('thead', {}, el('tr', {}, el('th'), ...LEVELS.slice(1).map(t => el('th', { scope: 'col' }, t)))), el('tbody', {}, lim('Gusts, dry road', L.gust, ' mph'), lim('Gusts, slick road', L.gustSlick, ' mph'), lim('Snow in 6 hours', L.snow6, ' in'), lim('Visibility under', L.vis, ' mi'), lim('Colder than', L.cold, '°F'), el('tr', {}, el('th', { scope: 'row' }, 'Freezing rain'), el('td', {}, '–'), el('td', {}, 'Light drizzle'), el('td', {}, 'Any'))));
const towns = []; for (const r of Object.values(D.routes)) for (const i of r) if (P[i].town && i !== 'postfalls' && !towns.includes(i)) towns.push(i);
$('from').replaceChildren(...towns.map(i => el('option', { value: i }, `${place(i)}, ${P[i].st}`)));
$('depart').replaceChildren(...[4, 5, 6, 7, 8, 9].map(h => el('option', { value: h }, `${h}:00 am`)));
const on = (id, fn) => $(id).addEventListener('change', e => { fn(e.target.value); touched = false; draw(); });
on('from', v => cfg.from = v); on('first', v => cfg.first = okDate(v) ? v : ''); on('count', v => cfg.count = clampN(v, 1, 14, 8));
on('depart', v => cfg.depart = +v); on('pace', v => cfg.maxDrive = +v); on('speed', v => cfg.speed[cfg.rig] = clampN(v, 50, 80, E.RIGS[cfg.rig].speed));
$('stoptime').replaceChildren(...[[7, 'Very few stops'], [9, 'Quick stops'], [15, 'Family stops'], [18, 'Relaxed']].map(([v, t]) => el('option', { value: v }, `${t} (about ${hrs(v * 11 / 60)} in 11 h of driving)`)));
on('stoptime', v => cfg.stop[cfg.rig] = +v); on('fill', v => cfg.fill[cfg.rig] = clampN(v, 80, 280, 200)); on('mpg', v => cfg.mpg[cfg.rig] = +v >= 5 && +v <= 20 ? +v : undefined);
$('now').onclick = whatNow;
$('refresh').onclick = refresh;
$('copy').onclick = async () => {
  const url = location.origin + location.pathname + '#' + new URLSearchParams({ rig: cfg.rig, days: cfg.count, leave: cfg.depart, hours: cfg.maxDrive, ...(cfg.first ? { first: cfg.first } : {}) });
  try { await navigator.clipboard.writeText(url); $('copied').textContent = 'Copied.'; } catch { $('copied').textContent = url; }
};
draw(); if (needs()) refresh();
document.addEventListener('visibilitychange', () => { if (!document.hidden && needs()) refresh(); });
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
}
