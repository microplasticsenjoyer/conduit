# Admin

> Feature reference, split out of `CONTRIBUTING.md`. The cross-cutting rules it
> relies on (auth tiers, member-data privacy, caching, checking Supabase
> writes, the subrequest budget) are in `CONTRIBUTING.md` and `docs/reference/`.
> **Update this file in the same commit as any change to the feature.**

## Overview

- **Admin** — leadership-only control panel (Members / Role Map / Admins (with
  **Fleet Comp editors** below the admin list since 0.125.0) /
  **Guests** / **Intel** / **Outflow** / **Health** / **Usage** / **Audit** sub-tabs). Browse every linked account, force
  a role sync (per member, or **Sync All** to reconcile every linked account in
  one click), **delete** a member (strips the app-managed Discord roles and
  drops the `discord_links` row — alts sharing the Discord account get
  re-reconciled instead; audited as `MEMBER_DELETE`), edit the
  title→Discord-role and militia→Discord-role tables, and
  grant/revoke admin access at runtime. The **Guests** sub-tab manages paid
  guest access: grant/extend by character name + number of days (extending
  stacks on remaining time via `computeAccessUntil`, so paying early never
  burns days), revoke anytime, and — since 0.108.0 — tick per-guest **add-ons**
  (toggle chips in the grant form and on each row; the list comes from the
  API's `available`, so the panel can never offer a key the server would drop).
  An extension that doesn't name add-ons keeps the ones already granted.
  Grants/revokes/add-on changes are audited (`GUEST_GRANT` / `GUEST_REVOKE` /
  `GUEST_FEATURES`, the last with before + after). The **Intel**
  sub-tab adds three leadership-only tools
  built on public/Director EVE data (ESI + zKillboard): **Recruitment Vetting**
  (background-check an applicant by name — corp history, killboard summary,
  automatic risk flags, a **timezone fingerprint** (24h UTC kill histogram +
  prime-window + coarse US/EU/AU label, from `analyzeTimezone`) and
  **associations** (the corps/alliances they most often fly with / die to, from
  `analyzeAssociates` over a capped killmail sample resolved cache-first through
  the shared `killmail_cache`)), **Roster Reconciliation** (button-triggered diff of the
  live in-game corp roster — read with the Director title token, no extra scope —
  against linked Discord accounts, surfacing in-corp-but-unlinked members and
  stale links for pilots who left), **Member Activity Audit** (active-vs-
  inactive split across the linked roster over a chosen window, **refreshed on
  demand** via a button — no background polling, last snapshot cached; alts are
  folded into their main via `projects/_alts.js` with a "+N" badge) and **Map /
  SDE data** (button-triggered drift check: diffs the *bundled* universe —
  `map/_universe.js` + `pvp/_systems.js`, both generated and compiled into the
  Worker — against ESI's live system/region lists, so an expansion's map changes
  surface instead of silently serving the old universe; names which generator to
  re-run). The **Outflow** sub-tab answers
  "did anyone take something?" — a corp-side asset and ISK audit trail built for
  the 2026-09 break, when leadership worried departing members would leave with
  corp property. **It tracks the corp side only, deliberately**: ESI offers no
  Director-level view of a member's *personal* hangar or wallet (those need that
  character's own token, which is revocable), so demanding those scopes would be
  both invasive and trivially evaded by the one person it is aimed at. Don't
  propose it again. Instead a cron archives four Director-gated feeds whose
  upstream windows are short and unrecoverable — the corp **wallet journal** (30
  days), corp **hangar asset** snapshots (no history at all upstream), **ALSC
  container logs** (SEVEN days) and **role-change history** (30 days) — and the
  panel merges them into **one ranked list**, not four tables, because four
  tables is four places to look and leadership would look at none of them. A
  corp journal is ~95% market/tax/fee noise, so the ranking is the feature:
  `outflow/_score.js` scores each row and `admin/outflow/_build.js` adds the
  corpus-relative factors, with every row carrying the **reasons** it was
  flagged as chips (a score with no explanation is a number nobody acts on).
  Three things there are load-bearing. Movements a finished contract or a market
  sale already explains are **subtracted** — the difference between "247 things
  moved" and "3 things moved that nothing explains". The **role-proximity**
  factor ("roles granted 6h earlier") is the highest-signal composite in the
  feature and exists only because the money and the role history are archived
  side by side. And container logs are **attribution enrichment, not a pillar**:
  they cover Audit Log Secure Containers only, so a corp with none gets an empty
  feed forever, and the panel must be fully useful without them (it says the
  ALSC caveat rather than implying the hangars are clean). Nothing here posts to
  Discord, deliberately — the scoring accepts false positives to avoid missing
  real ones, and a false positive naming a corpmate as a thief in a channel is
  socially unrecoverable. The **Health** sub-tab answers "is the site working?" in one screen,
  and is deliberately **uncached** — a cached health check can report fine two
  minutes after it stopped being fine. Three parts: **background jobs**, judged
  by the freshest row each job actually wrote (`admin/_health.js`'s `JOBS`
  registry names the proof per job) rather than by a heartbeat table — a job
  cannot then report success while producing nothing, and the killboard ingest
  is marked `activityDriven` so a quiet week reads as *idle*, never *stopped*;
  **server errors**, the `ERROR` rows from `admin_audit_log` over 7 days grouped
  by source; and **load times**, measured in members' browsers (see
  `/api/health/beacon` below) because a Worker metric cannot see the network,
  which is most of what "slow" means. Above load times, **Pages** (0.164.0)
  lists each page over the 30-day retention window, most opened first: opens,
  typical and p95 time **until its data shows**, and this week's average
  against the week before ("steady" under 10%, "—" when either week has fewer
  than `TREND_MIN_OPENS`). Its first line is the **menu layout split** — Menus /
  Classic tabs / Phone — counted once per browser session (sessionStorage) per
  layout, never per person; it is how leadership decides whether the classic tabs can go. The
  **Usage** sub-tab answers "does
  something need to be put on pause?" without logging into two dashboards:
  Supabase's 500 MB database (measured with `db_total_bytes()`, broken down per
  table by `db_usage()`) with **the retention constant governing each table**
  named inline, a growth projection off the daily `usage_history` snapshots, and
  — when the optional `CLOUDFLARE_API_TOKEN` is set — Worker requests against
  the 100k/day free-plan limit. The
  **Audit** sub-tab reads `admin_audit_log` — an append-only trail of sensitive
  leadership actions (admin grant/revoke, member sync/role overrides, SRP
  approvals/payouts/fleet deletes, trust-fund + income edits, forum moderation
  deletes) written best-effort via `functions/api/_audit.js` (`recordAudit`),
  with an action filter + paging. The same table also receives **`ERROR` rows**
  (actor `0` / "system") written by the worker's server-error capture — any
  `/api/*` 5xx, uncaught exception, or cron failure — rendered red-highlighted
  in the Audit sub-tab (see `functions/api/_error_log.js`). (Role-map/
  militia-map edits are intentionally **not** audited, to keep the role-sync
  path untouched.) A **💾 Backup** button (visible on every Admin sub-tab)
  exports all irreplaceable live tables as one JSON download via
  `/api/admin/backup` — the client pages through each whitelisted table
  (`admin/_backup.js`) Sync-All-style so no single Worker invocation nears the
  subrequest cap; each export is audited (`BACKUP_EXPORT`). Reached from the
  character chip dropdown, or the phone tab bar's More sheet (0.163.0) — both only when `useIsAdmin` resolves true.
- **Things that go quiet instead of failing** (0.129.0). **Guests** sorts live
  grants first with the soonest to end on top, shows the time left, turns a
  grant inside its last three days amber (`guestRowStatus` / `sortGuestRows`,
  `adminGuestsLogic.js`, judged on the clock rather than the server's `active`
  flag), and tags a guest who has since joined the corp **now a member**.
  **Role Map** flags a mapping whose Discord role is no longer on the server
  (`roleIsMissing` — only when the guild's role list actually loaded; an empty
  list is unknown, not "all missing"). **Health** names the stored Director
  authorization and whether it is working (`directorLine`,
  `adminHealthLogic.js`).

## Tab

| Tab (`?tab=`) | Component | Reached via | Notes |
|---|---|---|---|
| `admin` | `Admin.jsx` | Header chip dropdown (admins only) | sub-tabs `members` (default) / `roles` / `admins` / `guests` / `intel` / `outflow` / `health` / `usage` / `audit` |

## API

### Admin (leader)
All `/api/admin/*` routes verify the caller and call `isLeader`.

| Route | Methods | Purpose |
|---|---|---|
| `/api/admin/me` | GET | Tiny endpoint used by `useIsAdmin` to gate the Admin tab. |
| `/api/admin/overview` | GET | One-shot bundle for the Admin tab: linked members, `title_role_map`, `militia_role_map`, guild roles (from Discord), admin list. The roster is read with a **bounded page sweep** (1000/page, `MEMBER_MAX_PAGES`), paged on the immutable `character_id` and sorted by `updated_at` afterwards (paging on `updated_at` let a row touched mid-sweep jump pages), since 0.107.0 — the old single `.limit(2000)` sat above PostgREST's silent ~1000-row cap, and `discord_links` now also holds every claimed alt. |
| `/api/admin/refresh-titles` | POST | Pull every linked corp member's current in-game titles via the caller's **Director** ESI token (`esi-corporations.read_titles.v1`) and write them into `discord_links.titles` (via the shared `writeCorpTitles` helper). Called before a sync so role changes reflect freshly-granted titles; degrades to a `needsReauth` hint (still 200) if the token lacks the scope. |
| `/api/admin/director-token` | GET/POST/DELETE | Manage the stored offline **Director token** that lets the background sweep read titles **and ingest killmails** unattended (`eve_service_token`). GET → status `{ configured, characterName, lastUsedAt, lastError, killboard, capabilities }` (never the token). `capabilities` is the full list from `admin/_capabilities.js` — `titles` / `killboard` / `wallet` / `assets` / `containers` / `roles` — probed at capture and stored in the `scopes` column as an internal space-separated vocabulary (**not** ESI scope URNs). Read it with `hasCapability`, which matches **whole tokens**: the pre-0.104.0 reader was `(scopes||"").includes("killboard")`, a substring test that was harmless with one capability and a silent-false-positive trap with six. POST `{ refreshToken }` — from a dedicated EVE OAuth grant in Admin → Members (independent of the caller's session; EVE rotates refresh tokens) — validates it grants Director title access (`fetchCorpMemberTitles`, 403 → rejected), also probes the killmails scope (`fetchCorpKillmails` — failure doesn't reject, titles-only is still valid), records which in the `scopes` column, then stores it. DELETE forgets it. Audited (`DIRECTOR_TOKEN_SET`/`DIRECTOR_TOKEN_CLEAR`). Server-side refresh needs no secret (EVE is a PKCE app) — `functions/api/_eve_token.js`. |
| `/api/admin/killboard/backfill` | GET | `?page=<n>` — one-time seed of the in-house `killmails` table from zKillboard's corp history (public, no scope). Fetches the page's kill+loss feeds, runs the shared `ingestKillmails` (bounded per call), returns `{ page, ingested, nextPage, done }`; the Admin button loops `nextPage` until `done` (Backup-style client fan). Idempotent. Audited (`KILLBOARD_BACKFILL`). |
| `/api/admin/role-map` | POST/DELETE | Upsert / remove a `title_role_map` row. |
| `/api/admin/militia-map` | POST/DELETE | Upsert / remove a `militia_role_map` row. |
| `/api/admin/admins` | POST | Grant admin (resolves a name → character ID via ESI, inserts into `admin_users`). |
| `/api/admin/admins/:characterId` | DELETE | Revoke admin (env-listed admins are not removable here). |
| `/api/admin/fleet-editors` | GET/POST | (0.125.0) GET lists the corp's Fleet Comp editors (`notReady` before the migration); POST `{ characterName }` resolves via ESI (503 when ESI is down, 404 for no such pilot) and grants — 409 if already one. Audited `FLEET_EDITOR_GRANT`. |
| `/api/admin/fleet-editors/:characterId` | DELETE | (0.125.0) Revoke, corp-scoped; audited `FLEET_EDITOR_REVOKE`. Fits already changed stay. |
| `/api/admin/guests` | GET/POST | GET lists the corp's paid guest grants (with an `active` flag, `features` and `nowMember` — true when `discord_links` shows the character in the corp now, `tagMembers`; unknown stays false) plus `available` — every add-on leadership can tick (`availableFeatures`, served so the panel can't offer a key the server drops). POST `{ characterName, days, note?, features? }` grants/extends access (name resolved via ESI; expiry extends from max(now, existing) via `computeAccessUntil`, 1–366 days). `features` (0.108.0) is set when **present** and left alone when absent, so an extension never silently takes an add-on away; unknown keys are dropped by `normalizeGuestFeatures`, never rejected. A grant that now covers Industry also resumes anything the sweep suspended (`resumeGuestCharacters`). Audited (`GUEST_GRANT`, with `features`). |
| `/api/admin/guests/:characterId` | PATCH/DELETE | PATCH `{ features }` (0.108.0) sets the add-ons without touching the expiry — the per-row chips in Admin → Guests; scoped to this corp's grants (404 otherwise), resumes suspended characters when Industry is (re)granted, audited `GUEST_FEATURES` with `before`/`after`. DELETE revokes a guest grant immediately, audited `GUEST_REVOKE`. Neither stops the character sweep directly: it re-checks each guest's grant before every read and suspends what is no longer covered, so revoke, lapse and untick all end the same way. Shared helpers (`serializeGuest`, `availableFeatures`, `resumeGuestCharacters`) live in `admin/_guestFeatures.js` so neither route file imports the other. |
| `/api/admin/members/:characterId` | POST/DELETE | POST = per-member ops via `{ action }`: `sync` (refreshes the account's corp membership + militia from **public** ESI via `refreshCorpMembership` — fixes stale `in_corp` flags for members who changed corps, no token/scope needed — then force-syncs), `addRole` / `removeRole` (manual role override — applies the change on Discord **and** persists it into `discord_links.manual_roles` + `applied_roles` by `discord_user_id`, so it shows in the roster immediately and syncs keep it; `removeRole` clears the override, and a still-title-mapped role is re-granted by the next sync). The Members **Sync All** button fans this endpoint out client-side across every linked account. DELETE = remove the member from the site: revokes the app-managed Discord roles via `revokeManagedRoles` when it's the account's last linked character (alts remaining → re-sync against the survivors instead), then deletes the `discord_links` row. Deleting a **main** first releases every character filed under it (`releaseCharacter`, returns `altsUnfiled`) — the FK is `on delete set null`, so its alts used to be left unfiled while their grants kept being polled. Audited (`MEMBER_DELETE`). `{ action: "unfile" }` (0.107.0) is the **dispute path**: takes one character out of the main it is filed under — grant, captured data and filing — so its rightful owner can claim it; handled before the Discord-link check, since claimed alts have no Discord account of their own; 409 for a main that still has alts, audited `CHARACTER_UNFILE`. Not a breach of the member-data rule: `releaseCharacter` only deletes, and unfiling narrows who can read a character. The Members tab shows **Unfile** beside the "alt of X" chip, a **main · N alts** chip, a Delete label naming the alt count, and its search matches the main's name. |
| `/api/admin/intel/vetting` | GET | `?name=<character>[&refresh=1]` — Recruitment Vetting background check: resolves the name, then assembles ESI profile + corp history + a zKillboard stats summary with computed risk flags (`computeVettingFlags`), plus a **timezone fingerprint** (`analyzeTimezone`) and **associations** (`analyzeAssociates`) computed over a capped sample (`KILL_SAMPLE`=30) of the pilot's recent killmails, resolved cache-first via the shared `resolveKillmails`/`killmail_cache`. Cache-first per character (`intel_vetting_cache`, 6h TTL — the payload JSONB carries the new blocks, no schema change); `&refresh=1` forces a re-pull. Each upstream degrades to null rather than failing the lookup. |
| `/api/admin/intel/activity` | GET | `?window=<sec>[&refresh=1]` — Member Activity Audit: counts each linked in-corp character's zKill killmail appearances in the window, bucketing active/inactive (alts folded into their main via `projects/_alts.js` → `foldActivityByMain`, with `altCount`/`altNames`). **Manual-refresh model** (no cron): always serves the cached `(corp, window)` snapshot if present (with a `stale` hint past 24h), and only recomputes on `&refresh=1` (or first run). Fans per-character zKill lookups out with bounded concurrency (5) up to `INTEL_ROSTER_CAP` (200). Pure helpers in `intel/_intel.js`. |
| `/api/admin/intel/roster` | GET | Roster reconciliation: reads the full corp roster via `fetchCorpMemberTitles` (the Director title token — no new scope) and diffs it against `discord_links` (`reconcileRoster`), returning `unlinked` (in-corp, no Discord link) + `staleLinks` (linked but left corp). On a 403 returns a `needsReauth` hint (200). Computed on demand, no cache, no zKill. |
| `/api/admin/intel/sde` | GET | `[?refresh=1]` — Map / SDE drift check: diffs the bundled universe modules (`map/_universe.js`'s `REGIONS`/`SYSTEM_POS`, `pvp/_systems.js`'s `SYSTEMS`) against ESI `/universe/regions/` + `/universe/systems/` via the pure `diffIdSets` (`intel/_intel.js`), plus a region-rename check (one bulk `resolveUniverseNames`). Each table is compared against the slice it covers — the map tables are k-space only, `SYSTEMS` is the whole game — and the stargate graph is **not** diffed (217 k-space systems legitimately have no gates, and real gate changes would need a call per system). Cached a day in `universe_overlay_cache` under `sde:drift` via the shared `cachedPayload`; a failed ESI read throws so nothing is cached and the caller gets a 502. Since 0.118.0 also reports `bundle.jumpData` (`generatedAt`, systems / stations / hulls, `gen-jump-data.mjs`) from `jump/_jumpData.js`. |
| `/api/admin/usage` | GET | `[?refresh=1]` — free-tier headroom for Admin → Usage. **Supabase half** needs no credential: `db_total_bytes()` (the figure the 500 MB limit applies to — *not* the sum of `db_usage()`, which measured ~46 MB against a 60 MB database, since catalogs and Supabase's own schemas are billed too) plus the `db_usage()` per-table breakdown, each row annotated with the retention constant that governs it (`RETENTION_KNOBS` in `admin/_usage.js`), plus a growth projection over `usage_history`. **Cloudflare half** is optional (`CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN`): Worker requests/errors/subrequests/CPU for the last 7 **UTC** days from the GraphQL Analytics API. Cached 10 min under `usage:snapshot` via the shared `cachedPayload`; a degraded half sets `cacheable:false` so a failure isn't frozen in. |
| `/api/admin/health` | GET | One screen for "is the site working". **jobs** — `readJobMarkers` reads the newest row each cron wrote (`warzone_system_status.updated_at`, `system_activity_history.bucket_at`, `server_status_history.updated_at` (Home's player-count reading), `discord_links.last_synced_at`, `corp_doctrine_meta.sales_ingested_at`, the `evescout:snapshot` and `lancer:watch` rows, `killmails.ingested_at`), judged against `admin/_health.js`'s `JOBS` cadences: **no job-run table on purpose**, since a job's own output can't claim a run that didn't happen. **errors** — 7 days of `ERROR` rows from `admin_audit_log`, grouped by source. **perf** — `perf_daily`'s `api`/`tab` rows over `PERF_WINDOW_DAYS`, summarized by `health/_perf.js`. **pages** (0.164.0) — its `page`/`layout` rows over `PAGES_WINDOW_DAYS` (30, the whole retention window) as `{ windowDays, truncated, pages: summarizePages(…), layouts: summarizeLayouts(…) }`, read newest first by a bounded `.range()` sweep (~850 rows is near PostgREST's 1000 cut; `truncated` when its cap is hit, so the oldest days are what's missing); `null` when the read failed, never an empty list. **site** — row estimates from `db_usage()`. **director** (0.129.0) — `{ configured, characterName, lastError, lastUsedAt }` from `eve_service_token` (never the token): `buildDirectorWarning` raises it as **critical** only for a `refresh:` note carrying a 400/401 (EVE rejected the grant — every Director job has stopped), and **warn** for a transient refresh failure (retried next tick) or any other job's note; the same row supplies the optional **Title refresh** job's marker, which reads `off` ("not set up") with no authorization stored and is judged on the sweep's daily rhythm (thresholds past `discord-sweep`'s 26h — it only runs on a sweep tick with an account due, so it is not an hourly job). Uncached and unaudited; every marker read is individually wrapped so an unapplied migration leaves one job "unknown" rather than failing the page that would have said so. |
| `/api/admin/audit` | GET | `?page=<n>[&action=<verb>]` — paginated, corp-scoped read of `admin_audit_log` (newest first, one-extra-row `hasMore`), optional action filter. Powers the Audit sub-tab. Audit rows are written elsewhere best-effort by `recordAudit` (`functions/api/_audit.js`) from the sensitive leader endpoints (admin/SRP/fund/income/forum-delete), and `ERROR` rows by the worker's error capture (`_error_log.js`). |
| `/api/admin/outflow/summary` | GET | `?window=<sec>[&refresh=1]` — the Outflow panel's one payload: the verdict line, headline totals, the ranked timeline (`buildTimeline`), the per-member rollup (alts folded via `projects/_alts.js`'s `resolveMain`), wallet balances, and a per-feed freshness/capability block. Makes **no upstream ESI call** — the archive is the source, which keeps `getStoredDirectorToken` off the interactive path where it would race the cron for the refresh lock; the one exception is a bulk `resolveUniverseNames`/`resolveTypeNames`, both cache-first. Cached 10m under `outflow:summary:<window>` via the shared `cachedPayload`. Every read carries an explicit `.limit()` — PostgREST truncates at ~1000 rows **silently**, the same trap the Fund and Income sweeps were fixed for. |
| `/api/admin/outflow/events` | GET | `?type=journal\|movement\|container\|roles&window=&page=` — the raw archive behind the ranked list, newest first, one-extra-row `hasMore`. Every audit tool needs an "I don't believe your scoring" escape hatch. |
| `/api/admin/outflow/review` | POST | `{ eventType, eventKey, cleared, note? }` — mark a flagged event reviewed (or put it back), into `corp_outflow_notes`. Without it the panel is a permanent wall of red and "needs review" stops meaning anything after week one. Audited (`OUTFLOW_REVIEW_CLEAR` / `OUTFLOW_REVIEW_REOPEN`) — whether something was theft is a leadership decision and who made it belongs on the record. |
| `/api/admin/backup` | GET | No params → the manifest `{ tables, page }` of exportable tables (audited as `BACKUP_EXPORT`). `?table=<name>&offset=<n>` → one page of one whitelisted table `{ rows, hasMore }` (1000 rows/page); a whitelisted table whose migration isn't applied yet answers an empty page with `missing: true` rather than aborting the whole export. The whitelist (`admin/_backup.js`, `BACKUP_TABLES`) covers only irreplaceable live data — caches, appraisals, and `eve_service_token` are excluded (the last because its refresh token is a live Director credential that rotates on every use — worthless in a restore, dangerous in a download). The Admin panel's 💾 Backup button fans the pages out client-side and downloads a single `conduit-backup-<date>.json`. Restore is manual. |

### Health telemetry
| Route | Methods | Auth | Purpose |
|---|---|---|---|
| `/api/health/beacon` | POST | corp+guest | `{ samples: [{ scope, key, ms, error? }] }` — browser-measured timings (scopes `api`, `tab`, and since 0.164.0 `page` — open until the page's `/api/` calls are back and quiet for `PAGE_QUIET_MS`, `src/lib/perf.js`; the landing page counts from the navigation, and a timing follows App when it moves to another page on its own (a guest clamped from Home to Appraise); a `page` key must be in `PAGE_KEYS` — `PAGE_PATHS`’ values — so the month the Pages view reads can't be filled with junk keys; abandoned if the member leaves, hides the browser tab or 30s pass — and `layout`, one 0ms sample per session per `LAYOUT_KEYS` value), folded into `perf_daily` by the `record_perf_samples` RPC (increment-on-conflict, so concurrent beacons need no read-modify-write). `aggregateSamples` (`health/_perf.js`, pure) validates and buckets: unknown scopes, non-`/api/` keys and impossible durations are dropped, a stopwatch left running is clamped to `MAX_SAMPLE_MS` rather than discarded, and key cardinality is capped per beacon. **Always answers 200** — a telemetry endpoint that errors into the page it is measuring has its priorities backwards. Rate-limited (`perf-beacon`) because it writes on every call. Guests included: their Appraise call is as real a measurement as anyone's, and excluding them would mean 403s from a tab they're entitled to use. |

Route keys are normalised (`normalizeKey`) with variable segments collapsed to
`:id` — including at **segment 2**, which is where an appraisal slug sits
(`/api/appraisal/ab12cd`). Without that the rollup grows one row per saved
appraisal, which is the difference between a table bounded by how many routes
exist and one bounded by traffic. The all-letters escape is what keeps real
route names safe: no static segment in this app contains a digit.

## Schema

Corp outflow audit (Admin → Outflow): `corp_wallet_journal` (PK `id`, ESI's own
globally-unique journal ref — immutable, so the killboard's
existence-check-then-`upsert(ignoreDuplicates)` transfers directly; carries
`flow_score`, the **absolute row-local** score computed at ingest, which is
deliberately a different number from the rank the read endpoint displays),
`corp_wallet_balance` (PK `(corp_id, division)`, seven rows — and deliberately
**no** balance-history table, because the journal's own `balance` column already
is one over the retained window and a second copy is one more thing that can
disagree), `corp_assets_current` + `corp_asset_movements` (current state upserted
on `item_id` plus the derived **diff**, NOT per-run snapshots: a 5,000-item corp
snapshotted four times a day for a month is ~600k rows against a 500 MB cap
already ~60 MB used, and the question being asked — "what left" — is a diff.
Movements record outflow only; logging every addition would double the table for
no signal), `corp_container_logs` (PK `log_key`, a joined natural tuple because
ESI gives no id — a plain string rather than a hash, readable in a query result;
known limitation documented in the migration: one-second `logged_at` resolution
means two identical actions in the same second collapse, a tiny undercount that
beats double-counting), `corp_roles_history` (PK `change_key`, with
`added_roles`/`removed_roles` **derived at ingest** so the role-proximity join is
an indexed read rather than an array diff at query time), `corp_outflow_meta`
(PK `corp_id` — one marker column per pass, so a feed that 403s doesn't block the
three that work; also the Health panel's proof the job ran) and
`corp_outflow_notes` (leadership's review decisions). Retention is
`OUTFLOW_RETENTION_MS` (**1 year**, far longer than anything else here) pruned by
the warzone cron, because ESI serves the journal 30 days and container logs
seven: a pruned row is gone from the universe, not merely from us. Shortening it
is a one-way door. `corp_assets_current` is not pruned — it is bounded by the
corp's real item count.

Admins: `admin_users` (runtime-granted admins; supplements `EVE_LEADERSHIP_IDS`)
and `admin_audit_log` (append-only trail of sensitive leadership actions —
`corp_id`, `actor_character_id/name`, `action`, `target_type`/`target_id`,
`details` jsonb; written best-effort by `recordAudit`, read via `/api/admin/audit`.
Server `ERROR` rows land here too, written by `recordServerError` with actor
`0`/"system" since `actor_character_id` is NOT NULL).

Guest access: `guest_access` (one row per guest character — `character_id` PK,
`character_name`, `corp_id` (the granting corp), `access_until`, `note`,
`granted_by_*`, and since 0.108.0 `features text[] not null default '{}'` — the
hand-picked add-ons, keys from `_guest.js`'s `GUEST_FEATURES`; unknown keys are
ignored on read, so the column cannot widen access by itself; upserted by
`/api/admin/guests`, read at request time by `verifyEveAuth`'s
`allowGuest`/`guestFeature` paths and by the character sweep).

Health: `perf_daily` (PK `(captured_on, scope, key)` — browser-reported timing
counters: `samples`/`total_ms`/`max_ms`/`errors` plus a `buckets` histogram
against `BUCKET_BOUNDS`. **A rollup, not a sample table**: the question is "is
the site slow, and where", which needs a distribution rather than a row per
request — and a per-request table would grow with traffic inside a 500 MB
database. One row per (day, scope, tab-or-route) is ~60 a day with 0.164.0's
`page` and `layout` scopes — no migration: they are new `scope` values. Written only through
the `record_perf_samples` RPC; pruned to `PERF_RETENTION_MS` (30d) by the
warzone cron, and annotated as such in `admin/_usage.js`'s `RETENTION_KNOBS`.
Carries no character ID — the rollup is per route and day, not per person.)

Usage: `usage_history` (one row a day — `captured_on` date PK, `db_bytes`,
optional `cf_requests` — written by the warzone cron's `recordDbUsage` inside
its `if (r.refreshed)` maintenance block, **not** a new cron trigger. A single
size reading cannot say which direction it's moving, and the growth line is the
actionable half of Admin → Usage). Two SQL functions back the panel:
`db_usage()` (per-table `total`/`table`/`index` bytes + `reltuples` row
estimates from `pg_class` — **estimates on purpose**: exact counts would mean a
sequential scan of every table, which is the precise work a page about not
burning resources must not do) and `db_total_bytes()` (`pg_database_size`).

Admin Intel caches: `intel_vetting_cache` (per-character recruitment-vetting
payload, 6h TTL) and `intel_activity_cache` (per-`(corp, past_seconds)` member
activity-audit snapshot; refreshed on demand from the Intel sub-tab, no cron).
Both RLS-enabled with no anon policies — read only via the leader-gated
`/api/admin/intel/*` endpoints through the service-role client.
