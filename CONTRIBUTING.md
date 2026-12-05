# Contributing

Guidance for anyone changing this repository. This file holds only what every
change needs: what the app is, where
things live, and the rules that cut across features. **Each feature's detail —
its rules, endpoints, tables, helpers and URL params — is in
`docs/features/<feature>.md`. Read that file before changing a feature.**

## Where the docs are

| Doc | What it holds |
|---|---|
| `docs/features/<feature>.md` | One per feature (see the index below). Sections, in order: Overview · Tab · Frontend modules · URL parameters · API · Schema · Background jobs. |
| `docs/reference/crons.md` | Every cron job in detail: budgets, ordering, TTL gates. |
| `docs/reference/auth.md` | EVE SSO, scope tiers, grants, `verifyEveAuth`, guest access hooks. |
| `docs/reference/discord.md` | Role + nickname sync engine, link flow, sweep, Discord tables. |
| `docs/reference/frontend.md` | App shell, the menu bar, shared components, `src/lib/`, URL routing, styling. |
| `docs/reference/worker.md` | `worker/index.js`'s fetch wrapper: error capture, short links, link previews. |
| `docs/reference/architecture.md` | Directory layout, `public/_headers` + CSP, `wrangler.jsonc`, every env var and secret. |
| `docs/reference/backend.md`, `backend-helpers.md` | API conventions; every shared `functions/api/_*.js` helper. |
| `docs/reference/caching.md` | The cache-first pattern and every TTL. |
| `docs/reference/supabase.md` | Client, RLS, shared cache tables. |
| `docs/reference/testing.md`, `tooling.md` | The test suite (incl. every render test) and the SDE/ESI generator scripts. |
| `docs/reference/conventions.md` | Full text of the conventions summarised at the end of this file. |
| `docs/reference/overview.md` | The product overview this file opens with, in full. |

## What this is

Conduit, a web tool for an EVE Online corporation (the public, scrubbed copy of a live corp site): a Jita appraiser that grew
into a corp dashboard. Everything sits behind EVE SSO and is gated to one
corporation (`EVE_CORP_ID`), with one carve-out: **paid guest access** —
time-boxed, granted by leadership in Admin → Guests — opens a base set of tabs
(Appraise, LP Store, Hunt — its Ratters and Fights tabs —, Warzone, Map) plus any **add-ons**
picked per guest (`_guest.js`'s `GUEST_FEATURES`; Industry is the only one —
it opens Industry and the Build Calculator).
Everything else corp-internal is hidden in the UI **and** locked server-side.
The app is also the corp's **Discord identity provider**: linked accounts get
Discord roles mirroring their in-game titles and militia, and a
`[TICKER] Name` nickname.

### Feature index

| Feature | `?tab=` | Component | Menu | Who | Doc |
|---|---|---|---|---|---|
| Home | `home` (a member's bare URL) | `Home.jsx` | header logo | corp | `home.md` |
| Appraise | `appraise` (a guest's bare URL) | inline in `App.jsx` | Trade | corp + guest | `appraise.md` |
| LP Store | `lp` | `LpStore.jsx` | Trade | corp + guest | `lp-store.md` |
| Build Calculator | `build` | `BuildCalculator.jsx` | Trade | corp + Industry-add-on guest | `build-calculator.md` |
| Industry | `industry` | `Industry.jsx` | Trade | corp + Industry-add-on guest; **members-only data** | `industry.md` |
| Doctrines | `inventory` | `Inventory.jsx` | Fleet | corp | `doctrines.md` |
| Fleet Comp | `fleets` | `FleetComp.jsx` | Fleet | corp | `fleet-comp.md` |
| SRP | `srp` | `SrpTab.jsx` | Fleet | corp (leader decides) | `srp.md` |
| Hunt (shell) | `hunter` / `pvp` | `Hunt.jsx` | PvP | corp + guest | `hunt.md` |
| ↳ Ratters (Hunter) | `hunter` | `HunterToolkit.jsx` | inside Hunt | corp + guest | `hunter.md` |
| ↳ Fights (PvP Discovery) | `pvp` | `PvpContentDiscovery.jsx` | inside Hunt | corp + guest | `pvp-discovery.md` |
| Killboard | `killboard` | `Killboard.jsx` | PvP | corp | `killboard.md` |
| Warzone | `warzone` | `Warzone.jsx` | PvP | corp + guest | `warzone.md` |
| Map | `map` | `UniverseMap.jsx` | Navigation | corp + guest | `map.md` |
| Routes (shell) | `route` / `jump` / `pochven` / `thera` | `Routes.jsx` | Navigation | corp | `route-planner.md` |
| ↳ Route Planner | `route` | `RoutePlanner.jsx` | inside Routes | corp | `route-planner.md` |
| ↳ Jump Planner | `jump` | `JumpPlanner.jsx` | inside Routes | corp | `jump-planner.md` |
| ↳ Pochven | `pochven` | `Pochven.jsx` | inside Routes | corp | `pochven.md` |
| ↳ Thera | `thera` | `Thera.jsx` | inside Routes | corp | `thera.md` |
| Alliance Finances | `finances` | `AllianceFinances.jsx` | Corp | corp (leader writes) | `finances.md` |
| Forum | `forum` | `Forum.jsx` | Corp | corp | `forum.md` |
| Announcements | (top of Home) | `HomeAnnouncements.jsx` | — | corp (leader writes) | `announcements.md` |
| Profile (+ My Characters) | `profile` | `Profile.jsx` | header chip | any EVE login | `profile.md`, `industry.md` |
| Admin | `admin` | `Admin.jsx` | header chip | leader | `admin.md` |
| About | `about` | `About.jsx` | footer version | any login (guests, non-corp too) | `appraise.md` (stats) |

Docs are under `docs/features/`. Doctrines' `?tab=` value and component are
still `inventory` / `Inventory.jsx`.
A **private page** (none ship) is `navMenus.js`'s `PRIVATE_PAGES`, not
`TAB_OPTIONS`, and deliberately has no short link or link preview.
A page can be an **inner tab** of a bar entry (`INNER_PAGES` in
`navMenus.js`; PvP Discovery inside Hunt; Jump Planner, Pochven and Thera inside Routes) — see `frontend.md`'s "Inner pages".

## Commands

```bash
npm install            # install dependencies

npm run build          # vite build + wrangler pages functions build + copy .assetsignore
npm run dev            # wrangler dev — serves dist/ + functions at localhost:8787
npm run preview        # build then dev (use this if dist/ is stale or missing)
npm run deploy         # build then wrangler deploy to Cloudflare

npm test               # vitest run — unit tests for pure-logic modules
npm run test:watch     # vitest in watch mode
npm run lint           # eslint . (flat config, eslint.config.js)
```

- `npm run dev` serves the compiled `dist/`, so build at least once first (or
  use `npm run preview`).
- **Local secrets:** copy `.dev.vars.example` to `.dev.vars` (git-ignored) and
  fill in `SUPABASE_SERVICE_KEY` (plus the Discord secrets for the
  Discord/Profile/Admin paths).
- Cron locally: `npx wrangler dev --test-scheduled`, then
  `curl "http://localhost:8787/__scheduled?cron=*%2F5+*+*+*+*"`.
- CI (`.github/workflows/ci.yml`) runs lint + tests + build on every PR/push;
  it is report-only. Lint keeps correctness rules as errors and style as
  warnings, so a red lint is a real problem.
- Generators in `scripts/` rebuild the bundled SDE/ESI data modules after an
  EVE expansion (`gen-pvp-data.mjs`, `gen-map-data.mjs`, `gen-wh-data.mjs`,
  `gen-jump-data.mjs`, `gen-muta-data.mjs`, `gen-capital-data.mjs`) — see `docs/reference/tooling.md`.

## Architecture

- **`src/`** — React 18 + Vite SPA, no router library. `src/main.jsx` →
  `src/App.jsx`, which owns the tab state and lazy-loads every tab
  (`React.lazy` via `lazyTab`, one `<Suspense>`). Keep a new feature inside its
  tab's component tree so it stays out of the entry chunk.
- **`functions/api/`** — Cloudflare Pages Functions; the file tree is the
  route tree (`[param]` = dynamic segment, `_`-prefixed = shared helper, not a
  route). Each exports `onRequestGet`/`Post`/`Put`/`Patch`/`Delete`/`Options`
  and gets `{ request, env, params }`. Wrangler compiles them into
  `dist/_worker.js/`.
- **`worker/index.js`** — the Worker's `main`: re-exports the compiled fetch
  handler, adds the cron `scheduled` handler, records server errors, resolves
  short links (`/f/<code>`, `/<page>`) and rewrites link-preview meta. Detail
  in `docs/reference/worker.md`.
- **`supabase/migrations/`** — `YYYYMMDD_description.sql`, the source of
  truth, **not** auto-applied.
- **`public/_headers`** — security headers incl. an **enforcing CSP**.
  `connect-src` allows only `login.eveonline.com` and `esi.evetech.net`; a new
  origin is proxied through `/api/*` rather than added. `script-src` has
  `'wasm-unsafe-eval'` for Fleet Comp's dogma engine — never widen it to
  `'unsafe-eval'`. It also gives `/assets/*` and `/fonts/*` a long
  `Cache-Control`, which is only safe because those paths are worker-first and
  `functions/_assets.js` 404s a missing file (the SPA fallback would be cached
  as the script) — a rule, its `LONG_CACHED_PREFIXES` entry and its
  `run_worker_first` entry go together. Detail in
  `docs/reference/architecture.md`.
- **`wrangler.jsonc`** — assets + SPA fallback, `run_worker_first` for `/`,
  `/api/*`, `/f/*`, `/assets/*`, `/fonts/*` and each `PAGE_PATHS` name, the five cron triggers, and the
  plain vars. Env vars and secrets are listed in
  `docs/reference/architecture.md`. Optional channel vars
  (`EVE_SCOUT_CHANNEL_ID`, `SRP_CHANNEL_ID`, `KILLBOARD_CHANNEL_ID`) ship
  empty; each deployment fills in the ones it wants. Setup: `docs/INSTALL.md`.

### Cron jobs and the subrequest budget

The Workers **free plan caps subrequests at 50 per invocation**, and Supabase
calls count (they are `fetch()`). Each cron schedule is its own invocation and
its own budget, and **all five cron slots the account gets are used**:

| Schedule | Jobs, in order |
|---|---|
| `*/5 * * * *` | Warzone refresh (+ the daily prunes and `usage_history` reading) · killboard ingest (Director token) |
| `2-59/5 * * * *` | Discord role-sync sweep (+ hourly title refresh, Director token) |
| `3-59/5 * * * *` | Map activity snapshot (hourly ESI kills/jumps into `system_activity_history`) → Home's player-count reading (`server_status_history`), in sequence |
| `4 * * * *` | Doctrine sales ingest (Director token) → EVE-Scout watch → Lancer watch, **awaited in sequence in one `waitUntil`** |
| `6,36 * * * *` | Corp outflow ingest **first** → member character sweep, **on one shared `makeBudget`, awaited in sequence** |

Rules that must survive refactors (`worker/cron.test.js` asserts them):

- **Never two Director-token users concurrently in one invocation.**
  `getStoredDirectorToken` takes a refresh lock and returns `null` to the
  loser (EVE rotates refresh tokens), so a parallel second user silently
  no-ops forever. Sequential is safe. No two schedules may share a minute.
- A sixth always-on job must **share** a tick, sequenced after the existing
  jobs. The `*_CRON` constants in `worker/index.js` (`FIVE_MINUTE_CRON`,
  `DISCORD_SWEEP_CRON`, `MAP_SNAPSHOT_CRON`, `SALES_INGEST_CRON`,
  `OUTFLOW_INGEST_CRON`) must match `wrangler.jsonc`; an unrecognized value
  runs **nothing** and writes an `ERROR` row — never a fallthrough.
- Outflow runs before the character sweep because its upstream windows can't
  be re-fetched; the sweep yields.
- A job that runs on another's leftovers needs an Admin → Health `JOBS`
  entry (`admin/_health.js`), judged by the newest row it actually wrote.

Full detail per job: `docs/reference/crons.md`.

## Frontend rules

- **Adding a page**: a child (with a `description`) in one of the five menus
  in `src/lib/navMenus.js`'s `TAB_OPTIONS`, an entry in
  `CLASSIC_TAB_OPTIONS`, a name in `functions/_shortlinks.js`'s `PAGE_PATHS`
  and its two `run_worker_first` entries (`/<page>`, `/<page>/*`) —
  `navMenus.test.js`, `_shortlinks.test.js` and `worker/cron.test.js` fail
  without them. Then a row in the feature index above and a
  `docs/features/<feature>.md`. A page **off** the bar (Home, About) skips the
  two menu lists but still needs `PAGE_PATHS`, its `run_worker_first` pair and
  an `EXTRA_PAGES` entry in `navMenus.js`.
- **URL routing**: query params drive state. Only **top-level tab switches
  `pushState`**; everything inside a tab uses `replaceState` (one exception:
  the Forum pushes a view change so Back returns to the board — `forum.md`). A tab that owns
  in-tab params uses `lib/urlParams.js`'s **merge** helpers (never rebuild the
  query string — App owns `?tab=`/`?sub=`). Defaults stay out of the URL.
  A URL with no `?tab=` is the **landing page** — Home for a corp member,
  Appraise for a guest — so Appraise is named (`?tab=appraise`) for a member;
  the rules are `lib/landing.js` (see `home.md`).
- **`apiCache.js`** caches same-origin GETs for 60s by **allow-list**
  (`CACHEABLE_PREFIXES`). Polling routes (Fleet Comp sheet,
  Hunter, Jump activity, Health, the beacon) must stay out of it.
- **`useEveAuth()`'s return value is `useMemo`'d and must stay that way** —
  two dozen components key fetches on `[auth]`.
- **Styling**: co-located `*.module.css`; theme variables in `src/index.css`.
  Use the shared `.uiBtn`/`.uiBtnSolid`/`.uiBtnGhost`/`.uiBtnDanger`
  (`composes: uiBtn from global;`), `.errorBanner`, `ConfirmButton` (never
  `window.confirm`), `SortTh` for sortable headers, `.skeletonRow` /
  `SkeletonRows` for loading. New tables: the global `dataTable` class
  (centered) or `uiTable` (same look, own alignment); a page's inner views:
  `Tabs variant="sub"` or the global `innerNav` underline row; filters and
  toggles inside a view: the `segNav`/`segBtn`/`segOn` pill. A
  table wider than a phone gets **either** an `overflow-x: auto` wrapper
  **or** `scrollTable` — never both. Don't disable focus outlines.
  `cssModuleClasses.test.js` fails on a `styles.x` with no rule: define the
  class. A button gets `min-height: var(--tap)` (40px on phones, 0 on desktop). **Font sizes of 13px or less use the `--fs-*` tokens** (phones don't
  get the desktop zoom, so the tokens are what keeps text ≥11px there). App's
  `PageHeader` draws every page's title — a page never draws its own and puts
  page-wide buttons in `<PageActions>`; a panel heading `sectionTitle`, a
  page-level empty state `emptyState`; a stat tile is `StatTile`; an
  explanation a member needs to read a figure is an `InfoTip` (or `SortTh`'s
  `info`), not a hover-only `title`.
- Colours that carry meaning (risk edges, stat families, role/tile colours)
  were validated with the dataviz skill's `validate_palette.js`; changing an
  order or hue means re-running it (see the feature doc).

More: `docs/reference/frontend.md`.

## Auth tiers

The tiers every API table uses:

| Tier | Gate |
|---|---|
| **anon** | no token (stations, LP corps, inventory config, discord config, industry indices) |
| **corp** | `verifyEveAuth(request, env)` — any corp member |
| **corp+guest** | `verifyEveAuth(…, { allowGuest: true })` — member, or active paid guest |
| **corp+industry-guest** | `verifyEveAuth(…, { guestFeature: "industry" })` — what `memberDataGate` does |
| **leader** | `verifyEveAuth` + **`await isLeader(...)`** (async — an un-awaited call is a truthy Promise) |
| any EVE login | `{ allowNonCorp: true }` — Profile, Discord link, `/api/guest/me` |

- `verifyEveAuth` (`functions/api/_auth.js`) verifies the JWT against EVE's
  JWKS, checks issuer, **audience** (`tokenIsForClient`) and expiry, then the
  corp via ESI (cached 5 min). `isLeader` = `EVE_LEADERSHIP_IDS` or
  `admin_users`; fail-secure (empty = nobody).
- Route Planner, Thera, Killboard, SRP, Forum, Finances, Fleet Comp and Jump
  Planner are **corp only** — `allowGuest` there is a bug.
- A record written on a caller's behalf on a guest-reachable endpoint uses
  `homeCorpId(auth, env)` for its corp (Admin → Audit reads corp-scoped).
- SSO scope tiers (`src/lib/ssoScopes.js`): `guest` (no scopes), `member`,
  `hunter` (login tiers); `director`, `character`, `character_corp`
  (dedicated grants, never a login — `normalizeLoginTier`). A member is never
  asked for a scope they can't use. Every grant returns through one fixed
  callback URL; App routes off `grantPending` / `loginReturn`. Token refresh
  is single-flight (`lib/singleFlight.js`).

Full detail: `docs/reference/auth.md`.

## Discord

`functions/api/_discord_sync.js` reconciles each linked account's roles:
base role for corp members, title roles, a `__guest__` role for out-of-corp
accounts, militia roles (out-of-corp only), plus admin-granted
`manual_roles`. **Only roles in `title_role_map` ∪ `militia_role_map` are ever
touched.** A new managed role is a row in Admin → Role Map, no code.
`accountRoleInputs` and `resolveNickname` are the single copies of "what this
account adds up to" — Profile's preview and the real sync both use them.
`postChannelMessage` callers set `allowed_mentions` explicitly and need the
bot's View Channel + Send Messages + **Embed Links**. Detail:
`docs/reference/discord.md`.

## Data rules (the bugs this repo has shipped)

- **Unknown is null, never 0.** An unpriced item is `missing`, never folded in
  as zero ISK; a price of 0 from Fuzzwork means "no orders", not free; a
  reading nobody took is null, not "quiet". Null sorts last and gets its own
  tone, never the loss/green tone.
- **Carry forward, don't zero-fill** a failed reading in a time series — but
  zero-fill an axis of counts (a quiet week is zeros, not a compressed axis),
  and never carry a value past the point the member switched it off.
- **Windows are calendar days**, not rows — ESI omits no-trade days.
- Anything React-free goes in a `.js` module next to its component so it can
  be tested in Node.

## Backend and Supabase rules

- **Cache-first** for every external call (ESI, Fuzzwork, zKillboard): read
  Supabase, drop stale rows, fetch the rest, upsert, merge. TTLs live in
  `functions/api/_constants.js`; the full list is in
  `docs/reference/caching.md`. Live data (SRP, doctrines, ledgers, forum,
  Discord links) is not cached. A failed upstream fetch is never cached as an
  empty answer.
- **Service-role client only** (`getServiceClient`). RLS is on everywhere and
  **no table has an anon policy** — add an endpoint, never an anon policy.
  Check: `select * from pg_policies where schemaname='public' and roles::text like '%anon%'`
  returns nothing.
- **PostgREST silently truncates at ~1000 rows.** Any read that can exceed it
  is a bounded `.range()` page sweep with an explicit `.limit()`.
- **`.in()` goes in the URL**; Cloudflare rejects >16KB. Respect
  `MAX_IN_FILTER_IDS` (`_constants.js`) and chunk name lists.
- **`supabase-js` resolves on a DB error** (`{ error }`); it throws only on
  transport failures. Destructure and act on `error` for any write that is
  the only chance to record something (history rows, TTL markers, audit).
- **An unapplied migration degrades silently**: a missing table is a 404 that
  fail-open defaults hide, a missing column a 400 on just the statements that
  name it. Map them with `isMissingTable` / `isMissingColumn` /
  `isMissingFunction` (→ a 503 "waiting on a database update"), or
  `selectWithFallback` for a new column.
- Cross-batch upserts to the same rows from two callers: dedupe and **sort
  by key** so lock order is fixed (see `_activity_history.js`).
- Rate limiting: `checkRateLimit` with the endpoint's **own bucket** name.
  Polling endpoints (Fleet Comp sheet, Hunter, Jump activity) are
  deliberately not rate-limited.
- Sensitive leadership actions call `recordAudit` (`_audit.js`); server
  5xx/exceptions become `ERROR` rows via `_error_log.js`, shown in Admin →
  Audit.
- **Every ESI call goes through `_esi.js`'s `esiRequest`** (or `esiJson`), never
  a bare `fetch`: it sends the User-Agent, honors ESI's error limit and 420/429
  backoff, and keeps anonymous GETs until their `Expires` (authorization and
  membership reads pass `cache: false`). Its local 420 is a failure like any
  other — never cached as empty. One known holdout: `appraise.js`'s
  `/universe/ids/` call, until the Appraise rework moves it.
- Shared helpers to reuse rather than re-implement: `_esi.js`, `_prices.js`
  (`getPrices`), `_type_names.js`, `inventory/_typeIds.js`
  (`resolveTypeIds`), `pvp/_zkill.js` (`resolveUniverseNames`),
  `pvp/_killmails.js`, `_concurrency.js` (`mapPool`), `_budget.js`
  (`makeBudget`), `_mains.js`. Full list: `docs/reference/backend-helpers.md`.

## Conventions for common changes

Full text of each: `docs/reference/conventions.md`.

**Write US English** — UI copy, comments, docs, changelog, commits: *color*,
*behavior*, *center*, *gray*. Never "correct" upstream-defined text (ESI
values like `cancelled`, item names), identifiers the code matches on, or
quotes. Fix older British spelling only in lines you're already changing.

**Bumping the version (every user-facing change)** — `package.json`'s
`version` (minor for a feature, patch for a fix), synced into
`package-lock.json` (`npm install`), a player-facing entry at the top of
`CHANGELOG.md` (these become the Discord release posts), and the version badge
+ "Version" section in `README.md`. Dev-only changes (docs, tooling,
CI) need no bump.

**Keeping the docs current** — in the same commit as the change, update the
feature's `docs/features/<feature>.md` (or the `docs/reference/` file for a
cross-cutting change), and the README feature list when user-visible. Touch
this file only for a new feature (an index row), a cron, an env var or a
cross-cutting rule. **Keep detail out of `CONTRIBUTING.md`** — it is the short
version every change reads, and growing it is what this split undid. Record rules, not
release history; the changelog and git keep the history.

**Writing tests** — Vitest, co-located `*.test.js`, no network or DB. Keep
logic pure and separate from I/O; test the helper, not the endpoint. Extract
React-free logic from `.jsx` into a `.js` module (`markdownTokens.js` is the
model). Deliberate exceptions: **render tests** (`*Render.test.js`, mounting
through `react-dom/server` to catch first-paint crashes and hook-order slips),
**mirror tests** (two copies of a rule that must agree, e.g. client vs server
`normalizeTitle`), **endpoint-level tests** with `fetch` stubbed (for claims
about calls that *don't* happen, e.g. `nearbyPhases.test.js`), and the
**real-engine** block of `fitStatsLogic.test.js`. Grow the suite with each
change. Inventory: `docs/reference/testing.md`.

**Adding a database table** — a new `supabase/migrations/YYYYMMDD_*.sql`
(`create table if not exists`, enable RLS, no anon policies, an index on every
new FK, `set search_path = public` on every new function). It is not
auto-applied: **verify it is applied** in the live project, since an
unapplied migration degrades rather than fails. Add a `RETENTION_KNOBS` entry
(`admin/_usage.js`) and decide whether it belongs in `BACKUP_TABLES`
(`admin/_backup.js` — irreplaceable data only, never tokens or caches).

**Checking the result of a Supabase write** — see the rule above; ignoring
`error` is reasonable only for a cache write the next miss would redo.

**Member-data privacy** — `/api/characters/*` and the member-scoped
`/api/industry/*` endpoints take **no leader branch**; `isLeader` must not
appear in any file that reads member asset, wallet, net-worth or industry
data. Every read derives its filter from the verified JWT via
`characters/_gate.js`'s `memberDataGate` → `characterCluster` (fails
**closed**). A client `?characterId=` is **intersected** with the cluster
(`narrowCluster`), never substituted, and out-of-cluster yields an **empty
result, not a 403** (a 403 is an existence oracle). The one exception,
`/api/industry/pool`, is corp-scoped, opt-in per character and never serves a
location. Industry-add-on guests sit under the same rule. Anything polled on
a member's behalf stops when the member leaves the corp (`suspended_at`, as
for a lapsed guest) — judged on the whole cluster and confirmed live, never on
a stored flag alone. Detail: `industry.md`.

**Alt→main folding** — read the map once per request with `loadMainMap`
(`_mains.js`) and fold with the pure `foldToMain`/`foldFn`/`foldIdFn`; never
resolve per row. `loadMainMap` fails **open** (projection), `characterCluster`
fails **closed** (authorization). `projects/_alts.js` is a frozen fallback —
don't add to it.

**Adding a guest add-on** — a key in `_guest.js`'s `GUEST_FEATURES`, the same
key in `src/lib/guestFeatures.js`'s `GUEST_FEATURE_TABS` (mirror-tested), and
`verifyEveAuth(…, { guestFeature: "<key>" })` on every endpoint it opens.
Anything polled on a guest's behalf needs a lapse story
(`guest_character_id` + `suspended_at` is the pattern).

**Adding a leadership-gated write** — `verifyEveAuth` then `await
isLeader(...)`; render the control for everyone and let the 403 surface.

**Adding a Discord-managed role / a runtime admin / an LP corp** — Admin →
Role Map; Admin → Admins (env-listed admins are edited in `wrangler.jsonc`);
`functions/api/lp/_corps.js` (`LP_CORPS`) + `lp/corps.js` (`GROUPS`).

**Upgrading the fit engine** — `@eveshipfit/dogma-engine` and
`@eveshipfit/sde` are pinned exactly and move **together**; rerun `node scripts/gen-muta-data.mjs` (the roll simulator reads that `sde.dat`), run `npm test`
(the real-engine block pins attribute IDs) and check `dist/assets/` still has
one `esf_dogma_engine_bg-*.wasm` and one `sde.dat-*.gz`.
