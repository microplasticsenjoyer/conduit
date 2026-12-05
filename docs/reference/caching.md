# Caching pattern and TTLs

> Reference, split out of `CONTRIBUTING.md`. `CONTRIBUTING.md` keeps the short
> version of every rule here; this file keeps the detail.

## Caching pattern

Every external API call (ESI, Fuzzwork, zKillboard) goes cache-first through a
Supabase table. The repeated shape:

1. Query Supabase for cached rows.
2. Drop stale rows (`updated_at` older than the TTL constant).
3. Fetch missing/stale data from the external API.
4. Upsert fresh rows back to Supabase.
5. Return the merged result.

Every one of those calls identifies itself with `API_USER_AGENT`
(`functions/api/_constants.js`) — the app's name, the site and a contact email
— so an operator who wants us to back off can ask instead of blocking us. Never
hard-code a User-Agent elsewhere. And never offer a "refresh" that re-asks an
upstream inside the cache window it publishes itself: the Killboard Lookup's
Refresh waits out zKillboard's hour for exactly that reason.

**Shared answers (`_edgeCache.js`, 0.160.0).** A second, response-level layer
for an endpoint whose whole answer is the same for every authorized caller
until its data moves: `edgeCached({ origin, name, params, ttlSec, build,
waitUntil })` keeps the built JSON in isolate memory and in Cloudflare's colo
cache (`caches.default`; the site is on a custom domain, so it is live there).
Authorize first, put the data's **version** in `params` (a new version is a new
key; the TTL is only a ceiling), and return null from `build` for anything not
worth sharing. Keys sit under `/api/__edge/`, which no route serves. Used by
`/api/warzone/map` (see `warzone.md`), `/api/abyssal/appraise` (MutaMarket
answers, which are public: a module for 6 h, including MutaMarket's refusal to
import one) and `/api/abyssal/roll` (Should I roll?'s and the Roll simulator's sample of recent modules
per type for 6 h — a sweep cut short is shown once, never cached). Both read
the type roll statistics, cached 24 h. See `appraise.md`.

TTLs (`functions/api/_constants.js` + a few endpoint-local ones):
item name→typeID = 7 days · forum author's current corp = 1h (`forum/_membership.js`'s `AFFILIATION_TTL_MS`, a per-isolate memo per character, nothing stored; a failed lookup is never kept, only not retried for a minute) · prices = 30 min · LP offers = 24h · market history
= 24h · blueprint recipes = 30 days · industry indices = 1h (the Build Calculator reads ESI's adjusted prices and cost indices in the browser, one read per table per page load kept an hour — too heavy to parse in a Worker) · corp ticker =
30 days · PvP system-kill heatmap = 1h (`SYSTEM_KILLS_TTL_MS`) · PvP per-system
zKill summary/detail = 20 min (`SYSTEM_PVP_DETAIL_TTL_MS`, keyed by
`(system, window)`) · corp PvP dashboard = 20 min (`CORP_PVP_STATS_TTL_MS`,
keyed by `(corp, window)`; 3h for the 90d / 1y / all-time windows,
`CORP_PVP_STATS_LONG_TTL_MS`) · killboard records = 1h
(`KILLBOARD_RECORDS_TTL_MS`, same table under `past_seconds = -1`) · Killboard Lookup summary = 1h
(`KILLBOARD_LOOKUP_TTL_MS`, per `(kind, entity)` in `killboard_lookup_cache` —
zKillboard's own feed is `max-age=3600`; rows are kept 30 days,
`KILLBOARD_LOOKUP_RETENTION_MS`, so a stale copy can be served when no source
answers; a failed fetch is never cached) · doctrine fit pricing rides `price_cache`'s existing
30 min (`PRICE_TTL_MS`) — **no per-fit total is cached, deliberately** ·
doctrine sales ingest = 24h (`SALES_INGEST_TTL_MS`, marker on
`corp_doctrine_meta.sales_ingested_at`) · warzone map layout = 7 days (`WARZONE_LAYOUT_TTL_MS`) ·
Map tab sovereignty + traffic overlays **and the computed
`overview:<window>` / `region:<id>:<window>` payloads** = 1h
(`MAP_OVERLAY_TTL_MS`); the map's hourly activity snapshot is re-read when
ESI's own `Expires` for it has passed plus 60s (6 min for a request-path
reader) (`refreshDue`, 0.115.0 — a new
hour lands within a tick of publishing, where the old fixed 50 min
`MAP_ACTIVITY_REFRESH_MS` could leave it ~50 min late; that constant is now the
fallback with no `Expires` or no markers, still deliberately shorter than ESI's
publishing hour so a bucket is never skipped, safe because the bucket key
dedupes), never twice within 4 min, and is kept 26h
(`MAP_ACTIVITY_RETENTION_MS`, markers included) · Hunter tab: no cache of its
own — the sov blob and Thera snapshot are memoised per isolate (60 / 5 min) and
the client stays out of `apiCache` · Jump Planner: `/api/jump/activity`'s body
memoised per isolate 5 min (`ACTIVITY_TTL_MS`), no table of its own; the
client re-reads it after 15 min away and stays out of `apiCache` (a spot write
would evict it); the cyno spots are live, uncached; `/api/jump/lancers` is
memoised 5 min (`LANCERS_TTL_MS`) and re-read with the activity, its table
pruned at 30 days (`LANCER_RETENTION_MS`) by the hourly Lancer watch itself,
once a day ·
warzone live status/insurgency = 15 min (`WARZONE_STATUS_TTL_MS`) ·
EVE-Scout Thera/Turnur signatures = 5 min (`EVESCOUT_TTL_MS`, the
`evescout:snapshot` row in `universe_overlay_cache`) — **not a number we chose**:
upstream serves `Cache-Control: public, max-age=300`, so polling faster returns
identical bytes. Announced signature IDs are remembered 48h
(`EVESCOUT_NOTIFY_RETENTION_MS`, double the longest possible hole lifetime, so an
upstream blip that briefly drops a row can't re-announce it) ·
Admin → Usage snapshot = 10 min (`usage:snapshot` in `universe_overlay_cache`) ·
Admin → Outflow summary = 10 min (`outflow:summary:<window>`), and its four
ingest passes are TTL-gated at `OUTFLOW_JOURNAL_TTL_MS`/`OUTFLOW_CONTAINERS_TTL_MS`/
`OUTFLOW_ROLES_TTL_MS`/`OUTFLOW_ASSETS_TTL_MS`, **24h each** since 0.117.1 (were
1h/1h/6h/6h) — inside ESI's seven-day container-log window with room for a
missed day or two.
Per-character polling = 24h (`CHARACTER_POLL_TTL_MS`, 0.117.1 — was 30 min; the stalest-first
marker on `eve_character_token.last_polled_at`); structure names = 7 days
(`LOCATION_STRUCTURE_TTL_MS`) and a **refused** structure 24h
(`LOCATION_DENIED_TTL_MS`, re-probed sooner because docking rights change),
while station and system names in `location_name_cache` never expire (the
`type_id_cache` rule). Net-worth history is kept two years
(`NETWORTH_RETENTION_MS`), pruned by the warzone cron — as are Fleet Comp
sheets, 60 days after both creation and form-up (`FLEET_COMP_RETENTION_MS`), and
theory comps a year after their last edit (`THEORY_COMP_RETENTION_MS`), both in
one statement, once a day on the tick that writes `usage_history`; the other three member
tables are replaced in place by each poll and bounded by what the member owns.
Admin → Health is **deliberately uncached** — it is opened because something
looks wrong, and a cached health check reports fine after it stopped being fine;
its timing rollup (`perf_daily`) is read over `PERF_WINDOW_DAYS` (7) for load
times and over `PAGES_WINDOW_DAYS` (30, the whole retention window) for the
Pages view (0.164.0), and kept `PERF_RETENTION_MS` (30d).
`type_id_cache` rows never expire (EVE type IDs are immutable), and
`killmail_cache` rows are immutable too — never stale, just pruned past
`KILLMAIL_RETENTION_MS` (8 days, one day past the largest zKill window) by the
warzone cron, which also prunes saved appraisals past `APPRAISAL_RETENTION_MS`
(1 year). Live data
(SRP, doctrines, doctrine sales, fund ledger, income, projects, Discord links)
is **not** cached.

**Under every server-side ESI read: `_esi.js`'s isolate cache (0.158.0).**
`esiRequest` keeps an anonymous GET's 200 per isolate until ESI's own
`Expires` (no subrequest on a hit) and then revalidates it with its `ETag`
(`If-None-Match`; a 304 replays the body). It holds at most 300 entries, 1MB
per body and 8M characters in all, least recently used out first. It is a
layer beneath the Supabase cache-first pattern, not a replacement: tables
still hold what must survive an isolate. Authenticated answers are never kept,
and the corp gate (`getCharacterInfo`), the suspension check
(`confirmCluster`) and the Discord membership refresh pass `cache: false`, so
their freshness bounds are unchanged. Detail: `backend-helpers.md`.
