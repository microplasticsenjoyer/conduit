# Shared backend helpers

> Reference, split out of `CONTRIBUTING.md`. `CONTRIBUTING.md` keeps the short
> version of every rule here; this file keeps the detail.

### Shared backend helpers (`functions/api/`)
`_esi.js` (0.158.0) — **the one way the Worker calls ESI.** `esiRequest(path,
{ method, token, body, headers, timeout, signal, cache, cf })` takes an ESI path
or full ESI URL (adds `datasource=tranquility`), resolves to a plain `Response`
like `fetch`, and adds: the `API_USER_AGENT` User-Agent (forced, over any
caller's); ESI's **error limit** — every answer's `X-ESI-Error-Limit-Remain` /
`-Reset` is read, and at `ERROR_LIMIT_FLOOR` (10) or after a real 420 it stops
calling until the window resets, answering with a **local 420**
(`x-esi-local-backoff: 1`, no subrequest) that callers treat as any failure;
**429** handed back, never retried by default (a retry is a second subrequest
the caller's `makeBudget` never counted; `retry429: true` opts into one retry
when `Retry-After` ≤ 3s); and a per-isolate **anonymous-GET cache** (≤300
entries, ≤1MB per body, ≤8M characters in all, LRU): a 200 with
`Expires` is replayed until then with no subrequest, and one with an `ETag` is
revalidated with `If-None-Match` (a 304 replays the body). A `token` or an
`Authorization` header turns caching off; `cache: false` opts out, and the
corp gate, `confirmCluster` and the Discord membership refresh always pass it. `esiJson`
wraps it for the cron fetchers: throws an Error with `.status` (504 for a
timeout/transport failure). State is per isolate; `_resetEsiState()` is the
test hook (a test that stubs an answer with `Expires` must call it between
tests). The browser's own ESI reads (`src/lib/esiUi.js` etc.) don't use it, and
`appraise.js` still has its own `/universe/ids/` call.
`_edgeCache.js` (0.160.0) — `edgeCached(...)` shares one built JSON answer
between callers (isolate memory, then `caches.default`), keyed by
`edgeCacheKey(origin, name, params)` with params sorted; see `caching.md`'s
"Shared answers". Only after the caller's auth check, only for an answer every
authorized caller may see whole, with the data's version in `params`.
`_resetEdgeMemo()` is the test hook.
`_server_status.js` (0.161.0) — Tranquility's status for Home: pure
`liveFromStatus` (ESI `/status/` → `{ players, startTime, vip }` or null —
never 0 for "no answer") and `summarizePlayerHistory` (≤7 days of hourly
rows on a fixed axis, null for an unread hour, with peak/low); I/O
`readServerStatus`, `recordServerPlayers(db)` (the map cron's reading, via the
`record_server_players` RPC) and `readPlayerHistory(db)`.
`_auth.js` (SSO + leader gate + guest gate), `_mains.js` (the alt→main identity
layer — `loadMainMap`/`foldToMain`/`foldFn`/`foldIdFn`/`clusterFrom`/
`characterCluster`, plus the pure `planMainChange` behind Make main and
`mainOf` behind the SRP "alt of X" label; see "Member-data privacy" and "Alt→main folding" in CONTRIBUTING.md for the fail-open vs.
fail-closed asymmetry that is the most important thing in the file),
`_budget.js` (`makeBudget` — the per-invocation subrequest counter, lifted out
of `outflow/_cron.js` in 0.105.0 so the two jobs sharing the outflow tick share
one counter; `take(n)` is a **refusal, not a clamp**, so a pass declines to
start rather than truncating halfway), `_supabase.js` (client factories, plus
`isMissingColumn` (0.111.0) — Postgres' 42703 / PostgREST's PGRST204 —,
`isMissingTable` (0.112.0 — PGRST205 / 42P01, a whole table an unapplied
migration never created; Fleet Comp answers it with a 503 saying so),
`isMissingFunction` (0.115.0 — PGRST202, or a 42883 whose message names a
*function*: the same code is "operator does not exist" inside a function body,
which is a bug to surface, not a missing migration; the Hunter endpoint's 503)
and
`selectWithFallback(read, fullCols, baseCols)`, which runs a read with a
newly-added column and retries without it on exactly that error, echoing
`fellBack`; used by the character sweep (`readSweepRows`), `/api/characters`
(`readClusterTokens`) and the net-worth reads, so an unapplied migration costs
the new figure, not the feature; and `rpcText(env, name, args)` (0.119.0),
an RPC whose body comes back as **text, never parsed** — the request
supabase-js sends for a service client, one subrequest, with an error body
parsed into the same `{ code, message }` shape so `isMissingFunction` reads it
— for an answer an endpoint sends straight on to the browser
(`/api/jump/activity`); anything the Worker reads field by field stays on
`db.rpc()`),
`_constants.js` (cache TTLs + `MAX_IN_FILTER_IDS` / `MAX_IN_FILTER_NAMES`, the
caps past which a Supabase `.in()` filter would build a URL too long to send),
`_in_chunks.js` (`selectInChunks(values, size, build)` — runs a filtered read
in `.in()`-sized chunks and merges the rows, keeping partial rows plus the
first error; use it instead of hand-rolling the loop), `_parser.js`
(`parseItemList`, merges in a `Map` so pasted names can't hit prototype keys), `_rate_limit.js`
(fixed-window limiter, Supabase-backed; one counter per `(bucket, ip)` — every
rate-limited endpoint passes its own `bucket` name so endpoints never share or
clobber each other's budgets/windows; the increment runs through the atomic
`increment_rate_limit` Postgres RPC (`20260722_rate_limit_rpc.sql`) — one
round-trip, no read-then-write race, fails open on a limiter blip), `_slug.js` (slug generator), `_stations.js`
(trading hubs), `_volumes.js` (typeID → volume, cached), `_discord.js` (Discord
REST helpers), `_discord_sync.js` (role + nickname sync engine — see Discord
integration above), `_discord_cron.js` (`runDiscordSyncSweep` + the pure
`selectSyncBatch` — the rolling ~24h background role-sync sweep dispatched from
`worker/index.js`; also TTL-gated corp-title refresh via the stored Director
token), `_eve_token.js` (`refreshEveToken` / `getStoredDirectorToken` /
`parseTokenResponse` — server-side EVE PKCE token refresh, no secret, for the
stored Director service token; plus the shared error note's helpers `noteTag` /
`shouldClearNote` / `clearDirectorNote` / `DIRECTOR_403_NOTE`),
`_access_token_cache.js` (0.161.1 — reuse of a stored access token: a
successful refresh in `getStoredDirectorToken` / `getStoredCharacterToken`
also stores `access_token`, `access_expires_at` and `access_token_for`, a
SHA-256 fingerprint of the refresh token minted with it; a later call reuses it
with no lock, EVE call or write while it has ≥10 min left
(`REUSE_MARGIN_MS`) and the fingerprint still matches the row's
`refresh_token`, so a new grant retires it at once. Before
`20261122_cached_access_tokens.sql` is applied, reads and writes fall back to
the old columns, remembered per isolate, and every call refreshes as before),
`_corp_info.js` (corp ticker lookup, cached),
`_prices.js` (`getPrices`/`fuzzworkPrices` — Fuzzwork market prices cache-first
against `price_cache`, lifted out of `appraise.js` so the killboard can reuse
them; + `valueKillmail` — values a killmail's fit from a price map into
total/fitted ISK, unit-tested), `_militias.js`
(FW faction table), `_type_names.js` (typeID → name resolver: cache-first
against `item_cache`, bulk ESI `/universe/names/` fallback, write-back; shared by
the LP store and the PvP killboard), `_audit.js` (`recordAudit` — best-effort
append to `admin_audit_log`), `_upstream.js` (`isDowntimeBlip` / `isTransientUpstream` / `isEveDowntime` — whether an ESI failure in a self-retrying cron is just daily downtime and should skip its `ERROR` row), `_error_log.js` (`recordServerError` — best-effort,
per-isolate-throttled `ERROR` rows into `admin_audit_log`; called from
`worker/index.js` and the cron), `_activity_history.js` (the Map tab's hourly
kill/jump history: `esiSnapshot` (fetch + Last-Modified), the pure
`bucketFromHeader`/`isStale`, `recordActivitySnapshot` (dedupes by `system_id`
before writing — a batch naming one conflict target twice fails *whole* with
21000, served as a 500 — then **sorts by `system_id`**, which is not tidying:
`runMapActivitySnapshot` writes this table from two callers under one
`Promise.all` (kills columns and `ship_jumps`) hitting the *same*
`(system_id, bucket_at)` rows, and ESI orders the two feeds differently, so
unsorted batches took row locks in opposite orders and deadlocked — 40P01,
observed in production 2026-08-20. One lock order makes that impossible rather
than retryable. It also reads the error off the response rather than expecting
a throw, and retries a failed chunk once, which is free to do because the
`(system_id, bucket_at)` key makes the write idempotent; since 0.115.0 it takes
an optional `{ feed, fetchedAt, expires }` and upserts that feed's
`system_activity_buckets` marker **only after every history chunk landed** — a
marker is the claim "this hour's kills are in", so a partial write must not
make it — and the callers withhold it too when their own snapshot write failed,
`system_kill_activity` for the kills and the jumps blob for traffic, since a
marker shuts the gate for an hour), the freshness gate `refreshDue` (pure: never sooner than
`ACTIVITY_MIN_REFETCH_MS` (4 min) after the last fetch; with ESI's `Expires`
known, refetch at `Expires + ACTIVITY_EXPIRES_GRACE_MS` (60s) for the cron and
`Expires + ACTIVITY_REQUEST_GRACE_MS` (6 min) for request-path readers
(`getKillActivity`, `getTraffic`, the Map's windowed refresh — `feedDue`'s
`opts.graceMs`), so the hourly refresh is the cron's and a PvP scan only pays
for it when the cron is behind — trusting it up
to 90 minutes, since a fixed backstop would waste a fetch at minute 50 of every
hour; with none, the old 50-minute `MAP_ACTIVITY_REFRESH_MS`; the min gap is
measured from the last *successful* marker, so the callers also floor it on
their snapshot's own age — `system_kill_activity.updated_at`, the jumps blob's
`updated_at` — or a run whose writes failed would be retried by every caller)
plus
`readFeedMarker`/`feedDue`/`readFeedMarkers`/`httpDateIso` — every marker read
reports `unavailable` on a missing table so callers **fall back to the old
gate**, which is what keeps an unapplied migration from turning the cron into
an ESI call every tick — `pruneActivityHistory` (prunes the markers too),
`getActivityTotals` and `fetchActivitySeries` (per-group hourly series for the
side panel's sparklines, via the `activity_series_by_group` RPC) — shared
rather than map-local because the *writer* is
whichever caller refreshes the ESI snapshot, including PvP Discovery's
`pvp/_kills.js`), `_guest.js` (pure guest-access date math:
`isAccessActive`, `computeAccessUntil` — plus, since 0.108.0, the add-on
registry `GUEST_FEATURES`/`GUEST_FEATURE_KEYS` and
`normalizeGuestFeatures`/`hasGuestFeature`/`guestEntitled`/`guestAdmits`, the
admission table `verifyEveAuth` and the character sweep both lean on; adding an
add-on is a key here, the same key in `src/lib/guestFeatures.js`, and a
`guestFeature` opt-in on every endpoint it opens), `_concurrency.js` (`mapPool` —
bounded-concurrency map used by the I/O-heavy fan-outs, including the LP store's
ESI category lookups and the PvP/corp-stats zKill fan-outs). Feature-local:
`lp/_corps.js`
(`LP_CORPS` registry + cross-faction filter), `lp/_blueprints.js` (BPC recipe
resolver — an expired recipe is kept as the answer until a refetch replaces
it, and missing recipes are fetched before stale ones), `lp/_offers.js`
(`usablePrice`/`toBuiltOffer`/`priceOffer` — the pure pricing rules, where a
0 price means unknown — plus `getOffers`/`getPrices`, which fall back to the
cached copy when ESI/Fuzzwork fail), `projects/_alts.js` (alt→main mapping),
`srp/_kill.js` (`parseKillId`/`zkillUrl` — the kill ID is the only part of a
pasted link ever used, and the link is always rebuilt from it — plus
`resolveKill`/`resolveShipName`, the one kill lookup shared by the submit and
`/api/srp/preview`), `srp/_owner.js`
(`resolveLossOwner` — whose loss a submission is: self, a filed alt, or a
vouched-for character), `srp/_period.js`
(`monthStartMs`/`normalizeFleetDate` — what a fleet's date means, op vs month;
mirrored client-side in `src/components/srpPicker.js` — plus `roundupMonths`),
`srp/_op.js` (0.128.0 — a scheduled op's SRP fleet: `opWindow`, `opTally`,
`expandSignups`, `opForLoss`, `srpFleetRowForComp`; pure) and `srp/_opStore.js`
(its best-effort I/O, also called by Fleet Comp: create / sync / delete-if-empty
through the `srp_delete_fleet_if_empty` RPC, `loadOpForFleet`, `loadOpFleets`), `fund/_helpers.js`
(earning-cap / rate-schedule constants + the three-way `resolveCharacterByName`, which
distinguishes "no such pilot" from "ESI is down" — reporting both as a 404 told
directors a real corpmate didn't exist), `fund/_rollup.js` (**pure, no I/O** —
`roundIsk`, `balancesAsOf`, `capCheck` (the one copy of the balance check shared by
the insert and edit paths: rejects a negative balance, and returns a `warning`
past the 30B earning cap rather than refusing), `rollupLedger`,
`computeInterestRun`, `interestMonthStatus`, the rate rules (`interestRuleFor`,
`bracketInterest`, `interestBases`, `changedHandsRows`, `interestFor`,
`effectivePct`), `selectPayable` (a partial run's payees, intersected with the
server's own list), plus guarded month arithmetic. It is
JS rather than a Postgres RPC on purpose: the rollup *is* the correctness-critical
logic on the tab and an RPC is invisible to `npm test`, and an unapplied migration
degrades silently here, so an RPC that didn't exist yet would take the whole tab
down. Escalation trigger is in the file header — past ~20k ledger rows, swap the
sweep for an RPC, whose contract this module's shape already is), `pvp/_systems.js` (SDE-generated stargate adjacency +
system map, `resolveSystem`/`bfs`), `pvp/_zkill.js` (zKill/ESI fetch + window
helpers + `resolveUniverseNames`), `pvp/_shipClasses.js` (typeID → ship-class
bucket via `classifyShip`; also `typeIdsForClass`/`allShipTypeIds` — the inverse,
for the killboard feed's ship-class filter), `pvp/_killmails.js` (immutable-killmail cache resolver + `trimKillmail`
for the ephemeral cache and `trimForBoard` — the richer trim that keeps the fit
for the killboard — see `docs/features/pvp-discovery.md`), `pvp/_corpstats.js` (`summarizeCorpPvp` +
`buildActivityAxis`/`secClassOf`, the `bucketerForWindow` bucketers, `makeActivity`,
`slimToItem`, `prevFromAggregate`),
`killboard/_rows.js` (`pageSweep` — the bounded `.range()` sweep to reuse for any
`killmails` read that can pass 1000 rows — and `readSlimRows`),
`killboard/_records.js` (`computeRecords`, `killStreaks`, `rankMatches`),
`killboard/_pilot.js` (`summarizePilot`, `leaderboardRank`),
`killboard/_sources.js` (the Lookup's two killboard sources behind one
normalized mail — `fetchWithFallback`, `normalizeMail`, `mergeNewest`,
`SOURCE_ORDER`; reuse it for anything else that needs a stranger's recent
killmails) and `killboard/_lookup.js` (`summarizeEntity`, `intelFlags`, `buildFits` /
`fitSamples`, `weeklyActivity`),
`killboard/_ingest.js` (`fetchCorpKillmails` + `ingestKillmails` — ESI corp-feed
pull + valued upsert into `killmails`, shared by cron and backfill),
`killboard/_cron.js` (`runKillboardIngest`), `characters/_capabilities.js` (the
per-character grant vocabulary — deliberately **its own**, not
`admin/_capabilities.js`'s; whole-token matching, with the 0.104.0 substring bug
re-pinned as a test; `OPTIONAL_CAPABILITIES` names `corp_funds`, the opt-in
corp wallet), `characters/_gate.js` (`memberDataGate`/`narrowCluster` —
the members-only gate), `characters/_release.js` (`releaseCharacter`/
`purgeCaptured`/`altsOf` — grant first, then unfile, then purge; shared by the
member's Remove and leadership's Unfile, and it only ever deletes), `characters/_token.js` (`getStoredCharacterToken` +
the pure `isRevocation`), `characters/_assets.js` (`resolveRoot`/
`aggregateAssets` — the container-chain walk and the aggregation key, pure),
`characters/_networth.js` (`valueRow`/`valueAssets`/`summarizeOrders`/
`buildSnapshot`/`combineSnapshots` + `NETWORTH_EXCLUSIONS`, pure; since 0.111.0
`PLEX_TYPE_ID`/`valuePlex` (null, never 0, when PLEX has no price — an entered
vault is then one unpriced item), `corpWalletSkipReason` (`unknown` / `npc` /
**`home`** — the main corp's wallet is never read through a member's grant: it
is the corp's money, and Admin → Outflow's to audit), `dedupeCorpWallets` and
`NETWORTH_EXTRA_COLUMNS`; `buildSnapshot` always emits the four new keys,
null when absent, because an upsert leaves an omitted key at its old value),
`characters/_locations.js` (`classifyLocation`/`cacheIsFresh`/
`resolveLocations`), `characters/_esi.js` (the five per-character feeds, plus
`fetchCorpWalletBalance`/`sumCorpDivisions` for the opt-in corp wallet),
`characters/_ingest.js` (`pollCharacter` + the four upsert-then-delete passes;
since 0.111.0 `readCorpWallet` and `writeSnapshot`. A corp-wallet read that
**fails** (timeout, 5xx, budget) holds back the day's snapshot exactly like an
incomplete assets pass — writing the row would drop the whole corp balance out
of the total on a day nothing happened — while a 403 (`noRole`) and a skip are
settled answers that do not. It runs **first**, then wallet and orders, and
the asset pass — the one feed whose cost is unbounded up front — **last**, so a
budget refusal of a cheap feed lands before the hangar has been paid for. The PLEX price rides the asset pass's
`getPrices` call (`extraTypeIds`), is looked up only when the row will be
written, and a lookup that did not **run** (refused, thrown) holds the row back
too — only one that ran and found nothing makes the vault unpriced, and an
unpriced vault alone writes no row. Any net-worth feed the budget refuses —
including an asset page or the asset price lookup, which `ingestAssets` reports
as `budgetShort` rather than `capped` and writes nothing for — ends the poll as
`budgetShort` (see the sweep's `starved`).
`_ingest.test.js` is endpoint-level with ESI and Supabase stubbed, because
"the home corp's wallet is never fetched" is a claim about a call not made),
`characters/_cron.js` (`runCharacterSweep` + the pure `selectPollBatch`/
`shouldStamp` — the rotation guard — and, since 0.111.0, `starvedOutcome`,
`wasStarved`/`STARVED_MARKER` and `readSweepRows`), `industry/_build.js`
(`applyMaterialEfficiency`/`buildCost`/`jobFee`/`marginOf`/`buildJob`, pure —
and the four places it deliberately under-claims), `industry/_pool.js`
(`toPoolRow`/`groupPool`/`POOL_FIELDS` — the shared-blueprint privacy contract,
built by naming fields rather than deleting them), `inventory/_typeIds.js`
(`resolveTypeIds` — cache-first name→typeID, chunked at 200 names per `.in()`
because item names are ~25 bytes and `MAX_IN_FILTER_IDS` was sized for numeric
IDs), `inventory/_priceFit.js` (`normalizeFitRequest`/`sumFits` — the pure
validation + summation behind `price-fit`, unit-tested; an unpriced item counts
as `missing` rather than folding into the total as zero, because someone
contracts at that number), `inventory/_sales.js` (`recordFinishedContracts` +
the server-side `normalizeTitle` mirror), `inventory/_cron.js`
(`runDoctrineSalesIngest` + the pure `salesIngestDue`), `warzone/_warzones.js` (the
`WARZONES` registry + the allowlisting `resolveWarzone`), `thera/_match.js`
(`enrichSignature`/`matchesRule`/`selectNotifications`/`formatAlert` — the pure
EVE-Scout watch logic), `thera/_evescout.js` (upstream fetch + the shared
snapshot row), `thera/_helpers.js` (`validateWatch`/`serializeWatch`),
`thera/_cron.js` (`runEveScoutWatch`), `pvp/_kills.js`
(`getKillActivity`/`refreshKillActivity` — the shared whole-universe ESI kill
heatmap, read by PvP Discovery, the Map tab *and* the Hunter tab; since 0.115.0
its refresh is gated by the `kills` marker, and its read keeps the newest
complete snapshot — `killsReadCutoff`, anchored on the marker's `fetchedAt`
rather than "now − 1h", which a late ESI hour turned into a minute of zero
kills everywhere), `hunter/_graph.js` (`bfsTree` —
distance **and parent** per system with `truncated`, deliberately not
`pvp/_systems.js`'s `bfs`, for `wh/_route.js`'s reasons (`jumpsToHubs`, the
Hunter's nearest Thera exits): that one keeps no
predecessors and truncates mid-level; `clampHunterRadius`), `hunter/_assemble.js`
(see `docs/features/hunter.md` → API), `hunter/_shared.js` (0.116.0 — the reads and
response blocks the nearby and region endpoints share; see the Hunter API
section), `hunter/_region.js` (0.116.0 — `resolveHunterRegion` (a region by
name/ID, or a system → its region with `focusSystemId`), `regionSpace`,
`regionList`, pure), `hunter/_memo.js` (`memo(key, ttlMs, fn)` — a
per-isolate memo that serves only a **settled** value for the TTL; a read in
flight is shared, but a joiner waits at most `JOIN_MS` (4s) and then reads for
itself, because a cancelled request's fetch never settles and storing that
promise hung every later request on the isolate; rejections are evicted;
`forget(key)` drops one key early),
`hunter/_sov.js` (`cachedSovereignty` — that memo over the sov blob, shared by
the Hunter endpoints), `map/_universe.js`
(SDE-generated map geometry + `resolveRegion`), `map/_overlays.js`
(`getSovereignty`/`getTraffic`/`getFwStatus`/`getActivityOverlays`, plus since
0.115.0 `refreshTraffic` (the cron's marker-gated jumps refresh, which never
reads the ~60KB blob) and `readSovereignty` (the cached blob with a `fresh`
flag, no ESI call — the Hunter endpoint's read) — the last
resolves kills+traffic for a window from either ESI's snapshot or the summed
history), `map/_cron.js` (`runMapActivitySnapshot`), `map/_helpers.js`
(`summarizeRegion`/`regionEdges`/`boundsOf`/`secClass`/`decodeParam`/`clampMapWindow`
plus `topNodeIds`/`alignActivitySeries` — which nodes are worth carrying hourly
history for and how the ragged SQL rows are zero-filled onto one bucket axis,
pure +
unit-tested — `decodeParam` because Pages Functions hands dynamic path segments
over **undecoded**, so `/api/map/region/The%20Citadel` never resolved),
`health/_perf.js` (`aggregateSamples`/`normalizeKey`/`percentileFromBuckets`/
`summarizePerf`/`dailySeries` + `BUCKET_BOUNDS` — the beacon's validation and
the Health panel's statistics; `percentileFromBuckets` returns `{ ms, over }`
rather than a bare number, because the open-ended top bucket genuinely doesn't
know where in the tail a sample landed and printing one would claim it does),
`admin/_health.js` (`JOBS`/`jobStatus`/`buildJobReport`/`summarizeErrors`/
`buildHealthWarnings`/`overallLevel` — the site-health judging, pure +
unit-tested; `never` is kept distinct from `stale` because an unconfigured job
and a stopped one have different fixes),
`outflow/_score.js`
(**pure** — `bucketOf`/`scoreJournalRow` (row-local, at ingest) plus
`percentileOf`/`magnitudePoints`/`roleProximity`/`explanationFor`/`scoreMovement`/
`burstPoints` (corpus-relative, at read); `NOISE_REF_TYPES` scores the ~95%
market/tax/fee traffic 0 without further evaluation, and magnitude is a
**percentile of the corp's own outflows** rather than an absolute ISK threshold,
which would be wrong for every corp and need a knob nobody sets),
`outflow/_assets.js` (`diffAssets` — which **throws** rather than diff an
incomplete page sweep, because every unfetched item would read as stolen; plus
the mass-disappearance guard that records one anomaly instead of thousands of
false movements when an office lapse or asset safety makes a complete run look
like a heist), `outflow/_keys.js` (`containerLogKey`/`rolesChangeKey`/`diffRoles`/
`grantsTakeRole`), `outflow/_esi.js` (the X-Pages-aware fetchers),
`outflow/_ingest.js` (the four passes + `pruneCorpOutflow`), `outflow/_cron.js`
(`runCorpOutflowIngest` + the pure `outflowPassDue`/`makeBudget`),
`admin/outflow/_build.js` (**pure** — `buildTimeline`/`rollupByMember`/
`attributionFor`/`verdictOf`), `admin/_capabilities.js` (`capabilitiesFrom`/
`hasCapability`/`capabilityList` — what the stored Director grant can do;
`hasCapability` matches whole tokens, see the director-token row),
`admin/_backup.js` (`BACKUP_TABLES`
whitelist + paging constant for the backup export), `admin/_usage.js`
(`FREE_LIMITS`/`usageLevel`/`pctOf`/`projectDaysToLimit`/`RETENTION_KNOBS`/
`knobFor`/`buildWarnings`/`fmtBytes`/`utcDay` — the pure free-tier-headroom
logic; `projectDaysToLimit` returns **null** rather than a number when there's
under a week of history or the trend is flat/falling, because a projection is a
claim about the future) and `admin/_cloudflare.js`
(`fetchWorkerStats`/`summarizeDays`/`pickDay`/`usToMs` — the Workers analytics
read. Two queries, not one: GraphQL fails a whole query on any single bad
field, so a rich query is tried first and a minimal requests+errors query is the
fallback, with the winning `shape` echoed in the payload. Built without a token
to test against, so the field names are documented-not-verified — see the header).
