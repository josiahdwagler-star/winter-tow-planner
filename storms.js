/* Storm tracker: looks at whole regions over several days instead of points on the road.
   Compares two independent models (US GFS and European ECMWF). No page code in here. */
(function (root) {
  // box: south, north, west, east. Nine sample points are spread across each one.
  const REGIONS = {
    plains: { name: 'Kansas & central Nebraska', box: [38, 42, -101, -97], next: ['highplains'] },
    highplains: { name: 'W. Nebraska & SE Wyoming', box: [40.3, 42.5, -107.5, -101], next: ['plains', 'wyoming', 'utah'] },
    wyoming: { name: 'Central & north Wyoming', box: [42.5, 45, -108.5, -105], next: ['highplains', 'smontana', 'utah'] },
    smontana: { name: 'South-central Montana', box: [45, 47, -111, -106], next: ['wyoming', 'wmontana', 'eidaho'] },
    wmontana: { name: 'W. Montana & Idaho Panhandle', box: [45.7, 48, -116.5, -111.5], next: ['smontana', 'inland', 'eidaho'] },
    inland: { name: 'Eastern Washington', box: [46, 48.3, -119.5, -116.7], next: ['wmontana', 'swidaho'] },
    utah: { name: 'SW Wyoming & north Utah', box: [40.5, 42.3, -112.7, -107.5], next: ['highplains', 'wyoming', 'eidaho'] },
    eidaho: { name: 'E. Idaho & Monida', box: [42.3, 45.6, -114, -111], next: ['utah', 'smontana', 'wmontana', 'swidaho'] },
    swidaho: { name: 'SW Idaho & NE Oregon', box: [42.5, 45.8, -119, -114], next: ['eidaho', 'inland'] },
  };
  // Which region each stop belongs to, for matching storms to a trip plan.
  const ORDER = ['plains', 'inland', 'swidaho', 'wmontana', 'smontana', 'eidaho', 'wyoming', 'highplains', 'utah'];
  const regionOf = p => {
    if (p.st === 'ID' && p.lat > 46) return 'wmontana';   // the Panhandle shares weather with the passes, not eastern Washington
    const inside = ORDER.find(k => { const b = REGIONS[k].box; return p.lat >= b[0] && p.lat <= b[1] && p.lon >= b[2] && p.lon <= b[3]; });
    if (inside) return inside;
    const d = k => { const b = REGIONS[k].box; return Math.hypot(p.lat - (b[0] + b[1]) / 2, (p.lon - (b[2] + b[3]) / 2) * 0.73); };
    return ORDER.reduce((a, b) => d(b) < d(a) ? b : a);
  };
  const MODELS = { gfs_seamless: 'US model', ecmwf_ifs025: 'European model' };
  const POINTS = Object.entries(REGIONS).flatMap(([region, { box: [s, n, w, e] }]) =>
    [1, 3, 5].flatMap(i => [1, 3, 5].map(j => ({ region, lat: +(s + (n - s) * i / 6).toFixed(2), lon: +(w + (e - w) * j / 6).toFixed(2) }))));

  // The value that the worst third of the region reaches, so one mountain peak does not make a storm.
  const third = a => { const v = a.filter(x => x != null).sort((x, y) => y - x); return v.length < 5 ? null : v[Math.ceil(v.length / 3) - 1]; };

  function parse(json) {
    const days = json[0].daily.time, out = { days, regions: {} };
    for (const r in REGIONS) {
      out.regions[r] = {};
      const locs = json.filter((_, i) => POINTS[i].region === r);
      for (const m in MODELS) out.regions[r][m] = days.map((_, d) => {
        const get = k => locs.map(l => (l.daily[`${k}_${m}`] || [])[d]);
        const snow = third(get('snowfall_sum')), gust = third(get('wind_gusts_10m_max')), codes = get('weather_code').filter(c => c != null);
        if (snow == null || gust == null) return null;
        return { snow: +snow.toFixed(1), gust: Math.round(gust), ice: +(codes.filter(c => [57, 66, 67].includes(c)).length / (codes.length || 1)).toFixed(2) };
      });
    }
    return out;
  }

  // 1 = some weather, 2 = storm, 3 = major storm
  function rate(c) {
    if (!c) return null;
    if (c.snow >= 6 || (c.snow >= 3 && c.gust >= 40) || c.gust >= 58 || c.ice >= 0.25) return 3;
    if (c.snow >= 3 || (c.snow >= 1 && c.gust >= 40) || c.gust >= 50) return 2;
    if (c.snow >= 1 || c.gust >= 40 || c.ice >= 0.1) return 1;
    return 0;
  }

  // One cell per region per day. agree: both models show a storm there within a day of each other.
  function cells(data) {
    const M = Object.keys(MODELS), out = {};
    for (const r in data.regions) {
      const L = M.map(m => data.regions[r][m].map(rate));
      out[r] = data.days.map((day, d) => {
        const lv = L.map(a => a[d]), known = lv.filter(x => x != null);
        const sees = a => [d - 1, d, d + 1].some(i => a[i] != null && a[i] >= 2);
        return { region: r, day, d, level: known.length ? Math.max(...known) : null, models: known.length, agree: known.length === 2 && L.every(sees), by: M.map(m => data.regions[r][m][d]) };
      });
    }
    return out;
  }

  // Join storm cells that touch: same region on the next day, or a neighbouring region on the same or next day.
  function storms(data) {
    const C = cells(data), hot = Object.values(C).flat().filter(c => c.level >= 2), seen = new Set(), list = [];
    const touch = (a, b) => Math.abs(a.d - b.d) <= 1 && (a.region === b.region || REGIONS[a.region].next.includes(b.region));
    for (const c of hot) {
      if (seen.has(c)) continue;
      const group = [], todo = [c]; seen.add(c);
      while (todo.length) { const x = todo.pop(); group.push(x); for (const y of hot) if (!seen.has(y) && touch(x, y)) { seen.add(y); todo.push(y); } }
      group.sort((a, b) => a.d - b.d);
      const regions = [...new Set(group.map(x => x.region))];
      // Storm total for each model, in its hardest-hit region.
      const totals = [0, 1].map(m => Math.max(0, ...regions.map(r => group.filter(x => x.region === r).reduce((s, x) => s + (x.by[m] ? x.by[m].snow : 0), 0))));
      const gust = Math.max(...group.flatMap(x => x.by.map(b => b ? b.gust : 0))), ice = group.some(x => x.by.some(b => b && b.ice >= 0.25));
      const both = group.filter(x => x.models === 2);
      list.push({
        from: group[0].day, to: group[group.length - 1].day, cells: group, regions, totals, gust, ice,
        major: group.some(x => x.level === 3), chance: !both.length ? 'single' : group.some(x => x.agree) ? 'likely' : 'possible',
      });
    }
    return list.sort((a, b) => a.from < b.from ? -1 : a.from > b.from ? 1 : b.cells.length - a.cells.length);
  }

  // Where a trip plan meets a storm. steps: [{ region, day }]. The day after counts too: roads are still being cleared.
  function meets(storm, steps, addDays) {
    const hit = steps.find(s => storm.cells.some(c => c.region === s.region && c.day === s.day));
    if (hit) return { when: 'during', ...hit };
    const late = steps.find(s => storm.cells.some(c => c.region === s.region && addDays(c.day, 1) === s.day));
    if (late) return { when: 'after', ...late };
    // Storm timing often slips by a day or two, so a narrow miss is worth saying.
    const near = steps.find(s => storm.cells.some(c => c.region === s.region && [-2, -1, 2].some(n => addDays(c.day, n) === s.day)));
    return near ? { when: 'near', ...near } : null;
  }

  root.Storms = { REGIONS, MODELS, POINTS, regionOf, parse, rate, cells, storms, meets };
})(typeof window === 'undefined' ? globalThis : window);
