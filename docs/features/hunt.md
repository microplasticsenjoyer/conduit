# Hunt

> Feature reference, split out of `CONTRIBUTING.md`. The cross-cutting rules it
> relies on (auth tiers, member-data privacy, caching, checking Supabase
> writes, the subrequest budget) are in `CONTRIBUTING.md` and `docs/reference/`.
> **Update this file in the same commit as any change to the feature.**

## Overview

**Hunt** (0.142.0, PvP menu, `your-site.example/hunt`) is one bar entry holding two
pages as inner tabs, like the Killboard's views:

| Inner tab | Page | `?tab=` | Doc |
|---|---|---|---|
| **◎ Ratters** (first) | the Hunter | `hunter` | `hunter.md` |
| **⚔ Fights** | PvP Discovery | `pvp` | `pvp-discovery.md` |

They were two menu entries until 0.142.0, and members read them as the same
thing in two layouts. They share a starting point (a system and a jump radius)
but not their data or cost, which is why they are **inner tabs, not one
merged page**: the Hunter reads NPC-kill changes, makes **no upstream call**
and is left open while flying; PvP Discovery reads ship/pod kills plus a
zKillboard fan-out (≈10s cold) for ISK, solo/gang, capitals and composition.
Merging them would put that fan-out on the always-open page. **Each page keeps
everything it had** — its own `?tab=` value, component and chunk, URL params,
look (the Hunter's numbered sections and palette), cost model, alerts, the
Hunter's region view as its default, and PvP Discovery's two-phase scan and
killboard drill-down.

Everything about either page — rules, endpoints, tables — stays in its own
doc. This file covers only the shell.

## Tab

| Tab (`?tab=`) | Component | Reached via | Notes |
|---|---|---|---|
| `hunter`, `pvp` | `Hunt.jsx` → `HunterToolkit.jsx` / `PvpContentDiscovery.jsx` | PvP menu → **Hunt** | `Hunt.jsx` draws `HuntNav` (the global `innerNav` underline row since 0.161.0, `Hunt.module.css`) above whichever page `tab` names, each lazy-loaded through `lib/lazyTab.js`, so each stays its own chunk. **No `<Suspense>` of its own**: the inner page suspends up to App's boundary so App's `TabTimer` still times the inner chunk and first paint (an inner boundary would let the timer stop when only the shell had painted). Corp + every paid guest (both values are in `GUEST_BASE_TABS`). |

**How the bar knows** — PvP Discovery is an `INNER_PAGES` row in
`src/lib/navMenus.js` (`parent: "hunter"`); the bar lists only Hunt
(`value: "hunter"`), App passes `barValue(tab)` to `Tabs` so Hunt lights up
for both, `VALID_TABS` adds `innerPageValues()`, and the ⌘K palette lists
**Hunt: Ratters (Hunter)** and **Hunt: Fights (PvP Discovery)**
(`paletteEntries`) so the old names still find them. The generic mechanism is
in `docs/reference/frontend.md` ("Inner pages"). Browser titles and link
previews read "Hunt: Ratters" / "Hunt: Fights" (`TAB_TITLES`,
`functions/_meta.js`). Guest copy ("Appraise, LP Store, Hunt, Warzone and
Map") names Hunt once, via `guestTabsSentence`'s `barValue` dedupe.

**Old links keep working**: `?tab=pvp…`, `?tab=hunter…`, `/pvp`, `/hunter`,
`/hunt`, the palette's "PvP scan", and every cross-link from the Map, Warzone
and Killboard open the right inner tab with their params.

## Frontend modules

`src/components/huntTabs.js` (React-free, `huntTabs.test.js`) — what a switch
carries. **The system you're looking at comes with you; if you didn't change
it, each tab comes back the way you left it.**

- Only `sys` (a name, both pages) and `r` cross over — `carryRadius` clamps to
  each page's cap (Hunter 8, PvP Discovery 10). Nothing else is copied: PvP
  Discovery's `reg` is a region *filter* while the Hunter's is the region it
  shows, and the Hunter's `sel` is a system id.
- `planHuntSwitch({ from, to, search, memory, ratterView, fightsHome })` →
  `{ params, memory }`. `memory[tab] = { search, arrived }`: the query a tab was
  left with and the system it showed when switched into. A tab's system
  "moved" when it differs from `arrived` (case-blind), or when the tab was
  opened some other way (`arrived` undefined). Moved → open `to` on that
  system (`carryParams`); else restore `to`'s remembered query; else open it
  bare.
- Into the Hunter, a carried system opens in the view Ratters was last in
  (the remembered query's, else `conduit:hunter:view`): Near me →
  `view=near&sys=&r=`; the region view → `view=region&reg=<system>`, which the
  region endpoint resolves to that system's region with it picked
  (`focusSystemId`).
- Into PvP Discovery with nothing carried, `arrived` is its saved home
  (`conduit:pvp:home`) — what it will scan.
- The Hunter's region view with no single system carries nothing.

`Hunt.jsx` keeps `memory` at module scope (every switch remounts the page
through App's `navigateTo`) and marks the tab a switch is heading to; a mount
that wasn't a switch (link, menu, Back) calls `enteredDirectly`, so that
tab's system counts as the member's own pick. A switch calls
`onNavigate(to, params, { replace: true })` — an in-page view switch, so it
replaces the history entry rather than pushing one. The Hunter's own
cross-links into PvP Discovery (section 05's "killmails: Fights ↗" and Closer
look's "killboard in Fights ↗", which opens the drill-down via `ksys`) still
push, so Back returns to the Hunter.

## URL parameters

None of its own — `?tab=hunter` / `?tab=pvp` pick the inner tab, and each
page's params are in its doc.

## API

None — each inner page's endpoints are in its doc.

## Schema

None.

## Background jobs

None.
