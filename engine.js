/* Trip engine: turns forecasts into "how far can we get, and where do we stop?"
   No page code in here, so it can be tested on its own (see tools/test.js). */
(function (root) {
  const HOUR = 3600e3;

  // ---- Limits. These are judgement calls; change them here. ----
  // 1 = slow down, 2 = rough (avoid if there is a better option), 3 = stop, do not tow through it.
  const LIMITS = {
    gust: [35, 45, 55],          // mph, dry road
    gustSlick: [30, 38, 48],     // mph, with fresh snow or ice around
    snow6: [0.5, 2, 5],          // inches in the last 6 hours
    vis: [1, 0.5, 0.25],         // miles
    cold: [-5, -20],             // degrees F: breakdown risk with children and dogs aboard
  };
  // stopMin = minutes stopped per hour of driving.
  const RIGS = {
    yukon: { name: 'Yukon + 7×14', speed: 70, stopMin: 15, mpg: 11, tank: 30 },
    f150: { name: 'F-150 + 20 ft', speed: 65, stopMin: 9, mpg: 8.5, tank: 36 },
  };
  const DEFAULTS = { depart: 6, maxDrive: 12, stretch: 13.5, latest: 21 };

  // ---- Local time helpers ----
  const fmts = {};
  function parts(ms, tz) {
    const f = fmts[tz] || (fmts[tz] = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }));
    const o = {}; for (const p of f.formatToParts(ms)) o[p.type] = +p.value;
    return o;
  }
  const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const localDate = (ms, tz) => { const p = parts(ms, tz); return iso(p.year, p.month, p.day); };
  const localHour = (ms, tz) => { const p = parts(ms, tz); return p.hour + p.minute / 60; };
  function toUTC(date, hour, tz) {
    const [y, m, d] = date.split('-').map(Number), want = Date.UTC(y, m - 1, d) + hour * HOUR;
    let t = want;
    for (let i = 0; i < 2; i++) { const p = parts(t, tz); t += want - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute); }
    return t;
  }
  const addDays = (date, n) => new Date(Date.parse(date + 'T00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const dayDiff = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

  // Sun height in degrees; below -6 it is properly dark.
  function sunAlt(ms, lat, lon) {
    const r = Math.PI / 180, n = ms / 864e5 + 2440587.5 - 2451545, g = (357.529 + 0.98560028 * n) * r;
    const L = (280.459 + 0.98564736 * n + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * r, e = 23.439 * r;
    const dec = Math.asin(Math.sin(e) * Math.sin(L)), ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
    const H = ((18.697374558 + 24.06570982441908 * n) * 15 + lon) * r - ra;
    return Math.asin(Math.sin(lat * r) * Math.sin(dec) + Math.cos(lat * r) * Math.cos(dec) * Math.cos(H)) / r;
  }

  // ---- Judge one place at one time ----
  // f: { t0, temp[], gust[], snow[], rain[], ice[], vis[] }, one value per hour from t0; null = no forecast.
  function assess(f, ms) {
    const none = { level: null, reasons: [] };
    if (!f) return none;
    const h = Math.round((ms - f.t0) / HOUR), at = (k, i) => { const v = f[k][i]; return v == null ? null : v; };
    if (at('temp', h) == null || at('gust', h) == null) return none;
    const span = (k, a, b) => { const o = []; for (let i = h + a; i <= h + b; i++) { const v = at(k, i); if (v != null) o.push(v); } return o; };
    const sum = a => a.reduce((x, y) => x + y, 0);
    const temp = Math.min(...span('temp', -1, 1)), gust = Math.max(...span('gust', -1, 1));
    const snow6 = sum(span('snow', -5, 1)), snow24 = sum(span('snow', -23, 1)), rain12 = sum(span('rain', -11, 1));
    const visA = span('vis', -1, 1), vis = visA.length ? Math.min(...visA) : null, ice = Math.max(0, ...span('ice', -3, 1));
    const reasons = [], add = (level, text) => { if (level) reasons.push({ level, text }); };
    const over = (v, lim) => lim.filter(x => v >= x).length, under = (v, lim) => lim.filter(x => v <= x).length;
    const slick = temp <= 33 && (snow6 >= 0.3 || snow24 >= 2 || ice > 0);
    add(ice, ice >= 3 ? 'Freezing rain' : 'Light freezing drizzle');
    add(over(snow6, LIMITS.snow6), `${snow6.toFixed(1)} in of snow in 6 hours`);
    add(over(gust, slick ? LIMITS.gustSlick : LIMITS.gust), `Gusts to ${Math.round(gust)} mph${slick ? ' on slick roads' : ''}`);
    if (temp <= 30 && snow24 >= 1 && gust >= 35) add(gust >= 45 ? 3 : 2, 'Blowing snow likely');
    // Models over-predict dense fog, so fog alone is only a caution. Snow makes it rough; snow with wind can mean stop.
    const snowing = sum(span('snow', -1, 1)) >= 0.05, blowing = gust >= 30 && temp <= 33 && (snowing || snow24 >= 1);
    if (vis != null) add(Math.min(under(vis, LIMITS.vis), blowing ? 3 : snowing ? 2 : 1), snowing || blowing ? `Visibility about ${vis < 1 ? vis.toFixed(1) : Math.round(vis)} mi` : 'Fog possible');
    if (temp <= 31 && rain12 >= 0.03 && !ice) add(1, 'Wet road refreezing, black ice possible');
    if (temp <= 33 && snow24 >= 1 && snow6 < LIMITS.snow6[0]) add(1, `${snow24.toFixed(1)} in of snow in the past day`);
    add(under(temp, LIMITS.cold), `${Math.round(temp)}°F`);
    for (const w of f.alerts || []) if (ms >= w.from && ms <= w.to) add(w.level, w.text);
    reasons.sort((a, b) => b.level - a.level);
    return { level: reasons.length ? reasons[0].level : 0, reasons, temp, gust, snow6, vis };
  }

  // ---- Drive one route from one date ----
  function simulate(data, forecasts, opt) {
    const { points, legs, routes } = data, ids = routes[opt.route], end = ids.length - 1;
    const rig = Object.assign({}, RIGS[opt.rig], opt.speed ? { speed: opt.speed } : {}, opt.stopMin ? { stopMin: opt.stopMin } : {});
    const s = Object.assign({}, DEFAULTS, opt.settings), now = opt.now || 0;
    let pos = Math.max(0, ids.indexOf(opt.from || ids[0])), date = opt.date, waits = 0;
    const days = [];
    const legOf = j => legs[ids[j] + '-' + ids[j + 1]];

    function driveDay(date, delay) {
      const start = pos, tz = points[ids[start]].tz;
      const depart = Math.max(toUTC(date, s.depart + delay, tz), now);
      let t = depart, drive = 0, j = start, why = 'done', blocker = null;
      const first = assess(forecasts[ids[start]], t);
      const steps = [{ id: ids[start], ms: t, drive: 0, mi: 0, dark: 0, ...first }];
      if (first.level === 3) return { steps, why: 'blocked', blocker: steps[0], depart };
      while (j < end) {
        const mi = legOf(j).mi, two = points[ids[j + 1]].st === 'KS' || ids[j] === 'smithcenter';
        const cruise = two ? Math.min(rig.speed, 65) * 0.86 : rig.speed * 0.94;   // two-lane US highways, then interstate
        const rough = assess(forecasts[ids[j + 1]], t + mi / cruise * HOUR);
        const lvl = Math.max(steps[steps.length - 1].level || 0, rough.level || 0);
        const hrs = mi / (cruise * [1, 0.88, 0.72, 0.6][lvl]);
        const arrive = t + (hrs + hrs * rig.stopMin / 60) * HOUR, p = points[ids[j + 1]], a = assess(forecasts[ids[j + 1]], arrive);
        const cap = j + 1 === end ? s.stretch : s.maxDrive;
        const step = { id: ids[j + 1], ms: arrive, drive: hrs, mi, dark: 0, ...a };
        for (let q = 0.125; q < 1; q += 0.25) if (sunAlt(t + (arrive - t) * q, p.lat, p.lon) < -6) step.dark += hrs / 4;
        if (a.level === 3) { why = 'blocked'; blocker = step; break; }
        if (drive + hrs > cap || localDate(arrive, p.tz) !== date || localHour(arrive, p.tz) > s.latest) { why = 'cap'; break; }
        drive += hrs; t = arrive; steps.push(step); j++;
      }
      // Finish the day at the last town with places to stay.
      while (steps.length > 1 && !points[steps[steps.length - 1].id].town) steps.pop();
      return { steps, why, blocker, depart };
    }

    for (let guard = 0; pos < end && guard < 12; guard++) {
      let best = null;
      for (const delay of [0, 3, 6]) {                       // a storm clearing at midday still leaves half a day to drive
        const d = driveDay(date, delay);
        if (!best || d.steps.length > best.steps.length) best = d;
        if (best.steps.length > 1) break;
      }
      const last = best.steps[best.steps.length - 1], day = {
        date, from: ids[pos], to: last.id, depart: best.depart, arrive: last.ms, why: best.why, blocker: best.blocker, steps: best.steps,
        drive: best.steps.reduce((a, x) => a + x.drive, 0), mi: best.steps.reduce((a, x) => a + x.mi, 0), dark: best.steps.reduce((a, x) => a + x.dark, 0),
        waited: best.steps.length < 2,
      };
      if (day.waited && ++waits > 5) { days.push(day); break; }
      days.push(day);
      pos = ids.indexOf(last.id);
      if (pos < end) date = addDays(date, 1);
    }

    const steps = days.flatMap(d => d.waited ? [] : d.steps.slice(1)), miles = steps.reduce((a, x) => a + x.mi, 0);
    const sum = (k, f) => steps.filter(f).reduce((a, x) => a + x[k], 0);
    const finished = pos === end, last = days[days.length - 1];
    const waitedKnown = days.some(d => d.waited);
    const r = {
      ...opt, days, finished, waits, miles,
      drive: sum('drive', () => true), dark: sum('dark', () => true),
      coverage: miles ? sum('mi', x => x.level != null) / miles : waitedKnown ? 1 : 0,
      worst: Math.max(0, ...steps.map(x => x.level || 0)),
      rough: sum('drive', x => x.level === 2), slow: sum('drive', x => x.level === 1),
      arriveMs: finished && last ? last.arrive : null, arriveDate: finished && last ? last.date : null,
    };
    const day1 = days[0], known1 = day1 && (day1.waited || day1.steps.slice(1).filter(x => x.level != null).length >= 0.8 * (day1.steps.length - 1));
    const stopped = days.find(d => d.why === 'blocked');
    r.stopped = stopped || null;
    r.verdict = !day1 ? 'done' : !known1 ? 'early' : day1.waited ? 'wait' : stopped ? 'partway' : r.worst >= 2 ? 'care' : 'go';
    return r;
  }

  // Lower is better, in rough units of "days". Arriving sooner wins; leaving early and waiting
  // out a storm in a hotel beats waiting at home for the same arrival day.
  function cost(r, firstDate) {
    if (r.verdict === 'early') return 100 + dayDiff(firstDate, r.date);
    const end = r.arriveDate ? dayDiff(firstDate, r.arriveDate) : 20;
    return end + 0.3 * dayDiff(firstDate, r.date) + 0.35 * r.rough + 0.05 * r.slow + 0.1 * r.days.length + 0.02 * r.drive + 0.03 * r.dark;
  }

  // ---- Forecast sources ----
  const vars = ['temp', 'gust', 'snow', 'rain', 'ice', 'vis'];
  const blank = (t0, n) => { const f = { t0 }; for (const v of vars) f[v] = Array(n).fill(null); return f; };

  // Open-Meteo: up to 16 days. Units are read from the reply, not assumed.
  function parseOpenMeteo(json, ids) {
    const list = Array.isArray(json) ? json : [json], out = {};
    list.forEach((loc, i) => {
      const h = loc.hourly, u = loc.hourly_units || {}, f = blank(h.time[0] * 1000, h.time.length);
      const k = u.visibility === 'ft' ? 1 / 5280 : 1 / 1609.344, col = (n, g) => (h[n] || []).map(v => v == null ? null : g ? g(v) : v);
      f.temp = col('temperature_2m'); f.gust = col('wind_gusts_10m'); f.snow = col('snowfall'); f.rain = col('rain');
      f.vis = col('visibility', v => v * k);
      f.ice = col('weather_code', c => c === 56 ? 2 : [57, 66, 67].includes(c) ? 3 : 0);
      out[ids[i]] = f;
    });
    return out;
  }

  // weather.gov grid: about 7 days, reviewed by local forecasters. Values cover spans like "2027-01-01T06:00:00+00:00/PT6H".
  function parseNWS(json, t0, n) {
    const f = blank(t0, n), p = json.properties;
    const fill = (name, key, conv, spread) => {
      for (const { validTime, value } of (p[name] && p[name].values) || []) {
        if (value == null) continue;
        const [a, dur] = validTime.split('/'), m = dur.match(/P(?:(\d+)D)?(?:T(?:(\d+)H)?)?/), hrs = (+m[1] || 0) * 24 + (+m[2] || 0) || 1;
        const i0 = Math.round((Date.parse(a) - t0) / HOUR);
        for (let i = Math.max(0, i0); i < Math.min(n, i0 + hrs); i++) f[key][i] = conv(spread ? value / hrs : value);
      }
    };
    fill('temperature', 'temp', v => v * 9 / 5 + 32);
    fill('windGust', 'gust', v => v * 0.621371);
    fill('snowfallAmount', 'snow', v => v / 25.4, true);
    fill('iceAccumulation', 'ice', v => v > 0 ? 3 : 0);
    return f;
  }

  // Forecaster-reviewed values where they exist, the long-range model for everything else.
  function merge(om, nws) {
    if (!om) return nws; if (!nws) return om;
    const f = { t0: om.t0 }, shift = Math.round((om.t0 - nws.t0) / HOUR);
    for (const v of vars) f[v] = om[v].map((x, i) => { const y = nws[v][i + shift]; return y == null ? x : y; });
    return f;
  }

  // Official warnings raise the rating while they are in force. 3 = stop.
  function alertLevel(event) {
    if (/^(Blizzard|Ice Storm|High Wind|Extreme Wind|Snow Squall) Warning$/.test(event)) return 3;
    if (/^(Winter Storm|Extreme Cold|Dust Storm) Warning$/.test(event)) return 2;
    if (/Winter|Wind|Snow|Ice|Freez|Blizzard|Cold|Fog|Dust/.test(event)) return 1;
    return 0;
  }

  root.Engine = { alertLevel, LIMITS, RIGS, DEFAULTS, assess, simulate, cost, parseOpenMeteo, parseNWS, merge, localDate, localHour, toUTC, addDays, dayDiff, sunAlt, HOUR };
})(typeof window === 'undefined' ? globalThis : window);
