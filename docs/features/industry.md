# Industry and member characters

> Feature reference, split out of `CONTRIBUTING.md`. The cross-cutting rules it
> relies on (auth tiers, member-data privacy, caching, checking Supabase
> writes, the subrequest budget) are in `CONTRIBUTING.md` and `docs/reference/`.
> **Update this file in the same commit as any change to the feature.**

## Overview

- **Industry** — per-member asset, wealth and manufacturing tools over the
  characters a member has added to their account (Profile → My Characters).
  Sub-tabs: **Net worth** (wallet + assets at Jita sell + sell orders at the
  member's own listed price + buy escrow, per character and combined, with a
  carry-forward history chart — plus, since 0.111.0, an **entered PLEX vault**
  and **opted-in alt-corp wallets**, see `/api/characters/networth`), **Assets** (search every hangar at once),
  **Blueprints** (library + optional build cost vs. Jita margin), **Jobs**
  (industry jobs incl. delivered ones) and **Shared pool** (blueprints members
  opted into sharing corp-wide).
  **MEMBERS-ONLY, ENFORCED SERVER-SIDE, AND LEADERSHIP IS NOT AN EXCEPTION** —
  see "Member-data privacy" in CONTRIBUTING.md. Since 0.108.0 "members" also
  means a **paid guest whose grant carries the Industry add-on**: same gate, same
  cluster-from-the-JWT rule, their own characters only — and **not** the Shared
  pool, which stays corp-only (hidden via `Industry`'s `corpMember` prop, 403'd
  by `pool.js` regardless). A guest-added character is read only while that
  guest stays entitled; see the guest-lapse paragraph under the character sweep. The filter for every read is the
  caller's *character cluster*, derived from the verified JWT by
  `characters/_gate.js`; nothing the client sends is ever used as a filter, and
  an out-of-cluster `?characterId=` yields an empty result rather than a 403
  (a 403 would be an existence oracle). This ships one release after Admin →
  Outflow, which was about watching for theft on the *corp* side; the access
  model and the copy both exist to make that difference unmistakable.
  Valuation follows `sumFits`' discipline, never `valueKillmail`'s: an unpriced
  item is counted as `missing`, never folded in as zero, and a capture where
  nothing priced writes no row at all. Build costs deliberately under-claim in
  four places (ME only with no structure/rig bonus, manufacturing recipes only,
  no fee without a real cost index, null margin on any unpriced material) —
  `industry/_build.js` documents each.
- **Net worth → What it is made of** (0.131.0): under the tiles, one bar per
  component (wallet, assets, sell orders, buy escrow, PLEX vault, corp
  wallets), longest first, with its figure and share — `industryLogic.js`
  `networthComposition`. Single-color bars rather than a six-color stack: the
  lengths are what is compared and every row is named. A component whose
  figure is null is **listed as not read**, never drawn as zero —
  `combineSnapshots` returns `walletBalance: null` when no character's wallet
  was read, and `walletUnread` (how many are missing) otherwise; hidden with
  fewer than two components.

## Tab

| Tab (`?tab=`) | Component | Reached via | Notes |
|---|---|---|---|
| `industry` | `Industry.jsx` | Trade menu | **Members-only**, plus guests granted the **Industry add-on** (0.108.0 — `GUEST_FEATURE_TABS` in `lib/guestFeatures.js`), who get every sub-tab but `pool`: App passes `corpMember={auth.isCorpMember}` and the tab drops sub-tabs marked `corpOnly`. Sub-tabs `overview` (default, net worth + `NetWorthChart.jsx` + the **Corp wallets** and **PLEX vault** sections (0.111.0 — `CorpWallets` / `PlexVaults`, exported for the render test; both write through `PATCH /api/characters/:id`, a corp's switch PATCHing every character that reads it) + the exclusions disclosure) / `assets` / `blueprints` / `jobs` / `pool`, round-tripped through `&isub=` with `lib/urlParams.js`'s **merge** helpers — the Doctrines pattern, not App's `?sub=` machinery, because this tab owns its own `&q=` and `&days=` and App's other sub-tab handlers *rebuild* the query string. Reads `/api/characters/*` + `/api/industry/*`. Since 0.107.0 Assets / Blueprints / Jobs go through one `usePagedList` hook with **Load more** (which resets to page 0 whenever the query changes; the asset and blueprint reads gained unique tiebreakers so separately-fetched pages can't repeat or skip a row) — the endpoints always paged at 100 with `hasMore` and nothing read it, so lists and the asset CSV silently stopped at 100 — plus a per-character picker (`&char=`, shown only with more than one tracked character, sent as `?characterId=`, which the endpoints intersect with the cluster) and `onNavigate` from App so every "go to Profile" hint is a real link. Pure logic in `industryLogic.js`; `industryRender.test.js` mounts the tab, the chart, `CorpWallets`, `PlexVaults` and the Profile card through `react-dom/server`. `NetWorthChart.jsx` is deliberately **not** a reuse of `IncomeCharts`' `CumulativeBalanceLine`: that one is zero-centred (an income series crosses zero), which for an always-positive clustered series wastes half the canvas and draws a 10% move flat — so this one lifts the floor and **says so** via `chartDomain`'s `zeroBased` and a caption, since a silent axis starting at 900 B makes a 2% wobble look like a collapse. Carried-forward points draw hollow: "no new reading" and "unchanged" must not read alike. |

With no character read yet, the privacy line joins the "add one" notice, so an empty page carries one box (0.162.0).

## Frontend modules

`src/components/industryLogic.js` — the Industry tab's: `chartDomain` (the
**non**-zero-based net-worth domain, and the `zeroBased` flag that makes the
chart's caption obligatory), `networthDelta` (whose `pct` is **null** from a
zero start, because a change from nothing is undefined rather than infinite),
`sortAssetRows` (an unpriced row sinks in **both** directions — "we don't know"
does not belong above "this is cheap"), `assetCsv` (which writes the literal
`unpriced`, never a blank or a zero), `bpLabel`, `jobProgress` (driven by
`useNow`, so a countdown actually counts down), `jobStatusTone` and
`marginTone`/`fmtMargin` (a null margin gets its **own** tone, never the loss
tone — red would tell a builder a profitable build is unprofitable). Since
0.111.0 also `OPTIONAL_CHARACTER_CAPABILITIES` (mirror of the server's
`OPTIONAL_CAPABILITIES`, which `missingCapabilities` skips), `isNpcCorp`,
`corpWalletState` (what the My Characters card says about a character's corp
wallet — `offer` only for a tracked character with `inCorp === false` in a
player corp, never on a tri-state `null`; `home`/`npc` say why a granted one
cannot count), `fmtPlex` and `plexPending` (an entered vault waits for the next
reading, and the panel says so rather than looking like the save did not take).
`pollErrorLabel` names a corp-wallet 403 as the missing **role**, since
"re-authorize" cannot fix it.

## URL parameters

- `?tab=industry&isub=<overview|assets|blueprints|jobs|pool>` / `&q=` /
  `&days=` / `&char=<characterId>` — deep-link an Industry view (`char` is the
  per-character filter, kept across sub-tabs). Managed inside `Industry` via
  `lib/urlParams.js`'s **merge** helpers (the Doctrines pattern), since this tab
  owns its own in-tab params and App's other sub-tab handlers rebuild the query
  string. Defaults stay out of the URL and switching sub-tab clears the params
  belonging to the one you left.

## API

### Characters & industry (members-only, plus Industry-add-on guests)

**The privacy model is the design here, so it comes first.** Every route below
derives its filter from the verified JWT via `characters/_gate.js`'s
`memberDataGate`, which resolves the caller's **cluster** (themselves, their
main, and every character filed under that main) with `characterCluster`.
Nothing the client sends is ever used as a filter: a `?characterId=` is
**intersected** with the cluster (`narrowCluster`), never substituted, and an
out-of-cluster request returns an **empty result, not a 403** — a 403 would be
an existence oracle telling a guesser which IDs are real. `characterCluster`
fails **closed**, so a Supabase blip narrows access rather than widening it.

**Guests (0.108.0).** `memberDataGate` calls `verifyEveAuth` with
`guestFeature: "industry"` (`INDUSTRY_FEATURE`, exported from `_gate.js` so
`link.js` and the sweep name the same key), so a paid guest whose grant carries
the Industry add-on passes — and gets exactly what a member gets: their own
cluster, derived from their own JWT, and nobody else's. Nothing below changes
shape for them except three things: `link.js` stamps `guest_character_id` on
the token it stores (see the sweep's guest-lapse paragraph); the
`shareBlueprints` PATCH 403s a non-corp caller (the pool reads sharers by the
corp's `corporation_id`, so a guest's opt-in could reach nobody, and a switch
that silently does nothing is worse than none); and every `recordAudit` here
uses `homeCorpId(auth, env)`, not `auth.corporationId`, or a guest's claim /
unclaim / main-change would be logged under their own corp and never shown.
`/api/industry/pool` stays **corp only**.

**`isLeader` must not appear in any of these files.** See the Member-data
privacy convention. The single exception to cluster scoping is
`/api/industry/pool`, which is corp-scoped by design and uses `verifyEveAuth`
directly — using the gate there would be the right tool answering the wrong
question.

| Route | Methods | Auth | Purpose |
|---|---|---|---|
| `/api/characters` | GET | corp+industry-guest | The caller's cluster with per-character tracking status. `suspended` (0.108.0) is a fifth state — a guest-added character whose guest is no longer entitled — checked **after** revoked and paused; the endpoint also **self-heals** stale suspensions on load (`suspensionRepairs`, pure + tested; writes nothing in the normal case, and reports a row as tracked only if its repair write landed). `revoked` is kept distinct from `untracked` deliberately: a grant EVE rejected is invisible from outside (the numbers simply stop moving) and the two have different fixes — one is "add a character", the other is "re-authorize", which `link.js` accepts idempotently. `paused` (0.106.0) is a fourth state and `trackingStatus` checks **revoked before paused**: both can be set, and only one has a fix the member must act on, so reporting "paused" over a dead grant leaves them flipping a switch that cannot turn anything on. Also carries capabilities, `lastPolledAt`, `pausedAt` and `shareBlueprints`, and since 0.111.0 `plexVault` (null = none entered) and `countCorpWallet` (read with a missing-column fallback, so an unapplied migration costs those two fields rather than turning every character "untracked"). **`inCorp` is TRI-STATE** (0.106.2) — `true`/`false`/**`null`**, from the pure `corpMembership`: `in_corp` is `not null default false` and so cannot on its own distinguish a character read and found outside the corp from one nothing has ever read, while the nullable `corporation_id` written by the same patch can. `MyCharacters.jsx` renders the tag on `=== false` only; the old `!c.inCorp` swept `null` in with it, which is how every claimed alt came to be labelled an outsider. Static route, so it wins over the `[characterId].js` sibling (the `/api/appraisal/stats` precedence). |
| `/api/characters/link` | POST | corp+industry-guest | `{ refreshToken }` — claim one of your own characters. The stored token records `guest_character_id` (the caller, when not in corp; null for a member, which also converts a guest-claimed character on re-claim) and clears `suspended_at`. **ONE GRANT, TWO JOBS**: the browser runs a dedicated EVE OAuth round trip (`GRANT_KINDS.character` in `eveAuth.js`) and hands the refresh token here with the *claimer's* session bearer, which both **proves ownership** (`identityFromToken` — its `tokenIsForClient` audience pin is what stops another EVE tool's token authenticating here) and **yields the polling token**, stored server-side and never returned. Capabilities come from the access token's own `scp` claim, not from six ESI probes for what the JWT already states exactly. Four conflict cases: already yours → **200, idempotent** (the re-authorize path, and it must not 409); claimed by a different main → **409 `alreadyClaimed`** naming the holder, since silently re-parenting moves someone's alt and with it who may read its assets; the target is itself a main with alts → **409 `isMain`**; claiming yourself → 200. **No override** since 0.107.0: the old leader `{ force: true }` filed the character under the *leader's own* main (the claimer is always the caller) and nothing in the UI sent it — a dispute is resolved with Admin → Members → **Unfile**, which the 409 message now names. The claimer's own main is read **directly** from their `discord_links` row and fails closed (500), never from `loadMainMap`: that map is cached a minute per isolate, and a claim from an alt filed moments ago in another isolate re-pointed the alt's own row at itself, splitting it from its main (`link.test.js` pins it). Rate-limited (`char-link`). After the `discord_links` upsert it calls `refreshCharacterMembership` (0.106.2) — one **public** ESI read, `.catch()`ed so a failed lookup never costs the member a grant they have already spent — because the row it writes carries no `corporation_id` and nothing else would ever write one for a character that has no session and no Discord link of its own. |
| `/api/characters/main` | POST | corp+industry-guest (own cluster) | `{ characterId }` — **Make main** (0.107.0). Static route, wins over `[characterId].js`. The target is narrowed to the caller's cluster (404 outside it); the caller's own `main_character_id` is read directly, never from the cached map, and `planMainChange` (`_mains.js`, pure) returns `noop` / `declare` (nothing filed — the caller declares themselves) / `swap`. A swap is **one** `update … where main_character_id = old or character_id = old`, so the old main, the target and every alt move together and a crash can never leave two mains or none; the one-level invariant holds by construction. Audited `CHARACTER_MAIN_SET` (like a claim — attribution is what leadership sees); the Discord nickname is re-pushed in `waitUntil`. Rate-limited (`char-main`). No leader branch. `main.test.js` is endpoint-level. |
| `/api/characters/:characterId` | DELETE/PATCH | corp+industry-guest (own cluster) | DELETE releases a character via `characters/_release.js`'s `releaseCharacter` (shared with Admin → Unfile so the order can't drift): drops the token row, unfiles it, then deletes its captured data — refusing (409 `isMain`) to orphan alts into a two-level chain. It **resets `share_blueprints`**: consent was given for a character being tracked, so a later re-claim must ask again. Audited `CHARACTER_UNCLAIM`. PATCH takes four independent fields, each validated only when **present** (the Thera watch-rule convention — the card sends one per click, and requiring both would let either switch silently restate the other). `{ shareBlueprints }` flips the opt-in. `{ tracking }` (0.106.0) pauses/resumes reading: **`tracking:false` sets `paused_at` FIRST, then purges** `character_assets`/`character_blueprints`/`character_industry_jobs` — the same ordering argument DELETE makes, since the reverse would let a sweep repopulate what was just deleted; a failed purge is reported as a 500 (pausing again retries it, because the purge runs unconditionally) rather than reported as a pause while the assets are still searchable. **`character_networth_history` is deliberately NOT purged** — those rows are moments that have passed and cannot be re-derived (the reason that table is in `BACKUP_TABLES` and its three siblings are not), so a reversible switch must not destroy them; the read path stops carrying them forward instead. `tracking:true` clears `paused_at` **and `last_polled_at`** so the stalest-first sweep takes it on the next tick — which is also simply true, since the pause purged what had been read. Resume 409s with `needsGrant`/`revoked` when there is no live grant, and the card sends the member to the consent screen instead. Since 0.111.0 also `{ plexVault }` (`parsePlexVault`, pure + tested: a whole number up to `PLEX_VAULT_MAX`; null, `""` and 0 all **clear** rather than store a 0) and `{ countCorpWallet }` (boolean). Both need a stored grant (409 `needsGrant` otherwise). A **changed** vault on a live character clears `last_polled_at` — re-sending the same number does not, or Save would keep a character at the head of everyone's queue — the resume reasoning — the vault is valued as part of the next reading, which nulls-first puts minutes away; `countCorpWallet` does not, since it is applied at read time. A 503 says the database needs the migration rather than surfacing PostgREST's schema-cache message. None of these fields is audited — `admin_audit_log` is a record of *leadership* actions, and putting a member's own privacy choices (now including the fact that they switched reading off) in front of leadership is the opposite of what the toggles are for. |
| `/api/characters/networth` | GET | corp+industry-guest (own cluster) | `?days=30\|90\|365\|730` (allowlisted, not clamped — the value becomes a date filter). Current figure, per-character breakdown, history series, `pending` characters, `paused` characters and `exclusions`. The series **carries forward** rather than zero-filling (a failed poll is not a day the member was broke), **never back-fills** before a character's first reading (a character added last week did not have that net worth last year), and **stops carrying a character forward past its pause day** (`buildSeries`'s `pausedOn` map — carry-forward is a claim that the last value is still true, fair for a failed poll and false for a character we were told to stop reading; the pause day itself still counts, since that reading was real). The current figure is the newest row **per character**, not the newest row overall, or a character polled an hour ago would speak for a cluster read yesterday and silently drop the rest — and a **paused character is excluded from it entirely**, listed under `paused[]` instead for the same reason `pending[]` exists (a total quietly missing a character is worse than one that says which). The two lists are kept separate: "we have never managed to read this" and "you told us to stop" have different fixes, and folding the second into the first reads as a fault to chase. `NETWORTH_EXCLUSIONS` is served in the payload rather than duplicated client-side, so the disclosure and the number it qualifies cannot drift. **0.111.0 — PLEX vault and alt-corp wallets.** The PLEX vault is **entered** (ESI has no endpoint for it at all) and is part of each row's `total_isk`. A corp-wallet reading is stored on the row but **never** in `total_isk`: two of a member's characters can read one corp, so only the read path can count it once — `current.totalValue` is `personalValue + corpWalletValue`, where `dedupeCorpWallets` keeps the newest reading per corp among rows the `corpWalletCounter` predicate allows (the member's `count_corp_wallet` switch, applied at read time to the whole series, and the home corp refused a second time). `corpWallets[]` lists every readable corp, counted or not, with the characters that see it — counted when **any** of them counts it, the same rule as the total, so the two cannot disagree. A **counted** corp's list balance is the newest reading among the characters that count it — the reading the total adds — and only an uncounted corp shows the newest overall. Also `plexVaults[]` (what the member entered; `notRead` for a character not in the current total — paused, or revoked with no reading in the window — and `revoked` only for one whose last reading, vault included, **is** in the total and stays there until it is re-authorized; each label must match the number beside it), `plexEligible[]`, `extrasAvailable` (false when the 0.111.0 columns are missing — the panel hides the editors; both reads retry without the new columns via `selectWithFallback`) and per-character `assetUnpricedItems` (the unpriced count without an unpriced vault, so the Assets column never sends anyone looking for their PLEX). The history is read with `readHistoryPages` — `.range()` pages of 1000, **newest first**, up to `MAX_ROWS` — because PostgREST truncates at ~1000 rows silently and the old ascending `.limit(4000)` would have dropped the newest readings, the ones the current figure is built from. It asks for **one row past** `MAX_ROWS` to know it truncated (a window holding exactly `MAX_ROWS` is complete), and a truncated read drops its **partial oldest day** — the cut lands mid-day, and a first chart point carrying only some characters draws a rise that never happened; `historyTruncated` says the oldest days were left off. A failed token read (other than a missing column) is a **500**, not an empty map: without it every paused character and switched-off corp wallet would come back into the total. Corp names come from one bulk read of `corp_ticker_cache`, with `getCorporationInfo` (ESI) only for misses, at most `MAX_CORP_LOOKUPS` per request — a page load must stay inside the 50-subrequest cap on a cold cache. |
| `/api/characters/assets` | GET | corp+industry-guest (own cluster) | `?q=&characterId=&location=&page=` — "where is my X". Ranked exact → prefix → substring → value. A search reads a bounded slice and filters in the Worker because names live in `item_cache`, not in this table, and echoes `truncated` at the ceiling rather than letting someone conclude they don't own the thing. **No structure probing on the interactive path** — an authed ESI call behind a keypress is the wrong trade. |
| `/api/industry/blueprints` | GET | corp+industry-guest (own cluster) | `?q=&characterId=&build=1&system=&page=` — the caller's library. With `build=1`, costs the page through `industry/_build.js` using `resolveBlueprintRecipes` + one `getPrices` call, with fees read from the member's existing `user_preferences` (not a second copy of the fee model). Echoes `basis` ("ME applied; no structure or rig bonuses") for the client to render next to every figure. |
| `/api/industry/jobs` | GET | corp+industry-guest (own cluster) | `?characterId=&status=active\|done&page=`. `jobState` trusts ESI's `status` over the clock — a cancelled job keeps its original end date, so reading the clock would count it down forever and then call it ready to collect. Delivered jobs are kept and served: ESI stops returning them and the ingest never prunes them, so "what did I build last month" has an answer nothing else can give. |
| `/api/industry/pool` | GET | **corp** (not cluster, **not** guests — the Industry add-on stops at the caller's own characters) | `?q=` — blueprints members opted into sharing. **The only endpoint in 0.105.0 that serves one member another member's data**, so its contract is stated rather than assumed: opt-in per character (`discord_links.share_blueprints`, default false), and it serves a blueprint list plus the owner's name — **no location, ever**. `toPoolRow` builds each row by **naming its fields** rather than spreading the DB row and deleting what should not go out (a spread-then-delete is one forgotten line from leaking a column somebody adds next year), the endpoint selects columns explicitly for the same reason, and `_pool.test.js` asserts the location key is **absent** from every output row — the strongest form that promise can take in code. It must never join to `character_assets` or `character_networth_history`, and never reads token material or emits anything from `eve_character_token`. No leader branch: a leader sees exactly what any member sees, which is what the toggle's copy promises. Since 0.130.0 the opted-in sharers are filtered by `liveSharerIds` to those whose grant the site can still read — not revoked, not suspended — so a leaver's last blueprint list no longer stays in the pool; that is a read of `eve_character_token` for `character_id, revoked_at, suspended_at` only, used as a filter and never emitted. `sharing` is still answered from the opt-in. |

## Schema

Member character data (0.105.0, `20260921_character_data.sql`): `eve_character_token`
(PK `character_id` — one stored offline refresh token per tracked character,
mirroring `eve_service_token`; `owner_character_id` is an audit trail, **not**
the access path, since the gate reads `discord_links.main_character_id` so a
later re-parent takes effect; `scopes` is its **own** capability vocabulary, not
`admin/_capabilities.js`'s — that one already contains `wallet` and `assets` for
the corp Director grant, and sharing it would make `hasCapability(x, "assets")`
mean two different grants depending on which table `x` came from;
`refresh_lock_at` is anchored on the PK so two *characters* can never contend;
`revoked_at` is set on a 400/401 from EVE and never on a transient 5xx — a
deliberate divergence from the Director path, which retries forever because an
admin is watching that one, and wrong for thirty tokens nobody watches;
`paused_at` (0.106.0, `20260921_character_tracking_pause.sql`) is the member's
own off switch and is **not** a weaker `revoked_at` — it splits the two
questions the schema had conflated, *filed* (`discord_links.main_character_id`,
leadership's view) from *read* (this column, the member's), so switching reading
off no longer costs a member their alt→main attribution. The grant is kept while
paused so resuming needs no second consent screen; since 0.108.0
(`20260926_guest_features.sql`) two more columns: `guest_character_id` — the
guest whose grant a guest-added character's reads ride on, null for every
member claim, and deliberately **not** FK'd to `guest_access` (revoking deletes
that row, and `on delete set null` would turn the guest's characters into
member claims polled forever on nobody's behalf) — and `suspended_at`, set by
the sweep when that guest is no longer entitled; **not** `paused_at`, which is
the member's own switch and must not be borrowed for "your access lapsed". The
partial poll index is now `eve_character_token_pollable_idx`,
`where revoked_at is null and paused_at is null and suspended_at is null`, plus
a partial `eve_character_token_guest_idx` on `guest_character_id` for the
renewal path; since 0.111.0 (`20261007_networth_plex_corp_wallets.sql`)
`plex_vault` — the member's **entered** account PLEX vault, null = none, CHECK
0..1e9 as a corruption rail behind the API's tighter cap — and
`count_corp_wallet boolean not null default true`, applied at read time only;
since 0.161.1 (`20261122_cached_access_tokens.sql`) `access_token`,
`access_expires_at` and `access_token_for` — the last refresh's 20-minute
access token, reused by `getStoredCharacterToken` until 10 minutes before
expiry while `access_token_for` (a SHA-256 fingerprint of the refresh token)
still matches; token material like `refresh_token`, never selected by any
endpoint and never backed up),
`character_assets` (**AGGREGATED** on `(character_id, location_id,
location_flag, type_id, is_singleton)` — unlike `corp_assets_current`, which is
per-`item_id` because its question is a *diff*. Net worth and search don't need
item identity, and aggregating makes a 10,000-unit Tritanium stack one row
instead of 10,000. **The tradeoff, stated:** per-item identity is gone, so
"where is my specific Loki named Thunderbolt" degrades to "you have 1 singleton
Loki in Jita 4-4". `location_id` is the **root** station/structure, resolved by
walking the container chain in memory at ingest), `character_blueprints`
(**PER item_id, deliberately unlike assets** — a BPO's identity *is* its ME/TE
and two BPCs with different run counts are different objects to a builder;
aggregating would destroy the only thing the library is for),
`character_industry_jobs` (PK on ESI's `job_id`; jobs are **mutable** — status
walks active → ready → delivered — so writes upsert-on-conflict-**update**,
never the killboard's `ignoreDuplicates`, and nothing prunes them because ESI
stops returning a delivered job and deleting it then erases the record of
something that happened), `character_networth_history` (PK
`(character_id, captured_on)`, the `usage_history` shape; `wallet_isk` is
**nullable** where the other three default 0 — "we did not read your wallet" and
"your wallet is empty" are different facts and the second is a claim; since
0.111.0 also `plex_units`/`plex_isk` — the vault as entered at that reading,
**in** `total_isk` — and `corp_wallet_isk`/`corp_wallet_corp_id`, a corp-wallet
reading kept **out** of `total_isk` so the read path can count each corp once) and
`location_name_cache` (PK `location_id`; station and system names are immutable
and kept forever — the `type_id_cache` rule — while structures carry a TTL and
a **negative** entry on a 403 so a citadel this character cannot see is not
re-probed every poll). Retention: `NETWORTH_RETENTION_MS` (2y) pruned by the
warzone cron; the other three are **replaced in place** by each poll and so are
bounded by what the member owns rather than by time — all six carry
`RETENTION_KNOBS` entries so Admin → Usage never reports them as leaks.
`character_networth_history` is in `BACKUP_TABLES` and its siblings are not: it
is a series of **moments that have passed** and cannot be re-derived, while
assets/blueprints/jobs are rebuilt from ESI in full by the next sweep.

## Background jobs

The member character sweep (`runCharacterSweep`) runs on the `6,36 * * * *`
tick after the outflow ingest, on one shared budget — see
`docs/reference/crons.md` (job 8) for the polling rules, the `starved` outcome
and why the order is load-bearing. This section covers what happens when a
character's guest grant lapses.

  **Guest lapse (0.108.0).** A character a paid guest added carries
  `eve_character_token.guest_character_id` (the guest whose grant it rides on;
  null for every member claim, and a member re-claim nulls it). Before spending
  a poll, the sweep reads `guest_access` **once per batch** — only when the
  batch holds a guest-claimed row, so a members-only tick pays nothing — and
  judges each with `guestEntitled` (the same rule `memberDataGate` applies).
  Not entitled (lapsed, revoked, or Industry unticked) → outcome `suspended`:
  one budgeted write sets `suspended_at`, the row leaves the query like a
  paused one (filtered in the query *and* in `selectPollBatch`, same
  rule-vs-optimization split) and **nothing is deleted** — renewal resumes
  without a second consent screen. Could not check (read failed, budget) →
  `deferred`: not read, **not** suspended on a guess, and — unlike
  `notAttempted` — the loop `continue`s, since the next row may be a member's.
  Neither stamps `last_polled_at` (`shouldStamp`), and `guestGate` runs
  **before** `budget.take(CHARACTER_POLL_COST)` so a character that won't be
  read never costs 13 subrequests (`_cron.test.js` pins that order).
  Suspensions clear three ways: leadership renewing / re-ticking Industry
  (`admin/_guestFeatures.js`'s `resumeGuestCharacters`), the guest re-adding the
  character (`link.js` writes `suspended_at: null`), and **`/api/characters`
  self-healing** on load (`suspensionRepairs`): the caller passed the gate, so
  any suspension it can see is stale — and a caller now **in corp** converts
  every guest-claimed row in their cluster to a member claim, which is how a
  guest who joins the corp keeps their characters read after the old grant
  lapses. The Industry tab loads `/api/characters` on mount, so opening either
  surface heals it.

  **Members who leave (0.130.0).** The same lapse story for member-claimed
  rows, which used to be polled daily forever for someone who could no longer
  log in. `findDeparted` judges the **person, not the character** — a member's
  out-of-corp alts are normal — so a row is suspended only when its whole
  cluster (itself, its main, everything filed under that main: the set
  `characterCluster` authorizes) is out of the corp. `departedMembers` (pure)
  decides that from `discord_links`, three-valued: a never-read row
  (`corporation_id` null — `in_corp` defaults false) is unknown, and unknown
  suspends no one. Nothing is suspended on stored flags alone: `confirmCluster`
  re-reads **every character of the cluster** from public ESI and
  `confirmDeparted` requires every read to come back naming another corp — a
  member's only in-corp character can be an untracked alt whose stored flag
  nothing refreshes. One failed read leaves everyone polled as before; the
  first character found in the corp ends the check and has its stale flag
  repaired (budgeted at `MEMBERSHIP_REFRESH_COST`). Every read is budgeted
  (one per tick with a due member row, a second only when one is itself out of
  corp, one ESI read per character of a cluster about to be suspended), and
  the check is skipped outright when it would cost the tick a poll; anything
  unaffordable or unreadable falls back to polling, because stalling every member on a blip is
  worse than reading a leaver one more day. The grant and last reading are
  kept. A returning member is resumed by `suspensionRepairs` on their next
  `/api/characters` load — which `lib/joinSync.js` makes for them the moment
  the browser sees them rejoin.
