# Route Planner (and the Routes page)

> Feature reference, split out of `CONTRIBUTING.md`. The cross-cutting rules it
> relies on (auth tiers, member-data privacy, caching, checking Supabase
> writes, the subrequest budget) are in `CONTRIBUTING.md` and `docs/reference/`.
> **Update this file in the same commit as any change to the feature.**

## Overview

- **Route Planner** (0.151.0, `?tab=route`, `RoutePlanner.jsx`, Navigation →
  Routes, `your-site.example/route`, or `/routes`) — a gate route for ships **without** a jump
  drive (a PvP fleet, a roam, a blockade runner) that may cut through
  EVE-Scout's live **Thera** and **Turnur** wormholes, with how many jumps,
  and roughly how long, the holes save over the gates alone. **Corp only**
  (it reads `/api/thera/signatures`, which is corp-only: wormhole routes are
  the intel a hostile wants).
- **Routes** is the bar entry: the Route Planner, the **Jump Planner**
  (`?tab=jump`, `jump-planner.md`), **Pochven** (`?tab=pochven`,
  `pochven.md`, since 0.176.0) and **Thera** (`?tab=thera`, `thera.md`) as
  inner tabs of one page, in that order — the planners first, Thera's live
  hole list last (`Routes.jsx`), the way Hunt holds Ratters and
  Fights. The Jump Planner and Thera keep their own `?tab=` values, short
  links, previews and components, so every old link still opens them; only
  the bar lists one entry ("Routes"). A switch **replaces** the history entry,
  brings each tab back the way it was left this page load, and carries `from`
  / `to` between the planners — Route, Jump and Pochven (never into or out of
  Thera) —
  `routeTabs.js`'s `planRouteSwitch`.
- **Planned in the browser**, on the Jump Planner's bundled universe
  (`src/lib/jumpUniverse.js` → `jumpRoute.js`'s `buildUniverse`: every k-space
  system and stargate), loaded by the same `loadJumpData` so the two planners
  share one chunk. The search is `gateRoute.js` (React-free, tested):
  - **The graph**: every stargate both ways, never *through* Zarzakh
    (`gateLocked`, the Jump Planner's rule); Thera is one extra node (`u.n`,
    it has no gates); each usable hole is one edge between its hub (Thera, or
    Turnur, a k-space system with gates of its own) and the k-space system on
    the far side. J-space exits are dropped. A hole counts as **one jump**.
  - **Usable** (`usableHoles`): fits the fleet's biggest hull (`minSize` on
    the S/M/L/XL ladder; an **unknown size fails** any step above the
    smallest — the Thera watch's rule, "we couldn't tell" is not a yes) and
    has at least `minHours` left, read from `expiresAt` on the plan's clock.
    Two signatures for one pair keep the longer-lived. How many were dropped
    for size / time / J-space is shown, never silent.
  - **Dijkstra** with weight 1 a jump; a wormhole costs `1 + WH_TIE` so a tie
    goes to the gate (nothing to scan, nothing to collapse). **Prefer
    high-sec** adds `SAFER_PENALTY` (1000) for entering any low/null system
    or Thera — EVE's autopilot setting. Avoided systems are never entered
    (the two ends excepted); an avoid name we don't know is listed back.
  - `planGateRoute` returns the gate-only route, the best route with every
    usable hole, the best through **each hub alone** (Thera, Turnur), `saved`
    jumps and `savedMin` at the chosen pace. A wormhole row names the
    signature to **scan in the system you're leaving** (`sigHere` — the hub
    side when leaving the hub) and is **⚠ tight** when the fleet, at its pace,
    would reach it with under `TIGHT_MARGIN_H` (30 min) left.
  - **Time is jumps × pace** (30 / 60 / 90 s a jump, the fleet's choice). It
    says so in an InfoTip, and that Thera's own warp can run longer.
- EVE-Scout **doesn't report a hole's remaining mass** — the page says so
  beside the hole count, every time.
- Kills per system are `/api/jump/activity`'s 24 h reading through
  `jumpLogic.js`'s `activityOf` / `activityCovered` / `lastHourStale` (the
  Jump Planner's risk edge). Thera has no reading and shows `—`, never 0.
- **Via Pochven** (0.176.0): under the summary, `PochvenLine` says when a
  filament into Pochven and an exit near the destination beats the gate route
  on average (`pochven.js`'s `pochvenShortcut`: the best non-Home filament,
  only when it saves ≥ 1 jump; never for the Freighters hull choice, since
  Pochven is subcapital-only), with a button to the Pochven tab carrying
  `from` / `to` and, when it isn't Border, the quoted filament (`fil`, through
  `Routes.jsx`'s `onSwitch(to, extra)`). Compared like for like: against the
  **shortest** gate route (Pochven's estimate ignores "Prefer high-sec" and
  the avoid list, and the line says so when either is set), or the live-hole
  route when that is shorter.
- **⧉ Copy route** writes `routeText`: a headline and a line per system, each
  wormhole line naming the signature and the system to scan it in — for a
  fleet ping.

## Tab

| Tab (`?tab=`) | Component | Reached via | Notes |
|---|---|---|---|
| `route` | `Routes.jsx` → `RoutePlanner.jsx` | Navigation → Routes (first inner tab) | Corp only. React-free logic in `gateRoute.js`; the shell's switch in `routeTabs.js`. |
| `jump` | `Routes.jsx` → `JumpPlanner.jsx` | Routes → Jump Planner | See `jump-planner.md`. |
| `pochven` | `Routes.jsx` → `Pochven.jsx` | Routes → Pochven | See `pochven.md`. |
| `thera` | `Routes.jsx` → `Thera.jsx` | Routes → Thera (last) | See `thera.md`. |

## Frontend modules

- `src/components/Routes.jsx` + `Routes.module.css` — the shell and its
  inner-tab row (`RoutesNav`, the global `innerNav` underline since 0.161.0); no `<Suspense>` of its own (App's
  boundary times the inner chunk, Hunt's rule).
- `src/components/routeTabs.js` — `ROUTE_TABS` (`INNER_TABS.route`),
  `isRouteTab`, `paramsOf`, `planRouteSwitch`.
- `src/components/RoutePlanner.jsx` + `RoutePlanner.module.css` — the page;
  exports `Planner` (takes `initial` for the render test), `PageHead`,
  `HolesLine`, `Summary`, `RouteTable`, `ActivityNote`. Reuses
  `JumpPlanner.jsx`'s `SystemField` and `loadJumpData`.
- `src/components/gateRoute.js` — the search and view model (above).

## URL parameters

- `?tab=route&from=<name>&to=<name>&size=<frigate|medium|large|xlarge>&minh=<0.5|1|2|4|8>&prefer=safer&avoid=<A:B>`
  — defaults (`medium`, 1 h, shortest, no avoid) stay out of the URL. The
  pace is per browser only. Size, hole lifetime, pace and "prefer high-sec"
  are remembered per browser (`conduit:route:*`); the avoid list is too, but a
  link's own `avoid` wins. Written with `lib/urlParams.js`'s merge helper.

**Short link** (0.174.0): Copy link packs these into
`your-site.example/route/<code>` (`encodeRouteParams`; size and hole-lifetime as
indices into `ROUTE_SIZES` / `ROUTE_HOURS`, mirror-tested against
`gateRoute.js`), as for the Jump Planner.

**Link preview:** `routePreview` (`functions/_metaPages.js`) — the two ends,
each checked against the map; never a jump count, since the holes change by
the hour.

## API

None of its own. It reads two corp-tier endpoints that already exist:
`/api/thera/signatures` (`thera.md`) and `/api/jump/activity`
(`jump-planner.md`). Neither makes an upstream call on this page's behalf
beyond Thera's existing refresh-on-stale (`↻ Refresh` sends `?refresh=1`).

## Schema

None.

## Background jobs

None. The holes come from the EVE-Scout snapshot the `4 * * * *` watch and
Thera's read path keep fresh.
