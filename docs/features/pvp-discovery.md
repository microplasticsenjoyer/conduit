# PvP Discovery

> Feature reference, split out of `CONTRIBUTING.md`. The cross-cutting rules it
> relies on (auth tiers, member-data privacy, caching, checking Supabase
> writes, the subrequest budget) are in `CONTRIBUTING.md` and `docs/reference/`.
> **Update this file in the same commit as any change to the feature.**

## Overview

> **Since 0.142.0 PvP Discovery is Hunt's ⚔ Fights inner tab** (beside the
> Hunter as ◎ Ratters) — no menu entry of its own (an `INNER_PAGES` row),
> `?tab=pvp` and every link unchanged. The shell and what a switch carries are
> in `hunt.md`; everything below is unchanged.

- **PvP Discovery** — content finder: enter a home system + jump radius, BFS the
  stargate graph, and rank nearby systems by recent PvP activity. Ship/pod kill
  counts come from ESI's last-hour `/universe/system_kills/` heatmap; ISK
  destroyed and the solo/gang split come from zKillboard over a selectable time
  window (1h–7d). The nearby list also flags capital/supercapital activity and a
  coarse "what's dying here" ship-class composition tag per system. Clicking a
  system opens a killboard drill-down with a per-ship-class breakdown and an
  "active gangs" leaderboard (the alliances/corps doing the most killing in the
  window). The scan + its filters are sharable via the URL query string. A scan
  **loads in two phases** — the table (jumps, ESI kill counts, FW badges, cached
  zKill rows) paints in ~1s, and the zKill-derived columns shimmer in place
  until the fan-out behind them finishes; see the `enrich` param below.

## Tab

| Tab (`?tab=`) | Component | Reached via | Notes |
|---|---|---|---|
| `pvp` | `PvpContentDiscovery.jsx` | PvP menu | home-system + radius scan, loaded in **two phases** (`enrich=0` paints the table, `enrich=1` fills the zKill columns — both on one `AbortController`, merged by `mergeRecent` from `pvpNearby.js`; cells awaiting phase two shimmer, and the `Capitals only` filter is suspended while they do, since it reads data that hasn't arrived); the home system, radius, window and filters round-trip through the URL (`?sys=` deep-links a home system, `&ksys=<id>` deep-links an open killboard drill-down) so a scan is sharable. Time-window dropdown drives the zKill columns (ISK, solo/gang, caps, composition); the results header shows a data-age stamp; per-system killboard drill-down with an active-gangs leaderboard and a Victim column (zKill character links); systems inside an FW warzone get a compact FW/insurgency badge (read from the Warzone tab's cache) |

## Frontend modules

`src/components/pvpNearby.js` — the PvP Discovery tab's two-phase merge:
`mergeRecent` (folds phase two's summaries into the rows phase one drew,
reusing untouched row objects and *keeping* a row phase two didn't report on,
since that's a still-fresh cached row rather than a miss) and `pendingSet`
(which cells shimmer — empty unless phase two is actually in flight, so a
settled "—" never looks like it's still loading).

## URL parameters

- `?sys=<name>` — PvP Discovery home system (deep-links / restores a scan).

**Link preview:** A shared `?sys=` link unfurls with the home system (0.148.0, `functions/_metaPages.js`).

## API

### PvP Discovery
| Route | Methods | Auth | Purpose |
|---|---|---|---|
| `/api/pvp/nearby` | GET | corp+guest | `?sys=<name>&radius=<1-10>&window=<sec>&enrich=<0\|1>`. BFS the stargate graph from the home system, project ESI last-hour kill counts onto the nearby set, and enrich the most active systems with a windowed zKill ISK + solo/gang summary, ISK-gated capital/super counts, and a sampled ship-class composition (every enriched system). Reads the recent-summary cache for *every* nearby system so systems active earlier in a longer window keep their data until it expires. Also annotates systems sitting in an FW warzone with an `fw` badge object (read-only join against `warzone_system_status`). Cache-first (ESI heatmap 1h, zKill summary 20m, keyed per `(system, window)` so each window keeps its own rows). **Two-phase** — see below. |
| `/api/pvp/system` | GET | corp+guest | `?sysId=<id>&window=<sec>`. Per-system killboard drill-down: windowed zKill feed + ESI killmail detail for the recent kills, classified by ship class, plus a `top_attackers` active-gangs leaderboard (alliances/corps by kills participated, with final blows + ISK). Kill rows carry the victim (`victimId`/`victimName`/`victimCorpName`, resolved in the same bulk `/universe/names/` call as the gang labels — pre-feature cache rows just lack the fields and render "—" until the TTL rolls them off). Cached per `(system, window)` 20m — windows don't clobber each other, so flips between recently-viewed windows are cache hits. On zKill failure: serves the stale row if one exists, else a 200 `degraded` payload (never a 502). |
| `/api/pvp/systems` | GET | corp+guest | `?q=<prefix>` type-ahead — up to 10 `{id,name}` matches from the bundled SDE map (no external calls). Powers the home-system autocomplete. |
| `/api/pvp/corpstats` | GET | corp | `?window=<sec>[&refresh=1]`. The Killboard tab's Overview payload for `EVE_CORP_ID`, aggregated by the pure `summarizeCorpPvp` (`pvp/_corpstats.js`) from a bounded page sweep of slim `killmails` rows. **Documented in full in `docs/features/killboard.md`** (windows, buckets, cache TTLs, payload fields) — that file is the single copy. |

**`/api/pvp/nearby` is a two-phase scan**, because the two halves of it differ
in cost by two orders of magnitude. The BFS, the ESI heatmap read, the FW-badge
read and the cached-summary read are in-memory plus three Supabase reads; the
zKill fan-out is up to `ENRICH_CAP` (30) systems at `ENRICH_CONCURRENCY` (4),
and at this corp's traffic the 20-minute `system_pvp_recent` cache is
essentially never warm when someone scans — measured 10.4s in `perf_daily`
against 93ms for `/api/pvp/systems`. So the fan-out was paid on nearly every
scan, with the table waiting behind it. The `enrich` param splits them:

- **`enrich=0`** — everything but the fan-out. **Never makes an upstream call.**
  Echoes `enrichIds` (the ≤30 systems phase two will fetch, so the client can
  shimmer exactly those cells) and `enrichPending` (whether phase two has work
  at all — false on a warm cache or a quiet scan, and the client then skips it).
  `partial` is always false here: nothing has been attempted yet, so a missing
  summary is *pending*, not *unavailable*, and the two must not read alike.
- **`enrich=1`** — the fan-out alone, returning `{ recent, partial }` keyed by
  system ID for the client to merge into the rows already drawn.
- **absent** — both in one response, the original behaviour, kept as the default.

Phase two **re-derives the enrich set server-side** (`selectEnrichIds`, pure +
unit-tested) rather than accepting one from the client: it costs an in-memory
BFS plus the cron-warmed heatmap read, and it stops a client-supplied list from
driving an upstream fan-out. The two phases can therefore disagree if the
heatmap refreshes between them — harmless, because the shimmer is cleared by
phase two *returning*, not by each system being reported on. The FW-badge read
is started before the heatmap read and awaited after (it depends only on the
system IDs), which is a whole round trip off the phase the user now waits on.
Client-side, `mergeRecent`/`pendingSet` live in `src/components/pvpNearby.js`
(React-free, unit-tested) and both phases share one `AbortController`.
`functions/api/pvp/nearbyPhases.test.js` is a deliberate endpoint-level test —
"phase one calls nothing upstream" is a claim about calls that *don't* happen,
which no pure-helper test can make.

For the zKill-backed PvP Discovery views, `window` is clamped to one of `3600 /
14400 / 43200 / 86400 / 604800` seconds (1h / 4h / 12h / 24h / 7d), default
`3600`, via zKillboard's `pastSeconds` modifier (`functions/api/pvp/_zkill.js`,
`clampWindow` / `ALLOWED_WINDOWS`). ESI's ship/pod counts are last-hour only and
unaffected by the window. (The Killboard Overview reads the permanent `killmails`
table instead, so it uses its own `clampCorpWindow` / `CORPSTATS_WINDOWS` in
`_corpstats.js` — 1h up to all time, see `killboard.md` — and is not bound by the 7-day cap.) Shared PvP helpers: `_systems.js`
(SDE-generated adjacency + name/security/region map, `resolveSystem`, `bfs`),
`_zkill.js` (zKill/ESI fetch, `summarizeFeed`, `resolveUniverseNames`
for the active-gangs labels — and every other bulk name lookup in the app —,
window helpers; re-exports `mapPool` from
`../_concurrency.js`. **`resolveUniverseNames` must split a rejected batch,
not give up on it** (0.123.2): ESI answers 404 for the *whole* POST when any
one id in it is invalid — a deleted or biomassed character — and the old
"on any failure return `{}`" turned one such pilot on a kill mail into
"Character 97048783" for every name on the Killboard. A 404 batch is halved
and retried down to the bad id, which is dropped and remembered per isolate;
other failures give up on that batch only; `maxRequests` (default
`NAMES_MAX_REQUESTS`, 12; the cron's kill feed passes 3) bounds the search
against the subrequest cap; batches are chunked at `NAMES_CHUNK` (1000).
corpstats also names linked members from `discord_links` before asking ESI),
`_shipClasses.js` (typeID → class bucket),
`_killmails.js` (`resolveKillmails` — cache-first ESI killmail-detail resolver
over `killmail_cache`; killmails are immutable so rows never go stale, they're
just pruned past the 7d zKill window — `KILLMAIL_RETENTION_MS`, 8 days — by
the warzone cron's `pruneKillmailCache`. Only a trimmed subset (`trimKillmail`)
is stored — the trim keeps each attacker's `character_id`/`corporation_id`/
`alliance_id`/`ship_type_id`/`final_blow` plus the victim + `killmail_time`, so
`/api/pvp/nearby`, `/api/pvp/system` and `/api/pvp/corpstats` all share it and a
kill is fetched from ESI once ever across windows and views. `resolveKillmails`
takes an optional `maxFetch` cap on the number of cache-misses fetched per call
— corpstats uses it to bound cold ESI fan-out while still using every cached
killmail — and an optional shared `budget` (`{ remaining }`) for callers that
resolve in a **loop**, where a per-call cap would just multiply: `/api/pvp/nearby`
passes one `KM_DETAIL_BUDGET` across all ~30 enriched systems, which is what
stops a cold scan fanning out ~240 ESI fetches in a single request), and `_corpstats.js` (`summarizeCorpPvp`, `buildActivityAxis`, `secClassOf`, the
`bucketerForWindow` bucketers, `makeActivity`, `slimToItem`, `prevFromAggregate`,
`clampCorpWindow`/`CORPSTATS_WINDOWS` — the pure Killboard Overview aggregation
and its window set; see `killboard.md`).

## Schema

PvP Discovery caches: `system_kill_activity` (whole-universe ESI last-hour
ship/pod/npc kill counts, 1h TTL; also read by the Map tab's kills overlay via
the shared `pvp/_kills.js`), `system_pvp_recent` (per-system zKill ISK +
solo/gang summary, capital/super counts, and a sampled ship-class `composition`),
`system_pvp_detail` (per-system killboard: class breakdown + recent killmail
sample + `top_attackers` active-gangs leaderboard), and `corp_pvp_stats`
(the Corp Stats dashboard rollup — totals, top pilots, ship-class breakdown,
activity series — one payload per corp/window). These are PK'd on
`(system_id, past_seconds)` / `(corp_id, past_seconds)` so each time window
accumulates its own cache rows — flipping between recently-viewed windows never
refetches. `killmail_cache` (trimmed immutable ESI killmail detail, PK
`killmail_id`, shared by all three PvP endpoints; pruned to 8 days by the
warzone cron).
