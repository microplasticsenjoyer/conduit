# Pochven

> Feature reference, split out of `CONTRIBUTING.md`. The cross-cutting rules it
> relies on are in `CONTRIBUTING.md` and `docs/reference/`.
> **Update this file in the same commit as any change to the feature.**

## Overview

- **Pochven** (0.176.0, `?tab=pochven`, `Pochven.jsx`, Navigation → Routes →
  Pochven, `your-site.example/pochven`) — the Triglavian region as a short cut for
  small-scale logistics, after a corp mate's "Logistics via Pochven" guide:
  a filament in, the region's internal gates across, and a C729 wormhole or a
  Proximity 'Extraction' filament out near the destination. **Corp only**,
  like the rest of Routes (it reads nothing, but it lives on a corp page).
- **Static.** Pochven's layout never changes, so the whole tab is computed in
  the browser from the Jump Planner's bundled universe
  (`src/lib/jumpUniverse.js` via `loadJumpData`, the chunk the planners
  already share). No endpoint, no polling, no storage, no cron.
- The tab shows, for one **destination** (default Jita; Jita, Amarr, Dodixie,
  Rens and Hek are one-click chips) and one **filament in** (default Border):
  - **Summary**, laid out like the Route Planner's: a one-sentence verdict
    (`pochvenVerdict`, ✓ / ✕ like `gateRoute.js`'s `verdict`), then three
    tiles in its order — Gates only (from an optional **start**), Via Pochven
    (the big tile; best and worst landing in the sub-line), Saved. With no
    start, the gate tile asks for one rather than inventing a comparison.
  - **The triangle map** (SVG, the guide's layout: Kino top, Archee
    bottom-left, Niarja bottom-right): each system tinted by its expected
    exit cost (`exitBand`: ≤3 / ≤6 / ≤10 / ≤15 / more), shaped by kind
    (◆ home, ● border, ■ internal), the filament's landing set outlined in
    `--buy`, the three best exits starred. Wider than a phone, so it scrolls
    sideways in its own wrapper and opens centered.
  - **Where to look for an exit**: the six systems whose exits land closest,
    with average, best, the share of the exit area that is high-sec, and the
    closest landing system.
  - **If you land in…**: every system the chosen filament can drop you in, the
    gates to cross from there and the total.
  - **Filaments in**: the cheat sheet — Border / Internal / Home and the three
    Krai filaments, their item names, expected total and range for this trip;
    "Show" switches the page to that filament.
  - A **risk note** under the controls, in the Route Planner's left-border
    warning notice (the look of its holes line), always shown (null-sec, Triglavian and EDENCOM
    fleets, bubbles, delayed local, the Final Liminality warp penalty,
    subcapitals only — no freighters).
- The **Route Planner** shows a one-line "Via Pochven" pointer when Pochven
  beats its gate route (`route-planner.md`).

### The model (`src/components/pochven.js`)

React-free, tested in `pochven.test.js` **against the guide's own figures**
(per-system Proximity jumps to Jita, and the per-filament totals Border 5.3,
Krai Perun 5.8, Krai Svarog 6.4, Internal 6.5, Krai Veles 6.7, Home 7.3) —
change the model and those tests say whether it still agrees.

- **Systems** (`POCHVEN_SYSTEMS`): 27, nine to a krai. **Home** = Kino
  (Perun), Archee (Veles), Niarja (Svarog); **border** = the six where two
  krai meet (Sakenta, Otanuomi, Arvasaras, Senda, Urhinichi, Ahtila);
  **internal** = the other 18. The test checks this list against every
  system the universe has in the Pochven region.
- **Gates** come from the bundled universe (`u.gateOff`/`u.gateNbr`); Pochven
  has none to k-space, so `kspaceJumps` (one BFS from the destination) never
  enters it, and never passes through Zarzakh (`gateLocked`).
- **Exit area** (`pochvenOf(u).list[].exits`): every k-space system with at
  least one gate within `EXIT_LY` (2.5 ly) of the Pochven system — where a
  Proximity 'Extraction' filament lands. The static C729 opens within a few
  jumps of the same neighborhood, so the area stands in for both (the guide's
  observed C729 figures sit within about a jump). Every landing is taken as
  equally likely; `exitStatsOf` averages over the exits that can reach the
  destination (an area that can't is `avg: null`, never 0).
- **Crossing** (`crossJumps`): BFS inside Pochven that never **enters** a
  home system — their conduit gates need 6.0 Triglavian standing. Starting in
  one is fine (a Home filament lands there). The ring has bypass gates at
  each corner, so the other 24 stay connected.
- **A landing's cost** = inside jumps + **1** (the exit) + the exit system's
  average; it crosses to whichever system minimizes that. A filament's
  expected total is the mean over its landing set (each landing equally
  likely); best = min of inside + 1 + best exit, worst = max landing total.
- `pochvenShortcut` (the Route Planner's line): the best filament **except
  Home** (most pilots lack the standing), only when it saves ≥ 1 jump over
  the **shortest** gate route — never the planner's high-sec-only or
  avoid-constrained one, which would inflate the saving — or over the
  planner's live-hole route when that is shorter (`viaHoles`).
- Scanning time and the Proximity filament's wait aren't in any figure; the
  page says so ("before scanning time").

## Tab

| Tab (`?tab=`) | Component | Reached via | Notes |
|---|---|---|---|
| `pochven` | `Routes.jsx` → `Pochven.jsx` | Navigation → Routes → Pochven | Corp only. Logic in `pochven.js`. |

## Frontend modules

- Design pass (0.176.0, before merge): the page reuses the Route Planner's
  look throughout — framed control bar, left-border notices, verdict + tiles,
  mono tables (with the global `uiTable`), `sectionTitle` heads — and the hub
  quick-picks are the global `segNav` pill.
- `src/components/Pochven.jsx` + `Pochven.module.css` — the page; exports
  `pochvenVerdict`,
  `PochvenView` (takes `initial` for the render test), `RiskNote`, `Summary`,
  `TriangleMap`, `ExitHints`, `Landings`, `FilamentTable`, `ModelNote`.
  Reuses `JumpPlanner.jsx`'s `SystemField` and `loadJumpData`. The map's
  tints are the accent pre-blended over the page's `--hud` (`--pv-0…3`), one
  hue stepping in strength, so order reads without a legend of hues; unknown
  is a dashed outline.
- `src/components/pochven.js` — the data and model (above), plus `LAYOUT`
  (map coordinates), `FILAMENTS`, `HUBS`, `fmtJumps`, `exitBand`.
- `src/components/RoutePlanner.jsx` — `PochvenLine`.

## URL parameters

- `?tab=pochven&to=<name>&from=<name>&fil=<border|internal|home|perun|veles|svarog>`
  — defaults (`to=Jita`, no start, `border`) stay out of the URL; written with
  `lib/urlParams.js`'s merge helper. `from` / `to` carry between the Route
  Planner, the Jump Planner and Pochven (`routeTabs.js`).
- **Short link**: `your-site.example/pochven` (`PAGE_PATHS`). No packed code and no
  per-trip link preview — the page's static title and description
  (`functions/_meta.js`) are enough.

## API

None.

## Schema

None.

## Background jobs

None.
