# Universe Map

> Feature reference, split out of `CONTRIBUTING.md`. The cross-cutting rules it
> relies on (auth tiers, member-data privacy, caching, checking Supabase
> writes, the subrequest budget) are in `CONTRIBUTING.md` and `docs/reference/`.
> **Update this file in the same commit as any change to the feature.**

## Overview

- **Map** — a Dotlan-style map of New Eden: a region overview (every k-space
  region on the region jump graph) drilling into per-region system maps, with
  switchable overlays for recent PvP kills, ship traffic, sovereignty and
  faction-warfare state. Map geometry is generated from the EVE SDE and bundled
  with the Worker, so only the overlays are live — and those reuse the caches
  PvP Discovery and the Warzone tab already fill.

## Tab

| Tab (`?tab=`) | Component | Reached via | Notes |
|---|---|---|---|
| `map` | `UniverseMap.jsx` | Navigation menu | Dotlan-style New Eden map, corp+guest. Two levels, both pan/zoom SVG: a **region overview** (~70 k-space regions on the region jump graph, `/api/map/regions`) drilling into a **region detail** map (that region's systems + stargate edges + out-of-region gate stubs, `/api/map/region/:id`). A **1h / 24h window** toggle (`&w=`) applies to the two magnitude overlays only (`isWindowed`), and a ticking **data-age chip** replaces the old "ESI hourly" line (`freshness`/`fmtAge` in `mapOverlays.js` — oldest source in play, countdown to the next hourly publish, per-source tooltip, plus a `9/24h` badge while the summed window is still filling). Four overlays switchable in the page header (`<PageActions>`, 0.161.0) and applied at both levels — `kills` / `traffic` (magnitudes: sequential ramp + node size, side panel ranks the top regions/systems) and `sov` / `fw` (categorical: hashed / faction colour, side panel ranks *holders*, since ranking systems by "1" says nothing) — plus `none` (security colour). The region endpoint also resolves a **system** name, so searching "Tama" opens The Citadel with Tama selected (`focusSystemId`). The side panel's ranked list is a small chart, not two columns: each row carries a bar scaled to the leader (in that node's ramp colour), an hourly 24h `Sparkline`, and a recent-half-vs-prior-half delta chip, and clicking a row opens the region (overview) or selects the system and recentres the map on it (region view). The selected-system panel adds its own 24h kills/jumps trend rows and cross-links to PvP Discovery, the Warzone tab, zKill and Dotlan. System/region **labels are always on** (`Aa` toggle beside the zoom controls turns them off), sized per render from the viewBox so they hold a constant on-screen size at any zoom — a fixed `font-size` is in map units and rendered ~3px on a phone, which is why names used to look missing — and **never overlap**: `placeLabels` reserves every dot, then places names by priority into the first free slot (above/below/right/left, inside the map box), so a crowded cluster drops its quietest names until zoom makes room. Note the CSS must not set `text-anchor` on `.regionLabel`/`.sysLabel`: a CSS declaration beats the per-label attribute the placement pass sets when it moves a name to one side. URL: `&reg=<region>&msys=<system>&ov=<overlay>&lbl=0` (own `replaceState` routing, like SRP; `lbl` only appears when labels are off). Geometry is bundled SDE (`map/_universe.js`); only the overlays are live |

The "New Eden ›" crumb trail only appears inside a region; the overview shows just the region search (0.162.0).

## Frontend modules

`src/lib/visiblePoll.js` — `useVisibleInterval`, the tab's 15-minute silent
refresh that pauses in a hidden browser tab (0.160.0).

`src/components/mapOverlays.js` — the Map tab's `OVERLAYS` table,
`overlayValue`, the `rampStep` sequential bucketing, `sovColorIndex`,
`isCategorical`/`categoryBreakdown` (which split magnitude overlays from
categorical ones for the side panel), the `MAP_WINDOWS` list +
`windowSec`/`windowKey`/`isWindowed`, the data-age helpers
`ageMinutes`/`fmtAge`/`freshness`, the ranked-list visuals
`barPct`/`nodeSeries`/`seriesDelta`/`fmtDelta` (bar width, a node's hourly
series out of the payload's `history` block, and the recent-half-vs-prior-half
trend the delta chip shows), and `placeLabels` — the greedy
label-placement pass that guarantees no two names ever overlap (tries above /
below / right / left per node, highest priority first, drops the rest until
zoom makes room; the selected system is pinned and always labelled). 

## URL parameters

- `?tab=map&reg=<region>` / `&msys=<system>` / `&ov=<overlay>` / `&w=24h` /
  `&lbl=0` — deep-link a Map view (`w` = kills/traffic window, `lbl=0` = names
  hidden; both defaults stay out of the URL). `reg` accepts a region name/ID **or** a system name (the endpoint
  resolves the latter to its region). Managed inside `UniverseMap` (its own
  `replaceState` routing, like `SrpTab`).

**Link preview:** A shared `&msys=` / `&reg=` link unfurls with that system or region (0.148.0, `functions/_metaPages.js`).

## API

### Universe Map
| Route | Methods | Auth | Purpose |
|---|---|---|---|
| `/api/map/regions` | GET | corp+guest | `?refresh=1` skips the payload cache; `?window=3600\|86400` picks the kills/traffic window (`clampMapWindow`, strict allowlist — 1h is ESI's snapshot, 24h is summed from `system_activity_history`; sov/FW are current state and ignore it). Region-overview payload: every k-space region as a node (bundled SDE coords) + `REGION_JUMPS` + per-region overlay rollups (`summarizeRegion`: ship/pod kills, ship jumps, sov systems + dominant holder, FW systems + contested), plus a `history` block (hourly kills/jumps over the last 24h for the top `MAP_HISTORY_TOP_N` regions per metric — the side panel's sparklines). ~17KB. |
| `/api/map/region/:regionId` | GET | corp+guest | `?refresh=1` skips the payload cache; `?window=` as above. One region's system map: systems (coords, name, sec + `secClass`, constellation) with all four overlays per system, intra-region stargate edges and out-of-region gate stubs (both from `regionEdges` over the shared `ADJACENCY` — edges are never stored), the same `history` block (per system here, capped the same way), plus content `bounds` for the client's initial viewBox. `regionId` accepts a region ID, a region name, **or a system name** (→ that system's region, echoed as `focusSystemId`); anything else 404s. The path segment arrives percent-encoded (`decodeParam` — see `map/_helpers.js`). 10-30KB. |

Map geometry is **bundled, not fetched**: `functions/api/map/_universe.js` is
generated from the EVE SDE by `scripts/gen-map-data.mjs` (regions + their
overview coords, the region jump graph, constellations, and per-system
region-local coords). It deliberately does *not* carry system names, security
or the stargate graph — those come from `pvp/_systems.js`, which every map
endpoint imports, so the ~14k edges and 5.5k names exist once. The projection is
EVE's galactic X/Z plane with z negated (north up), normalized into a 1000-unit
box per region plus one global box for the overview, with a generation-time
relaxation pass that separates nodes raw SDE coordinates would otherwise stack
on top of each other. That pass measures **label boxes, not dots** (a name is
~10x wider than it is tall, so circular separation leaves "Verge Vendor" and
"Sinq Laison" reading as one word) and resolves each collision along the
cheaper axis, which is what keeps the result recognisable as New Eden — the
script prints collisions-before/after and how far it moved things, so a
regeneration can be sanity-checked. Runtime placement then guarantees the rest
(`placeLabels`). Regenerate after an expansion changes the map, then commit the
output.

Overlays (`map/_overlays.js`) are all cache-first, and three of the four already
had a home: **kills** reuses `system_kill_activity` via the shared
`pvp/_kills.js` (extracted from `pvp/nearby.js` so both readers share one ESI
snapshot), **fw** is a read-only join against `warzone_system_status` (the map
never triggers a CCP refresh), and **sov** (`/sovereignty/map/`, trimmed to the
~2.7k player-held systems plus one bulk name resolve for the ~170 holders) and
**traffic** (`/universe/system_jumps/`) are cached whole in
`universe_overlay_cache` at `MAP_OVERLAY_TTL_MS` (1h). Refresh is **lazy on
read, no cron** — each is a single fetch and the tab is low-traffic, matching
`system_kill_activity` rather than the always-on warzone job.

The tab's 15-minute silent refresh pauses while the browser tab is hidden and
runs once on return if it missed one (`useVisibleInterval`, 0.160.0).

On top of those, **both endpoints cache their whole computed body** via
`cachedPayload(db, key, build, ttlMs)` (`map/_overlays.js`) in the same table —
keys `overview` and `region:<id>`. Without it a warm overview read ~315KB (the
91KB sov blob + ~60KB jumps blob + kill and FW rows) to emit ~17KB, on every
request from every viewer; with it a warm request is one small read and the cost
stops scaling with traffic. `build` may return `{ payload, cacheable: false }` so
a degraded upstream isn't frozen in for the whole TTL. `?refresh=1` (the tab's ⟳
button) bypasses **this** layer only — never the overlay caches beneath it, so a
viewer can't use it to drive ESI traffic. Both bodies echo `window`, a `coverage` block (`{ buckets, hours, from }` on a
summed window, null on the 1h snapshot) and a per-source `refreshedAt`
(`kills`/`traffic`/`sov`) — that's what the tab's data-age chip reads, and why
the cache keys are `overview:<window>` / `region:<id>:<window>`. Two things
deliberately stay outside
the cached body: the region endpoint's `focusSystemId` (request-specific — it
depends on what that caller searched for) and, on the overview, the fact that FW
counts may lag up to an hour (they're slow-moving per-region tallies; the region
view reads `warzone_system_status` for the systems actually on screen).

**Never filter these reads by the full system list.** PostgREST puts `.in()` in
the query string, so all ~5,500 map systems build a ~48KB URL and Cloudflare
rejects anything over 16KB. `getKillActivity(db, null)` and
`getFwStatus(db, null)` read unfiltered on purpose (the kill snapshot narrows
itself by freshness server-side; `warzone_system_status` is only ~163 rows), and
both refuse to build a filter longer than `MAX_IN_FILTER_IDS` (`_constants.js`),
falling back to an unfiltered read rather than a doomed request.

## Schema

Universe Map: `system_activity_history` (hourly per-system kill/jump snapshots
— PK `(system_id, bucket_at)` where `bucket_at` is **ESI's own Last-Modified
truncated to the hour**, which is what makes re-reading a snapshot an idempotent
upsert instead of a double count; ~5.5k rows an hour, pruned to
`MAP_ACTIVITY_RETENTION_MS` (26h) on write. Summed by the
`system_activity_totals(since)` SQL function so Postgres does the grouping and
the Worker reads one row per system, and reshaped per hour by
`activity_series_by_group(since, groups)` — the caller passes
`{ "<key>": [system ids] }` in the RPC's POST body (one group per system for a
region view, one per region's systems for the overview) and gets one row per
(group, hour) back, which is what the side panel's sparklines draw. The
grouping goes to Postgres because the map ranks regions as well as systems and
pulling every hourly row for a top region's ~80 systems back to the Worker to
add up would not fit the subrequest budget. This exists because ESI's kill/jump
endpoints are rolling **last-hour** counts and the two places they were stored
each keep exactly one snapshot — nothing older than an hour existed anywhere).
Since 0.115.0 it is also read by the `hunter_activity(p_system_ids, p_since)` RPC
(`20261027_hunter_activity.sql`: one row per system with `hrs`/`npc`/`ship`/
`pod`/`jumps` arrays ordered by hour — `hrs` is each bucket as an **integer
hour offset from `p_since`**, which the caller puts on the hour, not a
timestamp: 26 timestamp strings per system were ~70% of the response, egress on
every pilot's every jump, and parsing them back measured past the Worker's
~10 ms CPU at 400 systems — `stable`, `set search_path = public`, execute
granted to `service_role` only). Beside it, `system_activity_buckets`
(PK `(bucket_at, feed)`, `feed in ('kills','jumps')`, plus `systems`,
`fetched_at` and ESI's `expires_at`): **which hours each feed actually landed**.
It exists because the two feeds write the same history rows minutes apart, so
a row cannot say whether its zero `npc_kills` means "quiet" or "not read yet",
and because the refresh gate needs ESI's clock rather than ours. Written only by
`recordActivitySnapshot` after a successful history write; pruned with the
history; RLS on, service-role only.
`universe_overlay_cache` (generic `key`→`payload` cache in the
`warzone_cache` shape, holding the two whole-universe ESI documents the Map
tab overlays need — `sov` (sovereignty + resolved holder names) and `jumps`
(ship traffic) — plus the **computed endpoint bodies** under `overview` and
`region:<id>`, the admin SDE drift report under `sde:drift` (24h) and the
Admin → Usage snapshot under `usage:snapshot` (10m). All 1h
TTL bar those two, refreshed lazily on read. Map *geometry* is
bundled, not stored.
