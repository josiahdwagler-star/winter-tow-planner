// Run: node tools/test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
global.window = globalThis;
for (const f of ['routes.js', 'engine.js', 'storms.js', 'places.js', 'stops.js']) (0, eval)(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'));
const E = Engine, D = ROUTE_DATA, t0 = Date.parse('2027-01-01T00:00Z'), N = 24 * 16;
const clear = () => { const f = { t0 }; for (const [k, v] of Object.entries({ temp: 28, gust: 15, snow: 0, rain: 0, ice: 0, vis: 10 })) f[k] = Array(N).fill(v); return f; };
const all = () => Object.fromEntries(Object.keys(D.points).map(k => [k, clear()]));
const run = (F, o = {}) => E.simulate(D, F, { route: 'north', rig: 'yukon', date: '2027-01-04', ...o });
const show = r => console.log(r.route, r.rig, r.verdict, r.days.map(d => `${d.date.slice(5)} ${d.from}>${d.to} ${d.drive.toFixed(1)}h ${E.localHour(d.arrive, D.points[d.to].tz).toFixed(1)} ${d.why}`).join(' | '));
const test = (n, f) => { f(); console.log('ok  ' + n); };

test('clear weather: every route and rig finishes', () => { for (const route in D.routes) for (const rig in E.RIGS) { const r = run(all(), { route, rig }); show(r); assert(r.finished && r.verdict === 'go' && r.coverage === 1); } });
test('every overnight is a town', () => { for (const route in D.routes) for (const d of run(all(), { route }).days) assert(D.points[d.to].town); });
test('storm at Livingston on day 2 stops the trip at a town before it', () => {
  const F = all(), a = (Date.parse('2027-01-05T00:00Z') - t0) / 36e5; for (let i = a; i < a + 36; i++) F.livingston.gust[i] = 70;
  const r = run(F); show(r); assert.equal(r.verdict, 'partway'); assert(r.finished); assert.equal(r.stopped.blocker.id, 'livingston'); assert.equal(r.stopped.to, 'billings');
});
test('blocked at home: wait', () => { const F = all(); for (let i = 0; i < 24 * 5; i++) F.sterling.ice[i] = 3; const r = run(F); show(r); assert.equal(r.verdict, 'wait'); assert(r.finished); });
test('no forecast: too early, never "go"', () => { assert.equal(run({}).verdict, 'early'); assert.equal(run(all(), { date: '2027-01-17' }).verdict, 'early'); });
test('leaving early and waiting on the road beats the same arrival from home', () => {
  const F = all(); for (let i = 0; i < 24 * 6 + 12; i++) F.livingston.gust[i] = 70;
  const a = run(F, { date: '2027-01-04' }), b = run(F, { date: '2027-01-06' }); show(a); show(b); assert.equal(a.arriveDate, b.arriveDate); assert(E.cost(a, '2027-01-04') < E.cost(b, '2027-01-04'));
});
test('starting mid-route works', () => { const r = run(all(), { from: 'billings' }); assert.equal(r.days[0].from, 'billings'); assert(r.finished && r.days.length === 1); });
test('three-day pace', () => { const r = run(all(), { settings: { maxDrive: 9, stretch: 9.5 } }); show(r); assert.equal(r.days.length, 3); });
test('limits', () => {
  const lv = (o) => { const f = clear(); for (const k in o) f[k].fill(o[k]); return E.assess(f, t0 + 48 * 36e5).level; };
  assert.deepEqual([lv({}), lv({ gust: 36 }), lv({ gust: 46 }), lv({ gust: 56 }), lv({ vis: .2, gust: 32, snow: .02 }), lv({ vis: .1 }), lv({ vis: .2, snow: .02 }), lv({ snow: .1 }), lv({ snow: 1 }), lv({ temp: -10 })], [0, 1, 2, 3, 3, 1, 2, 1, 3, 1]);
});
test('sunset at Casper on Jan 12 is about 4:50 pm', () => { let t = E.toUTC('2027-01-12', 12, 'America/Denver'); while (E.sunAlt(t, 42.86, -106.31) > -.833) t += 6e4; const h = E.localHour(t, 'America/Denver'); console.log('    sunset', h.toFixed(2)); assert(Math.abs(h - 16.87) < .15); });
test('Open-Meteo reply parsing', () => { const j = [{ hourly_units: { visibility: 'ft' }, hourly: { time: [t0 / 1000], temperature_2m: [10], wind_gusts_10m: [20], snowfall: [.1], rain: [0], visibility: [5280], weather_code: [67] } }]; const f = E.parseOpenMeteo(j, ['x']).x; assert.deepEqual([f.vis[0], f.ice[0], f.t0], [1, 3, t0]); });
test('weather.gov parsing and merge', () => {
  const j = { properties: { temperature: { values: [{ validTime: '2027-01-01T00:00:00+00:00/PT2H', value: 0 }] }, windGust: { values: [{ validTime: '2027-01-01T00:00:00+00:00/P1DT1H', value: 100 }] }, snowfallAmount: { values: [{ validTime: '2027-01-01T00:00:00+00:00/PT6H', value: 152.4 }] } } };
  const f = E.parseNWS(j, t0, 30), m = E.merge(clear(), f); assert.equal(f.temp[1], 32); assert.equal(f.temp[2], null); assert.equal(Math.round(f.gust[24]), 62); assert.equal(Math.round(f.snow[5] * 10), 10); assert.equal(m.temp[2], 28);
});
test('official warnings count only while in force', () => {
  const F = all(), a = Date.parse('2027-01-05T00:00Z'); F.livingston.alerts = [{ from: a, to: a + 36 * 36e5, level: E.alertLevel('High Wind Warning'), text: 'High Wind Warning' }];
  assert.equal(run(F).stopped.to, 'billings'); assert.equal(run(F, { date: '2027-01-08' }).verdict, 'go'); assert.equal(E.alertLevel('Winter Storm Watch'), 1); assert.equal(E.alertLevel('Flood Warning'), 0);
});

// ---- Storm tracker ----
const S = Storms, days = Array.from({ length: 10 }, (_, i) => E.addDays('2027-01-05', i));
const calm = () => ({ days, regions: Object.fromEntries(Object.keys(S.REGIONS).map(r => [r, Object.fromEntries(Object.keys(S.MODELS).map(m => [m, days.map(() => ({ snow: 0, gust: 20, ice: 0 }))]))])) });
const put = (d, r, i, o, ms = Object.keys(S.MODELS)) => ms.forEach(m => Object.assign(d.regions[r][m][i], o));
test('no storms when calm', () => assert.equal(S.storms(calm()).length, 0));
test('a storm moving through neighbours is one storm; a distant one is separate', () => {
  const d = calm(); put(d, 'smontana', 2, { snow: 4 }); put(d, 'wyoming', 3, { snow: 7 }); put(d, 'highplains', 4, { snow: 3 }); put(d, 'inland', 8, { gust: 52 });
  const l = S.storms(d); assert.equal(l.length, 2); assert(l[0].major && l[0].chance === 'likely'); assert.deepEqual([l[0].from, l[0].to, l[0].regions.length], ['2027-01-07', '2027-01-09', 3]); assert(!l[1].major);
});
test('one model only is "possible"; one-day timing difference still agrees', () => {
  const d = calm(); put(d, 'utah', 2, { snow: 5 }, ['gfs_seamless']); assert.equal(S.storms(d)[0].chance, 'possible'); put(d, 'utah', 3, { snow: 5 }, ['ecmwf_ifs025']); assert.equal(S.storms(d)[0].chance, 'likely');
});
test('model that does not reach the date is not counted as disagreeing', () => { const d = calm(); put(d, 'plains', 9, { snow: 5 }); d.regions.plains.ecmwf_ifs025[9] = null; assert.equal(S.storms(d)[0].chance, 'single'); });
test('storm meets the plan only in the same region and day, or the day after', () => {
  const d = calm(); put(d, 'wyoming', 3, { snow: 5 }); const s = S.storms(d)[0], at = (region, day) => (S.meets(s, [{ region, day }], E.addDays) || {}).when;
  assert.deepEqual([at('wyoming', '2027-01-08'), at('wyoming', '2027-01-09'), at('wyoming', '2027-01-07'), at('wyoming', '2027-01-12'), at('plains', '2027-01-08')], ['during', 'after', 'near', undefined, undefined]);
});
test('every stop belongs to a region; one mountain point is not a storm', () => {
  for (const p of Object.values(D.points)) assert(S.regionOf(p)); assert.equal(S.regionOf(D.points.postfalls), 'wmontana');
  const j = S.POINTS.map((p, i) => ({ daily: { time: days, ...Object.fromEntries(Object.keys(S.MODELS).flatMap(m => [[`snowfall_sum_${m}`, days.map(() => i % 9 ? 0 : 20)], [`wind_gusts_10m_max_${m}`, days.map(() => 10)], [`weather_code_${m}`, days.map(() => 3)]])) } }));
  assert.equal(S.storms(S.parse(j)).length, 0);
});

// ---- Stops, fuel, hotels ----
const T = Planner, every = {};
for (const rig of ['yukon', 'f150']) for (const route in D.routes) {
  const r = run(all(), { rig, route, settings: { depart: 6 } }), at = T.marks(D, route), list = T.along(D, PLACES, route); let since = 0;
  every[rig + route] = r.days.map(d => { const p = T.planDay(d, list, at, { rig, sinceFill: since }); const o = { d, p, at, since }; since = p.sinceFill; return o; });
}
test('breaks are never more than about 3 hours apart for the family, 4 for the F-150', () => {
  for (const k in every) for (const { d, p } of every[k]) { const t = [d.depart, ...p.stops.map(s => s.ms), d.arrive]; for (let i = 1; i < t.length; i++) assert((t[i] - t[i - 1]) / 36e5 < (k[0] === 'y' ? 3.1 : 4), `${k} ${d.from}: ${((t[i] - t[i - 1]) / 36e5).toFixed(1)} h`); }
});
test('neither rig goes past 80% of a tank between fills, counting overnight', () => {
  for (const k in every) { const rig = E.RIGS[k.startsWith('y') ? 'yukon' : 'f150'], fills = []; let base = 0;
    for (const { d, p, at } of every[k]) { if (p.fillStart) fills.push(at[d.from]); for (const s of p.stops) if (s.fill) fills.push(s.stop.mile); base = at[d.to]; }
    const m = [0, ...fills, base]; for (let i = 1; i < m.length; i++) assert(m[i] - m[i - 1] < rig.mpg * rig.tank * .8, `${k}: ${m[i] - m[i - 1]} mi`); }
});
test('family days have long breaks with something for dogs or kids', () => { for (const k in every) if (k[0] === 'y') for (const { d, p } of every[k]) if (d.drive > 9) { const l = p.stops.filter(s => s.long); assert(l.length >= 2 && l.every(s => s.stop.play || s.stop.dogs || s.stop.indoor), k); } });
test('every overnight town has hotels for both rigs, and every phone number is ten digits', () => {
  for (const [i, p] of Object.entries(D.points)) if (p.town && !['postfalls', 'sterling', 'smithcenter'].includes(i)) { const h = PLACES.hotels[i]; assert(h && h.fam.length && h.solo.length, i); for (const x of [...h.fam, ...h.solo]) assert(!x.ph || /^\d{10}$/.test(x.ph)); }
  for (const h of PLACES.help) assert(!h[4] || /^\d{10}$/.test(h[4]));
});
test('a phone position lands on the right mile', () => { const at = T.marks(D, 'north'), h = T.locate(D, 'north', D.points.billings.lat, D.points.billings.lon); assert(Math.abs(h.mile - at.billings) < 6 && h.off < 4, JSON.stringify(h)); assert(T.locate(D, 'north', 34, -118).off > 300); });
test('emergency help near Billings is in Billings', () => { const h = T.help(PLACES, 45.78, -108.5); assert(h.er.mi < 10 && h.v24.mi < 10 && h.tire.mi < 12); });
