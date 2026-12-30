# Winter tow planner

A phone-first page that compares three winter routes from Kansas to North Idaho for a truck and trailer, by departure day. Plain HTML and JavaScript, no build step, no keys.

- `engine.js`: weather limits and the trip simulation. Change `LIMITS` or `RIGS` here.
- `storms.js`: regional storm tracker. Change `REGIONS` or the limits in `rate` here.
- `stops.js`: stop, fuel and hotel-town planner. Change `RULES` for break timing.
- `places.js`: stops, hotels and emergency contacts (Overture Maps plus pet-policy research, December 2026). Edit by hand to fix an entry.
- `app.js`, `style.css`, `index.html`: the page.
- `routes.js`: route data, made by `python3 tools/build_routes.py`.
- `sw.js`: offline copy of the page.
- `tools/test.js`: run with `node tools/test.js`.

To publish: Settings > Pages > Deploy from a branch > `main`, `/ (root)`.

Trip dates are entered on the phone or passed after the `#` in a link. They are not stored in this repository.

Forecasts: National Weather Service and Open-Meteo. Roads: © OpenStreetMap contributors, via OSRM. Places: Overture Maps Foundation.
