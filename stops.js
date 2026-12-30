/* Stop planner: where to break, fill up and sleep along a route. No page code, so it can be tested on its own. */
(function (root) {
  const HOUR = 3600e3, R = Math.PI / 180;
  const RULES = {
    // every: aim for a break by this many hours. max: avoid going longer. long: how many proper breaks a day.
    yukon: { family: true, every: 2.4, max: 3, long: 3, longMin: 45, quickMin: 15 },
    f150: { family: false, every: 3, max: 3.75, long: 1, longMin: 30, quickMin: 15 },
  };
  function miles(aLat, aLon, bLat, bLon) {
    const x = (bLon - aLon) * R * Math.cos((aLat + bLat) / 2 * R), y = (bLat - aLat) * R; return Math.hypot(x, y) * 3959;
  }
  // Miles from the start of a route to each of its points.
  function marks(data, route) {
    const ids = data.routes[route], at = {}; let m = 0;
    ids.forEach((id, i) => { if (i) m += data.legs[ids[i - 1] + '-' + id].mi; at[id] = m; }); return at;
  }
  // All stops on a route, in driving order, with `mile` from the route's start.
  function along(data, places, route) {
    const at = marks(data, route), ids = data.routes[route], out = [];
    for (const s of places.stops) {
      let best = null;
      for (let i = 1; i < ids.length; i++) { const k = ids[i - 1] + '-' + ids[i], h = s.at[k]; if (h && (!best || h[1] < best[1])) best = [at[ids[i - 1]] + h[0], h[1]]; }
      if (best) out.push({ ...s, mile: best[0] });
    }
    return out.sort((a, b) => a.mile - b.mile);
  }
  // Nearest spot on a route to a phone's position.
  function locate(data, route, lat, lon) {
    const ids = data.routes[route], at = marks(data, route); let best = { off: Infinity };
    for (let i = 1; i < ids.length; i++) {
      const leg = data.legs[ids[i - 1] + '-' + ids[i]], ln = leg.line, k = Math.cos(lat * R), cum = [0];
      for (let j = 1; j < ln.length; j++) cum.push(cum[j - 1] + miles(ln[j - 1][1], ln[j - 1][0], ln[j][1], ln[j][0]));
      for (let j = 1; j < ln.length; j++) {
        const [ax, ay] = ln[j - 1], dx = (ln[j][0] - ax) * k, dy = ln[j][1] - ay, px = (lon - ax) * k, py = lat - ay;
        const t = Math.min(1, Math.max(0, (px * dx + py * dy) / (dx * dx + dy * dy || 1))), off = Math.hypot(px - t * dx, py - t * dy) * 69.1;
        if (off < best.off) best = { off, mile: at[ids[i - 1]] + (cum[j - 1] + t * (cum[j] - cum[j - 1])) / (cum[cum.length - 1] || 1) * leg.mi };
      }
    }
    return best;
  }
  // Clock time at a mile, read between the day's timed points.
  function timeAt(day, at, mile) {
    const s = day.steps;
    for (let i = 1; i < s.length; i++) { const a = at[s[i - 1].id], b = at[s[i].id]; if (mile <= b) return s[i - 1].ms + (s[i].ms - s[i - 1].ms) * Math.max(0, mile - a) / (b - a || 1); }
    return s[s.length - 1].ms;
  }
  const near = (day, at, mile) => day.steps.reduce((a, b) => Math.abs(at[b.id] - mile) < Math.abs(at[a.id] - mile) ? b : a);
  function score(s, family) {
    const f = (s.big ? (family ? 2 : 6) : 0) + (s.food ? 1 : 0) - (s.big || s.food || s.play ? 0 : 6);   // a lone pump is a last resort
    return family ? f + (s.play ? 2.2 : 0) + (s.dogs ? 2.2 : 0) + (s.indoor ? 0.8 : 0) - 0.4 * Math.min(...[s.play, s.dogs].filter(Boolean).map(x => x[0][3]), 2) : f;
  }
  // Pick a day's stops: keep the gaps sensible first, then prefer places that cover several needs at once.
  function planDay(day, stops, at, { rig, fillEvery = 200, sinceFill = 0 }) {
    const rule = RULES[rig], a = at[day.from], b = at[day.to], t = m => (timeAt(day, at, m) - day.depart) / HOUR;
    const list = stops.filter(s => s.fuel && s.mile > a + 25 && s.mile < b - 25).map(s => ({ ...s, h: t(s.mile), sc: score(s, rule.family) }));
    const end = t(b), nodes = [{ h: 0, sc: 0, mile: a }, ...list, { h: end, sc: 0, mile: b }], best = [{ c: 0, p: -1 }];
    for (let j = 1; j < nodes.length; j++) {
      best[j] = { c: Infinity, p: 0 };
      for (let i = 0; i < j; i++) {
        const g = nodes[j].h - nodes[i].h, last = j === nodes.length - 1;
        const gap = g > rule.max ? 12 + 20 * (g - rule.max) : g > rule.every ? 6 * (g - rule.every) : g < 1.5 && !last ? 5 * (1.5 - g) : 0;
        const c = best[i].c + gap + (last ? 0 : 5 - 0.55 * nodes[j].sc) + (nodes[j].mile - nodes[i].mile > fillEvery * 1.1 ? 4 : 0);
        if (c < best[j].c) best[j] = { c, p: i };
      }
    }
    const pick = []; for (let j = best[nodes.length - 1].p; j > 0; j = best[j].p) pick.unshift(nodes[j]);
    const out = pick.map(s => { const n = near(day, at, s.mile); return { stop: s, ms: timeAt(day, at, s.mile), mile: s.mile - a, dark: n.dark > 0.05, temp: n.temp, level: n.level }; });
    // Long breaks go where there is most to do.
    const fun = s => rule.family ? (s.play ? 2 : 0) + (s.dogs ? 2 : 0) + (s.indoor ? 1 : 0) + (s.food ? 1 : 0) : (s.food ? 1 : 0);
    [...out].filter(o => fun(o.stop) >= (rule.family ? 2 : 1)).sort((x, y) => fun(y.stop) - fun(x.stop)).slice(0, rule.long).forEach(o => o.long = true);
    for (const o of out) o.min = o.long ? rule.longMin : rule.quickMin;
    // Fill at the last stop before the tank target would be passed.
    let last = a - sinceFill; const fillStart = (out.length ? out[0].stop.mile : b) - last > fillEvery * 1.1; if (fillStart) last = a;
    out.forEach((o, i) => { const next = i + 1 < out.length ? out[i + 1].stop.mile : b; if (next - last > fillEvery * 1.1) { o.fill = true; last = o.stop.mile; } });
    return { stops: out, fillStart, others: list.filter(s => !pick.includes(s)), sinceFill: b - last };
  }
  // Nearest help of each kind, straight-line miles.
  function help(places, lat, lon) {
    const l = places.help.map(h => ({ kind: h[0], name: h[1], lat: h[2], lon: h[3], phone: h[4], all: h[5], mi: miles(lat, lon, h[2], h[3]) })).sort((a, b) => a.mi - b.mi);
    const first = f => l.find(f), er = first(h => h.kind === 'er'), v24 = first(h => h.kind === 'vet' && h.all), vet = first(h => h.kind === 'vet' && !h.all), tire = first(h => h.kind === 'tire');
    return { er, v24, vet: vet && v24 && vet.mi > v24.mi ? null : vet, tire };
  }
  root.Planner = { RULES, miles, marks, along, locate, timeAt, planDay, help, score };
})(typeof window === 'undefined' ? globalThis : window);
