# Hunter

> Feature reference, split out of `CONTRIBUTING.md`. The cross-cutting rules it
> relies on (auth tiers, member-data privacy, caching, checking Supabase
> writes, the subrequest budget) are in `CONTRIBUTING.md` and `docs/reference/`.
> **Update this file in the same commit as any change to the feature.**

## Overview

> **Since 0.142.0 the Hunter is Hunt's ◎ Ratters inner tab** (beside PvP
> Discovery as ⚔ Fights) — one PvP-menu entry, `?tab=hunter` unchanged. The
> shell and what a switch carries are in `hunt.md`; everything below is
> unchanged.

- **Hunter** (0.115.0, `?tab=hunter`, `HunterToolkit.jsx`, PvP menu,
  `your-site.example/hunter`, or `/hunt`) — the hunter's toolkit: follow your own pilot
  (`useLocationTracking`, client-side ESI location) and list every system
  within 1–8 jumps whose **NPC kills rose on the hour before** — someone
  ratting. Since 0.116.0 it has **two views**, a `ViewSwitch` at the top of the
  page: **Whole region** — **the default** (leadership's call: it works the
  moment the page opens) — (`&view=region&reg=`, `/api/hunter/region`), every
  system in one region picked from a list, with no tracking (the location poll
  is paused while it is open), no typed system and no radius, which is what the
  members asked for; and **Near me** (all of this). The region view keeps
  every section and rule below; what changes is that a region has **no "you"**:
  `jumps`/`parent` are null on every row, so nothing in it may say "N jumps
  from you", "nearest" or draw a route — systems are named by constellation
  (`placeText`/`placeShort`), 03 is a **region map** (`RegionMap`, the Map
  tab's region-local coordinates and the region's own gates, the radar's
  encoding unchanged), Fights sorts by deaths, and the Thera block is the holes
  *inside* the region (`thera.holes`), not the nearest two. Five numbered sections (Quick look / Hunting grounds / Radar /
  Closer look / Fights nearby — renamed before release because "Situation" read
  as too serious and "Targets" beside "Target" was easy to mix up; the
  components keep their old names) under a status bar; its own look on purpose (the members
  asked for clear sections and dividers over matching the other tabs), with
  colour meaning exactly three things — `--target` cyan for rising, `--pvp` red
  for ships died (always beside the ⚔ icon and a number), brand orange for you
  and the controls — except the five Quick look tiles, which each wear their own
  colour (the members asked for every tile to be told apart at a glance, and for
  none to repeat the header's orange or green); the stylesheet's Quick look
  block records how the three new hues were validated. **Corp and every paid guest** (`GUEST_BASE_TABS`), with
  **nothing held back from a guest** — leadership's call (2026-10-27): a paying
  hunter sees the whole toolkit, the nearest Thera/Turnur hole included (that
  line is EVE-Scout's public list, two exits deep; the Thera tab itself, with
  its watch rules and full connection list, stays corp-only). The
  rising rule (≥+50 and ≥+25% on the hour before, ≥50/h now) lives client-side
  in `hunterLogic.js` because each hunter picks a **Low / Normal / High**
  sensitivity; the endpoint serves raw numbers. Three data-honesty rules are
  load-bearing, each learned from production data: (1) **the newest hour lands
  in two halves** — the jumps feed writes `system_activity_history` rows minutes
  before the kills feed, leaving `npc_kills` at 0 everywhere in between, so
  "last hour" is the newest hour the *kills* feed landed (the
  `system_activity_buckets` markers say which), `waitingOnKills` says so, and
  the page keeps comparing the two complete hours; (2) **an hour that never
  landed is null, never 0**, and no change is worked out across one
  (`missingPrev`, state `unknown`); (3) a tiny base reads "was 2", not "+3700%",
  and a same-count repeat (~4% of busy systems an hour) is flagged **same**
  rather than called steady. Several pilots keep it open while they fly, so the
  cost model is the design: `/api/hunter/nearby` makes **no upstream call**, the
  client refetches on ESI's own clock (`nextFetchDelay`) and once per jump
  after a short settle, never while hidden unless alerts are on, and opt-in alerts (`useHunterAlerts`, sound and/or
  desktop notification) fire only for an hour newer than the one on screen when
  they were switched on.

## Tab

| Tab (`?tab=`) | Component | Reached via | Notes |
|---|---|---|---|
| `hunter` | `HunterToolkit.jsx` | PvP menu | **Hunter** (0.115.0, corp + every paid guest). **Two views** since 0.116.0 — `ViewSwitch` (▦ Whole region \| 📍 Near me) in `<PageActions>` on App's page header (0.161.0), **Whole region the default**; everything below describes Near me, and the region view differs only where noted at the end of this cell. A status bar (You · Radius · Min NPC/h · Sensitivity · Show · Alerts · Data) over five numbered sections, titled Quick look / Hunting grounds / Radar / Closer look / Fights nearby: `Situation` (each tile carries `data-tile` — its own colour: rising cyan, top riser green `#749c0b`, busiest purple `#b263de`, PvP red, Thera pink `#f5aad0`, none shared with another tile or the header's orange/green, validated over every pair that touches in some layout — and `data-live` only while it has something to report, so a quiet one dims; the PvP tile's ⚔ greys out at 0 or before a kills hour; details are a what line then a where line (`TileLine`, no-break spaces inside units) so nothing wraps mid-phrase), `TargetsTable` (grouped Rising / Steady / Falling — collapsed — / No comparison; cards on a phone), `Radar` (a radial tree by jumps, `layoutRadar` + collision-free `placeRadarLabels`; hidden on a phone), `TargetPanel` (24h chart — its average is a legend above the bars, not a label on the line, which sat on top of them — why it's flagged, route & risk — neutral stops, you orange and a rising destination cyan, with each stop's security as text in EVE's colours, so red on that strip means only ⚔ — Act, Intel — the nearest Thera exits, for guests too), `HostileActivity` (Fights nearby; under 1150px of container its cells tighten and headers may wrap so it fits the half-width rail card, with `scrollTable` as the phone fallback), plus `HourNotice` (every caveat in words: half-landed hour, missing hour, stale, J-space, radius cap, EVE not answering for location, a desktop alert mode the browser blocks) and `TrackConsent` (names the exact scopes before EVE's screen). Every section is exported for `hunterRender.test.js`, and the heavy ones are `React.memo` so the 30s `useNow` tick doesn't re-render a 400-row table. Home is the tracked system when following — **nothing** until EVE has said where the pilot is (the remembered system appears only once EVE has failed to answer, and the notice says so), never the remembered system under "Tracking" — else a typed one; a **link naming a system other than the one this browser last viewed** is somebody showing you a place, so it is shown (`pinned`) rather than replaced by your own location until you press **Follow me**. URL: `&sys=&r=&sel=` via `lib/urlParams.js`'s merge helpers (`r` and an auto-picked `sel` stay out). Prefs per browser under `conduit:hunter:*`. The status bar's dividers are its 1px grid gap, so they survive every wrap, and its cells start at the top so every label in a row sits on one line; its breakpoints (one row ≥1200px of container, then 4 / 3 / 2 columns) are container queries, which the desktop UI zoom makes the only honest guide. Under 1150px of container the two columns stack, and the left one dissolves (`display: contents` + `order`) so the sections still read 02, 03 + 04, 05 rather than 02, 05, 03, 04. Data via `useHunterData` (never `apiCache` — see the NOTE there). Pure logic in `hunterLogic.js`. **Whole region** (0.116.0): the status bar's You + Radius cells become **Region** (`RegionSelect` — every mapped region from `GET /api/hunter/region`, grouped Null-sec / High & low-sec / Pochven by `groupRegions`; before the list lands, the chosen region is its only option) + **Systems** (count · space), so every responsive layout still fills its rows; `useLocationTracking` gets `enabled: false` (the poll stops, the pilot's on/off choice is kept), `TrackConsent` and the Near-me welcome are hidden, and with no region chosen `RegionWelcome` offers the picker. 03 is `RegionMap` (`layoutRegionMap`: the region-local coordinates scaled uniformly into the 372-wide panel, ≤440 tall, a zero extent centred; `edges` as lines; smaller dots via `dotRadius`'s `{ min, span }`; `placeRadarLabels` with a `width`×`height` frame), Hunting grounds shows **Constellation** for **Jumps**, Fights has no Route column and puts the most deaths first, Quick look's first tile is "Rising in region" and its Thera tile "Thera in region" (`thera.holes`), Closer look has no Route & risk and offers ⌖ for every system (`sys.jumps !== 0` — a region row's null is not "you are here"). Closer look cross-links the views: **Hunt around X ↗** (`switchView("near", { sys, sel })` — shown, i.e. `pinned` when tracking is on, like a link) and, in Near me, **All of <region> ↗**. The page never shows the other view's payload while the new one loads (`isRegionData(read.data) === inRegionView`, else a skeleton). Alerts' `context` is `region:<id>\|sens` and their text says "in <region>" with each system's constellation. URL `&view=region&reg=&sel=` (`sys`/`r` cleared; a region link that named a system keeps it as `sel`); `initialView` — a `view=region` or `reg` opens the region view, a `view=near` or `sys` Near me, neither the view this browser used last (`conduit:hunter:view`), and the **region view** the first time; `initialRegion` opens it on the region chosen last (`conduit:hunter:region`), else Near me's last system (`conduit:hunter:home` — the endpoint resolves a system to its region and picks it), else the picker. Switching writes `view` at once (`near` explicitly, since no `view` now means the region view) so a reload mid-switch keeps it, and the view on screen is saved as this browser's choice however it was chosen — a Near me link followed by EVE's consent screen returns to a bare `?tab=hunter` and must reopen Near me. A wormhole/gateless reply (`reason`) is never saved as `home` (it has no region to open), and a 404 in the region view (a stale `reg`, or a wormhole system saved before 0.116.0) shows the error and the picker rather than a dead end. |

## Frontend modules

`src/components/hunterLogic.js` (0.115.0) — the Hunter tab's: `SENSITIVITY`
(Low / Normal / High presets, `sensitivityRule` for the tooltip), `classify`
(rising / steady / falling / **unknown** — no change across a missing hour),
`deltaOf`, `isRepeat`, `pctText` ("was N" under a base of 20, "new" from 0),
`signed`/`fmtInt`/`hourLabel`/`secColor`/`fmtSec`/`secBand`, `holderLabel`
(sov, else "Held (name unknown)" for `sovHeld`, else FW occupier, else
"Empire" / "No sov holder" — and "—" for null-sec when no sovereignty reading
exists; never claims NPC space it can't see, nor "no holder" for a held system), `groupRows` (home always kept; a rising system never hidden by
Min NPC), `situation` (over **every** system in range, whatever the filters
hide), `risingByDistance`, `routeTo` (refuses a looping parent chain),
`hostileRows`, the radar's `layoutRadar` (a radial tree by jumps — two regions'
coordinate boxes don't compose, so positions by map would be invented),
`dotRadius` and `placeRadarLabels` (greedy, collision-free, drops a name rather
than overlap — the `placeLabels` idea), `alertsFor` + `planAlerts` (the alert
state machine — see `useHunterAlerts`), `nextFetchDelay`, `isDataStale`,
`killsStalled` and the `conduit:hunter:*` prefs. Since 0.116.0 the region view's:
`HUNTER_VIEWS`/`normalizeView`/`initialView` (which view a visit opens in —
the region view unless a link or this browser's last choice says Near me),
`initialRegion` (the region it opens on → `{ name, guessed }`; `guessed` when it
came only from Near me's last system), `regionForSwitch` (the region a switch
opens on: asked for, else chosen, else the system on screen — which also beats
a guess),
`isRegionData` (`scope === "region"`), `areaOf` (`{ kind, name, phrase }` —
"within 5 jumps" / "in Fountain"), `placeText`/`placeShort` ("3 jumps from you"
/ "Phoenix constellation"; never a distance for a null `jumps`),
`REGION_SPACES`/`groupRegions` (the picker's groups) and `layoutRegionMap`;
every sort ties on jumps **null-safely** and then by name (`nearerFirst`), and
`hostileRows` sorts a region's rows by deaths.

- `useHunterData.js` (0.115.0) — `useHunterData(auth, home, radius, { settleMs,
  keepAliveHiddenRef })` (+ the pure `hunterQuery` and, since 0.116.0,
  `hunterUrl`, tested — `home` may be `{ region }`, which reads
  `/api/hunter/region` instead): the Hunter tab's
  one read, refetched on ESI's clock (`nextFetchDelay`: ~6 min after the next
  hour's `Expires`, at most every 15 min; every 2 min while `waitingOnKills`;
  every 5 min — the cron's own cadence — once that moment has passed with no
  new hour or the kills are stalled; every 15 min once `isDataStale`; never a
  flat 30s poll against data that cannot change), once per jump after
  `settleMs` (1.5s — the location poll is 5s and a gate takes longer, so this
  settles a read rather than merging jumps: roaming costs ~60–120 reads an
  hour), not while hidden
  (a due refresh waits for `visibilitychange`) **unless alerts are on**
  (`keepAliveHiddenRef`, set from the alerts hook — a background tab is when an
  alert matters), with backoff on failure and no retry on 404/403/503. The
  previous result stays on screen during a re-read (`refreshing` dims it). A
  404 clears it — the old system's numbers under a new name would be wrong.
  Also `useHunterRegions(auth, enabled)` (0.116.0) → `{ regions, error,
  retry }`: the region picker's list, read once a page load through a
  module-level promise (forgotten on failure); the region view's first screen is
  that picker, so a failed read says so with a ↻ Try again rather than an empty
  list.
- `useHunterAlerts.js` (0.115.0) — `useHunterAlerts({ hour, rising, context, area })`
  → `{ mode, setMode, permission, blocked, soundBlocked }`: opt-in sound (a WebAudio beep
  — no asset) and/or desktop `Notification`. Browsers start audio only inside a
  user gesture, so the context is made in the click that picks a sound mode —
  and, when that mode was **restored** from a previous visit, on the first click
  or key press anywhere on the page; until then `soundBlocked` puts "click
  anywhere to enable sound" beside the select rather than showing "Sound" over
  a beep that cannot play. The rule is `planAlerts` in `hunterLogic.js`: only
  for an hour newer than the one on screen when alerts were switched on, once
  per system per hour, and `context` (home · radius · sensitivity — or, in the
  region view, region · sensitivity) changing
  **re-arms** on the hour now on screen — so switching on, loading the page,
  jumping, or widening the radius never rings; only a new EVE hour does. A
  desktop mode the browser won't allow (denied, unsupported, or a restored mode
  whose permission was forgotten) is never kept — desktop → off, both → sound —
  and `blocked` says why for `HourNotice`.

## URL parameters

- `?tab=hunter&sys=<name>&r=<radius>&sel=<systemId>` — deep-link a Hunter view
  (`r` only when not the default 5, `sel` only when picked). Managed inside
  `HunterToolkit` via the merge helpers. A `sys` other than the one this
  browser last viewed opens *pinned* to that system even with tracking on —
  see the tab table.
- `?tab=hunter&view=region&reg=<region or system>&sel=<systemId>` (0.116.0) —
  deep-link the Hunter's region view; a system name opens its region with it
  picked (`focusSystemId`, kept as `sel` once the URL is rewritten to the
  region's name). `reg` alone also opens the region view; `sys` or `view=near`
  opens Near me. A bare `?tab=hunter` opens the view this browser used last —
  the region view the first time.

**Link preview:** A shared `&sys=` / `&reg=` link unfurls with the system and radius, or the region (0.148.0, `functions/_metaPages.js`).

## API

### Hunter (0.115.0)
| Route | Methods | Auth | Purpose |
|---|---|---|---|
| `/api/hunter/region` | GET | corp+guest | (0.116.0) `?region=<region name\|id, or a system name\|id>` → the same rows as nearby for **every system in one region** (`REGION_SYSTEMS`, ≤189 — always under `MAX_HUNTER_NODES`, so `truncated` is always false; `_region.test.js` pins that against the bundled data), by name, each with `jumps`/`parent` **null** plus `constellation` and region-local `x`/`y` (`buildRegionSystems`), the region's internal gates as `edges` (`map/_helpers.js`'s `regionEdges`), `region: { id, name, space, systems }`, `focusSystemId` (a system name was asked for), `scope: "region"`, and `thera.holes` — every live Thera/Turnur hole **inside** the region (`theraInRegion`, the first 10, with `thera.total` counting them all; `thera` null when the snapshot couldn't be read), not the nearest two — **to paid guests too**: leadership's call (2026-10-28), widening the 2026-10-27 "two exits deep" one, since the Hunter is only granted to trusted guests (a guest stepping through all 70 regions can rebuild most of the k-space connection list, and that was accepted; the Thera tab itself stays corp-only). `hours`, `sovRefreshedAt` and the 503/500 mapping are nearby's, through `_shared.js`. No `region` → `{ regions: [{ id, name, space, systems }] }` (`regionList`, bundled, no DB read) for the picker. An unknown name, or a wormhole system (no region map) → 404. No upstream call; not rate-limited (nearby's reasons); `region.test.js` is endpoint-level with fetch stubbed to throw. |
| `/api/hunter/nearby` | GET | corp+guest | `?sys=<name>\|sysId=<id>&radius=<1-8>` (`clampHunterRadius`, default 5). Every system within `radius` jumps of home (`hunter/_graph.js`'s `bfsTree`, capped at `MAX_HUNTER_NODES` 400 with `truncated` — only Sarum Prime at 8 jumps hits it), each with 24 hourly NPC-kill counts lined up on the hours ESI actually published, last-hour ship/pod kills, traffic this hour and last, sov holder and FW badge, plus `hours` (`last`/`prev`/`missingPrev`/`waitingOnKills`/`newestTraffic`/`killsFetchedAt`/`trafficFetchedAt`/`nextExpected`). `thera.exits` — the nearest two Thera/Turnur holes into k-space (`wh/_route.js`'s `jumpsToHubs` with `{ limit }`, which stops the search once they are found rather than walking most of New Eden for all ~35 exits) — goes to **members and paid guests alike** (leadership's call, 2026-10-27; the Thera tab itself stays corp-only). Each system also carries `sovHeld` (a holder exists even if its name could not be resolved — never shown as "no holder"), and `sovRefreshedAt` is null when no sovereignty reading exists (the page then shows "—"; a missing blob is fetched in `waitUntil`). `scope: "radius"` (0.116.0 — the region endpoint says `"region"`; the client never shows one view's payload under the other's layout, `isRegionData`). `thera` is **null** when EVE-Scout's snapshot couldn't be read or searched (0.116.0 — "unknown", a dash on the page, never `exits: []`, which means no hole in reach). Unknown system → 404; a J-space or gateless home → 200 with `reason: "wormhole"\|"no-gates"` and no systems. A missing `hunter_activity` RPC or `system_activity_buckets` table → **503** "waiting on a database update" (`isMissingFunction` / `isMissingTable`), never PostgREST's text as a 500. |

**It makes no upstream call, by design.** Several pilots keep the tab open and
refetch on every jump, so the request path is reads only, in one `Promise.all`:
the `hunter_activity(p_system_ids, p_since)` RPC (one row per system, arrays per
hour, IDs in the POST body — ≤400 rows, under PostgREST's silent ~1000 cap and
clear of the URL-length limit; ~1ms for 33 systems and ~11ms for 400 measured
against production), `readFeedMarkers` (≤~52 rows), `getFwStatus` over the
radius, and the sov blob and Thera snapshot through `hunter/_memo.js`'s
per-isolate `memo` (60 and 5 minutes — the sov blob is ~91KB and sov moves
over days; EVE-Scout serves its list `max-age=300`; a rejected promise is
evicted so a failed read is retried rather than cached). A stale sov blob is
refreshed in `waitUntil`, never on the request path, and a refresh that brings
a **newer** reading `forget`s the memo so the hour doesn't serve the stale one
(one that failed to move it leaves the memo alone). Freshness is the
crons' job. Deliberately **not rate-limited**, like the Fleet Comp sheet poll: it is gated
and cheap, and a limiter would add a write to every call.
`nearby.test.js` is endpoint-level with `fetch` stubbed to throw, because "no
upstream call" is a claim about calls that don't happen. Since 0.116.0 those
reads live in **`hunter/_shared.js`** (`readHunterInputs` — the one
`Promise.all`, plus an `extra` slot for the view's own Thera read —,
`readFailure`, `activityRows`, `hoursBody`, `theraSnapshot`,
`NOT_READY`, re-exported by both endpoints), so the radius and region views
cannot drift on which hour is "last hour" or what an unapplied migration
answers. A region costs the same reads as a radius
(the biggest, Domain at 189 systems, assembles in ~5.5 ms warm in Node).

**What "last hour" means is `hunter/_assemble.js`'s job** (`pickHours`,
`hoursAxis`, `alignSeries`, `buildSystems` and, since 0.116.0,
`buildRegionSystems` — both over one shared per-system row —,
`theraExits`/`theraTargets`/`theraInRegion`, pure + tested): the newest hour the **kills** feed landed, never the newest row — the
jumps feed writes the same rows minutes earlier (see the Hunter bullet). An
hour with a kills marker but no row for a system is 0 (ESI omits zero-kill
systems); an hour with no marker is `null`. Classification is the client's
(`hunterLogic.js`), since sensitivity is per hunter.
