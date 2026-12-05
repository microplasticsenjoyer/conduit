# Conventions for common changes (full text)

> Reference, split out of `CONTRIBUTING.md`. `CONTRIBUTING.md` keeps the short
> version of every rule here; this file keeps the detail.

## Conventions for common changes

**Write US English** — the corp uses American spelling, so everything new is
written that way: UI copy, toasts and error messages, code comments, docs
(this file, README), CHANGELOG entries, commit messages and PR descriptions.
*color*, not colour; *behavior*, *center*, *favorite*, *honor*, *gray*,
*organize*, *license* (the noun too), *catalog*. Three exceptions, never
"corrected": text EVE or another upstream defines (ESI / CCP values such as an
industry job's or contract's `cancelled` status, item and ship names), identifiers
the code matches against (a CSS class, a pref key, an API field — renaming one
is a code change, not a spelling fix), and quoted material. Older text in the
repo still has British spelling (`colour` alone appears ~200 times); fix it in
lines you are already changing, but don't mix a spelling sweep into an
unrelated PR.

**Bumping the version (do this with every new feature)** — the app version
lives in one place, `package.json`'s `version` field. `vite.config.js` injects
it at build time as `__APP_VERSION__`, which the footer in `src/App.jsx` renders
as `conduit v<version>` — so the website and the committed repo never drift.
Whenever you push a user-facing feature, bump it (semver-ish: minor for a new
feature, patch for a fix) in the **same** commit/PR as the feature, and add a
matching entry at the top of `CHANGELOG.md` (newest-first, player-facing
release notes — these double as the corp's Discord release posts). Also update
the version badge + "Version" section in `README.md` (both hardcode the
number), and sync `package-lock.json`'s version (run `npm install` after the
bump). **In the same commit, update the docs the change touches**: if the
feature adds/changes endpoints, schema, helpers, tabs, or architecture, update
that feature's `docs/features/<feature>.md` (or the matching
`docs/reference/*.md` for cross-cutting changes), plus `CONTRIBUTING.md` only when a
short cross-cutting rule, the feature index, a cron or an env var changes (and
the README feature list / tables when user-visible) right alongside the version
bump — doc drift is the failure mode this habit prevents. The build itself only
needs `package.json`; the changelog, README, CONTRIBUTING.md and `docs/` are for
humans.

**Writing tests (grow the safety net with each change)** — tests run under
**Vitest** (`npm test`) as co-located `*.test.js` files next to the module they
cover; CI (`.github/workflows/ci.yml`) runs lint + tests + build on every PR.
The seed suite targets **pure logic** (parsers, formatters, role/tier rules,
feed summaries) because those are deterministic and need no mocks — keep that
bias: when you add or change a pure helper, add or extend its `*.test.js` in the
same commit. Two patterns make code testable without a DB or network:
1. **Keep logic pure and separate from I/O.** Endpoints (`onRequest*`) and
   Supabase/ESI/zKill calls aren't unit-tested; the *functions they call* are.
   If a route grows non-trivial logic, factor it into a pure helper (e.g.
   `summarizeFeed` in `pvp/_zkill.js`, `computeDesiredRoles` in
   `_discord_sync.js`) and test that.
2. **Extract React-free logic from components.** Frontend tests run in Node (no
   jsdom), so pull parsing/formatting out of `.jsx` into a plain `.js` module
   and test it there — as `src/components/markdownTokens.js` was split from
   `MarkdownText.jsx`. Tests must make **no** real network/DB calls.
Lint (`npm run lint`, flat config in `eslint.config.js`) treats correctness
rules as errors and stylistic ones as warnings, so a red lint means a real bug;
fix errors before pushing rather than relaxing the rule (only loosen a rule for
a genuinely intentional, repo-wide pattern, like the existing `allowEmptyCatch`).

**Adding a supported LP store corporation** — single source of truth:
`functions/api/lp/_corps.js` (the `LP_CORPS` map) plus `functions/api/lp/
corps.js` (the `GROUPS` array bucketing them into the UI dropdown). The
frontend fetches `/api/lp/corps` once at mount via `src/lib/corps.js`
(`useCorpGroups`) so both LP tabs stay in sync without duplicating data.

**Database hygiene (20260902_review_hardening.sql)** — Supabase's advisors
(`get_advisors` via the MCP, or the dashboard) are worth re-running after a
schema change. That migration covered what they flagged at 0.97.0: covering
indexes on the five unindexed foreign keys (`forum_reads.topic_id`,
`forum_subscriptions.topic_id`, `wh_connections.from_node`/`to_node`,
`wh_signatures.connection_id` — all on delete-cascade paths that were
sequential scans; `20261117_drop_wormhole_chains.sql` drops every `wh_*`
table with the retired Chain tab), `set search_path = public` on every SQL function (fourteen
WARN rows, belt-and-braces since nothing runs as anon), and the
`forum_distinct_authors` RPC. A new SQL function should declare
`set search_path = public` in its `create function`; a new FK should get an
index in the same migration.

**Adding a database table** — add a new `supabase/migrations/
YYYYMMDD_description.sql` file (`create table if not exists`, enable RLS, no
anon policies). Migration files are the source of truth, but they are not
auto-applied — the table must also be created in the live Supabase project for
the feature to work. **Verify the apply**, don't assume it: an unapplied
migration does not fail loudly, it degrades. A missing table reads as
PostgREST 404 and every fail-open default takes over (a missing
`corp_doctrine_meta` left `rev` pinned at 0, so the doctrine save guard
silently stopped guarding, and left the sales-ingest TTL marker unwritable, so
a job budgeted for four runs a day ran on every 5-minute tick); a missing
column reads as 400 on just the statements that name it. Both look like a
working app from the outside and show up only in the Supabase logs.

**Checking the result of a Supabase write** — `supabase-js` **resolves** on a
database error and hands it back as `{ error }` on the response; it throws only
for transport failures. So `try { await db.from(t).upsert(rows) } catch {}`
sees nothing on a constraint violation, a timeout or a missing table, and the
code walks on believing it wrote. That is exactly how a 500 on
`system_activity_history` went unnoticed while the Map tab quietly lost hours
out of its 24h window. Destructure the error and act on it — at minimum
`console.warn` — for any write whose loss isn't self-correcting on the next
read. Cache writes that a subsequent miss would simply redo are the one place
ignoring it is reasonable, and there are ~47 of those; a write that is the
*only* chance to record something (an append-only history row, a TTL marker, an
audit trail) is not one of them.

**Member-data privacy (0.105.0)** — `/api/characters/*` and the member-scoped
`/api/industry/*` endpoints take **no leader branch**. `isLeader` must not
appear in any file that reads member asset, wallet, net-worth or industry data;
adding one is the feature being removed. Leadership's visibility into all of
this is exactly one thing — the alt→main mapping, which they already had before
any of it existed, and which surfaces as the "alt of X" chip on Admin →
Members.

Every one of those endpoints derives its filter from the verified JWT via
`characters/_gate.js`'s `memberDataGate`; **nothing the client sends is ever
used as a filter**. A `?characterId=` is intersected with the caller's cluster
(`narrowCluster`), never substituted, and an out-of-cluster request yields an
**empty result, not a 403** — a 403 would be an existence oracle. What stops
member A reading member B's assets by guessing an ID is therefore structural:
JWT `sub` → `characterCluster` → one indexed read, and guessing B's ID produces
an empty intersection. `characterCluster` fails **closed**, so a Supabase blip
narrows access rather than widening it.

The one deliberate exception is `/api/industry/pool`, which is corp-scoped
because that is the point of it — and whose own contract (opt-in per character,
a blueprint list and a name, **never a location**) is asserted by
`industry/_pool.test.js` rather than merely documented.

**Guests with the Industry add-on (0.108.0) sit under exactly this rule**, not
beside it: they pass the same gate and get the same cluster-from-their-own-JWT,
and leadership sees their characters' filing and nothing else — the same as a
member. A new endpoint in this family gets guests for free through
`memberDataGate`; one that must stay corp-only (like the pool) calls
`verifyEveAuth` without `guestFeature`. And any write that is read back
corp-scoped (the audit log above all) takes `homeCorpId(auth, env)`.

**Upgrading the fit engine (Fleet Comp)** — `@eveshipfit/dogma-engine` and
`@eveshipfit/sde` are pinned to **exact** versions in `package.json` and move
**together**: an engine reads one SDE format. Bump both, run `npm test` — the
real-engine block in `fitStatsLogic.test.js` calculates real fits and fails if
an attribute ID moved — then `npm run build` and check `dist/assets/` still
holds one `esf_dogma_engine_bg-*.wasm` and one `sde.dat-*.gz`. A new EVE
expansion that renames modules shows up as "unknown type X" on that pilot's row
until the SDE package is bumped; nothing else breaks.

**Adding a guest add-on** — a key in `functions/api/_guest.js`'s
`GUEST_FEATURES` (label only; the registry grants nothing by itself), the same
key → its tabs in `src/lib/guestFeatures.js`'s `GUEST_FEATURE_TABS` (the mirror
test fails the build if the two drift), and `verifyEveAuth(…, { guestFeature:
"<key>" })` on **every** endpoint the feature opens. Admin → Guests picks the
new chip up from the API's `available` list with no UI change. If the feature
stores anything polled or read on the guest's behalf, it needs a lapse story —
the character sweep's `guest_character_id` + `suspended_at` is the pattern.

**Alt→main folding** — read the map once per request with `loadMainMap` from
`functions/api/_mains.js` and fold with the pure helpers (`foldToMain`,
`foldFn`, `foldIdFn`); never call a resolver per row, since these run inside hot
aggregation loops. `loadMainMap` fails **open** (falls back to the frozen
`projects/_alts.js` map, so a DB blip shows less-folded leaderboard rows) while
`characterCluster` fails **closed** — a projection helper degrading shows fewer
folded rows, but an authorization helper degrading the same way would *widen
access*. `projects/_alts.js` is **frozen as a fallback only**: do not add
entries to it. The three consumers that take a fold function as a parameter
(`pvp/_corpstats.js`, `admin/intel/_intel.js`, `admin/outflow/_build.js`) are
why the 0.105.0 migration was cheap — preserve that seam.

**Adding a leadership-gated write** — call `verifyEveAuth` then `await
isLeader(...)` in the endpoint (note: `isLeader` is async — it consults the
`admin_users` table); the frontend should still render the control for
everyone and let the 403 surface, matching the existing SRP/fund pattern.

**Adding a new Discord-managed role** — insert a row into `title_role_map`
(via the Admin tab → Role Map) or `militia_role_map` (Admin → Role Map →
militia section). The sync engine automatically adds the new role ID to its
"managed set" — no code change required. Only roles in that managed set are
ever added or removed by the app, so adding a role and later removing the
mapping cleanly stops managing it (existing role assignments are left in
place; the next sync won't touch them).

**Adding a runtime admin** — Admin tab → Admins sub-tab → enter character
name. Env-listed admins (from `EVE_LEADERSHIP_IDS`) appear in the list but
aren't removable through the UI — edit `wrangler.jsonc` and redeploy to
change them.
