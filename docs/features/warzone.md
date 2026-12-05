# Warzone

> Feature reference, split out of `CONTRIBUTING.md`. The cross-cutting rules it
> relies on (auth tiers, member-data privacy, caching, checking Supabase
> writes, the subrequest budget) are in `CONTRIBUTING.md` and `docs/reference/`.
> **Update this file in the same commit as any change to the feature.**

## Tab

| Tab (`?tab=`) | Component | Reached via | Notes |
|---|---|---|---|
| `warzone` | `Warzone.jsx` | PvP menu | FW warzone map for **either** warzone (Amarr/Minmatar or Caldari/Gallente), picked by a segmented toggle in the page header (`<PageActions>`, 0.161.0) (`?wz=<key>`, default `amarr-minmatar`): SVG territory polygons tinted by occupier + jump lines + per-system rings (contested %, insurgency corruption/suppression), FOB markers, pan/zoom. A **jump-to-system search** sits in the map's top-right corner (opposite the zoom/reset controls) — type a name, pick it, and the map recentres + zooms to it. Click a system → side panel (owner/occupier, contested + 15m/1h/24h deltas, advantage, corruption/suppression bars + stage pips + trend sparklines, connections); the idle side panel shows a **Recent movers** list (systems whose contested/corruption/suppression shifted most over a chosen 15m/1h/24h horizon) plus a legend. `?wz=<key>` deep-links the warzone and `?wsys=<name>` a selection (and recentres the map on it) — a `?wsys=` naming a system in the other warzone switches to it once before giving up. Each warzone is its own coordinate space, so the map is keyed on `data.warzone` and remounts (resetting the viewport) on a switch. Faction-shaped rendering is driven off the pair the API echoes, via `src/components/warzoneFactions.js`. Data: CCP Frontlines endpoints (NOT ESI — corruption/suppression only exist there) |

## Frontend modules

`src/components/warzoneFactions.js` — `facKey` (faction ID → the `min`/`ama`/
`cal`/`gal`/`neutral` suffix the Warzone map's CSS-module class families are
built from), `factionName`, `summarizeHoldings` and `empireAdvantage`. Adding a
warzone means adding a colour set per key in `Warzone.module.css`, not new
branching (the Map tab's FW overlay reuses the same `facKey`).

`src/lib/visiblePoll.js` — `useVisibleInterval`, the tab's 5-minute silent
refresh that pauses in a hidden browser tab (0.160.0).

## URL parameters

- `?wz=<key>` — Warzone selected warzone (`amarr-minmatar` / `caldari-gallente`).

- `?wsys=<name>` — Warzone selected system (deep-links a selection + recentres
  the map on it).

**Link preview:** A shared `?wsys=` link unfurls with the system's owner/occupier, contested % and insurgency; `?wz=` alone with the zone (0.148.0, `functions/_metaPages.js`). Since 0.174.0 a `?wsys=` card with a fresh row pictures the holder's militia corp logo (the occupier, else the owner — `MILITIA_CORP_OF_FACTION`, from `LP_CORPS`); the zone alone, or a stale/missing row, keeps the site logo.

## API

### Warzone
| Route | Methods | Auth | Purpose |
|---|---|---|---|
| `/api/warzone/map` | GET | corp+guest | `?wz=<warzone>` (allowlisted by `resolveWarzone`, default `amarr-minmatar`). One-shot Warzone-tab payload: the selected warzone's map layout (coords, territory polygons, jump lines, from CCP's static `staticdata/warzone/<key>.json`) merged with live FW status + insurgency overlay and 15m/1h/24h deltas from `warzone_history`. Echoes `warzone`/`warzoneLabel`/`factions`/`warzones` so the client renders the toggle without duplicating the registry. Cache-first (layout 7d per warzone, live 15m); each fresh live refresh appends history snapshots. `&summary=1` (Home's tiles) answers only `warzone`/`warzoneLabel`/`factions`/`stale`/`statusUpdatedAt`/`generatedAt`, `summary: true`, `baseline24h` and `systems: [{ id, live: { ownerFactionId, occupierFactionId, contested, insurgency: { campaignId } \| null }, occupier24h? }]` — no geometry, campaigns or deltas. `occupier24h` (0.161.0, `getOccupierBaseline`) is who held the system at the `warzone_history` snapshot nearest 24h ago (within 2h): two bounded reads — the snapshot instant, then that instant's rows for these systems — so nothing can truncate. Left out with no baseline (`baseline24h: false`), never guessed. **Shared build** (0.160.0): see below. |
| `/api/warzone/history` | GET | corp+guest | `?sysId=<id>&span=<3600\|86400\|604800>`. Per-system snapshot series (contested/corruption/suppression) for the panel's trend sparklines. Read-only, never fetches upstream. |

Data source is CCP's **undocumented but public** Frontlines JSON
(`eveonline.com/api/warzone/status`, `/api/warzone/insurgency`, plus the static
layout above) — the only public source of insurgency corruption/suppression
(ESI has none of it). All parsing is defensive and every fetch degrades to the
last cached payload (`functions/api/warzone/_data.js`). The deltas/trends are
computed from our own `warzone_history` snapshots since CCP only serves current
values — a Cloudflare Cron trigger (`worker/index.js` →
`functions/api/warzone/_cron.js`, every 5 minutes, real refresh ~every 15 via
the status TTL) keeps them accumulating around the clock, so the 15m/1h/24h
stats are populated even when nobody has the tab open.

**Only the layout is warzone-scoped.** `/api/warzone/status` and
`/api/warzone/insurgency` are *global* — they carry every FW system in the game
(~160) and every active campaign — so `warzone_system_status` has always held
both warzones and adding one costs no extra upstream call, no new table and no
TTL change. The warzone registry lives in `functions/api/warzone/_warzones.js`
(`WARZONES` / `WARZONE_LIST` / `DEFAULT_WARZONE` / `resolveWarzone`, pure +
unit-tested); CCP serves no index of layout slugs, so the two in that file are
the set. `resolveWarzone` is a **strict allowlist** because its result is
interpolated straight into the CCP layout URL. Layout cache rows are namespaced
`layout:<key>`, so every zone's layout coexists in `warzone_cache`.
History snapshotting is deliberately zone-**in**dependent: `trackedSystemIds(db)`
returns the union of every warzone's system IDs (memoized per isolate) and both
`map.js` and `_cron.js` feed it in, so whichever map a member has open never
decides which systems accumulate `warzone_history`.

**Shared build (0.160.0).** Everything `/api/warzone/map` answers is CCP's
public data and identical for every authorized caller until the next status
refresh, so after the auth check it runs `refreshStatusIfStale` first and uses
its newest-row timestamp as a version: the built body is shared through
`_edgeCache.js` (isolate memory, then the colo cache) under
`(wz, version, stale, summary)` for at most 5 minutes (`SHARED_TTL_SEC`, the
ceiling on how far the delta baselines can drift). A request between refreshes
costs the auth check plus that one-row read. No data yet (no version) means a
plain build, never shared. `getLayout` also keeps each layout in isolate memory
for 6 hours (`LAYOUT_MEMO_MS`) under its 7-day table TTL. The tab's 5-minute
silent refresh pauses while the browser tab is hidden and catches up on return
(`src/lib/visiblePoll.js`).

## Schema

Warzone: `warzone_cache` (raw CCP Frontlines payloads — layout 7d, insurgency
campaigns 15m), `warzone_system_status` (merged per-system FW status +
insurgency overlay for every FW system, 15m TTL; also read by `/api/pvp/nearby`
for the FW badge), `warzone_history` (append-only per-system snapshots powering
the 15m/1h/24h deltas + trend sparklines; pruned to 8 days on refresh —
sparklines span ≤7d, and the always-on cron makes retention the thing that
bounds table size on the free Supabase tier).
