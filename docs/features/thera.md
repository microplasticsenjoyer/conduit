# Thera (EVE-Scout)

> Feature reference, split out of `CONTRIBUTING.md`. The cross-cutting rules it
> relies on (auth tiers, member-data privacy, caching, checking Supabase
> writes, the subrequest budget) are in `CONTRIBUTING.md` and `docs/reference/`.
> **Update this file in the same commit as any change to the feature.**

## Overview

- **Thera** — every live wormhole connection around **Thera** and **Turnur**, read
  from [EVE-Scout](https://api.eve-scout.com/v2/public/signatures)'s one public
  endpoint, plus per-member **watch rules** that ping Discord when a new matching
  hole is scanned. Corp-only (not guest). Three views: the sortable/filterable
  **connection list**, **My Alerts**, and — leadership only, gated on the server
  too — **Alert health**, every watch rule in the corp run against the live
  connection list so a rule that *cannot* work is visible without asking its
  owner to read their filters out (owner with no linked Discord, a settled rule
  that has never matched anything, a rule broad enough to trip the per-tick cap).
  It reads the cached snapshot with `readSnapshot`, **not** `getSnapshot`: a
  stale snapshot is the one signal that says the cron has stopped, and a
  refresh-on-read would erase it in the act of looking for it. Rules carry
  `last_matched_at`, stamped by the cron off `outcome.matched` (not `alerts`, so
  an overflow tick doesn't make a working rule look broken) — the only record
  anywhere that a *rule* ever fired, since `notified` remembers signatures. Upstream carries a coarse
  `in_system_class` and nothing else about the destination, so effect / statics /
  shattered are joined in from `wh/_space.js`'s `systemInfo` — which is what lets
  a rule say "a C5 Pulsar with a C5 static" when the upstream payload cannot
  express it. Rules AND across fields and OR within one. The alert path is the
  app's **first and only Discord message post** (`postChannelMessage`); everything
  else Discord-side is roles/nicknames. Three anti-spam rules in
  `thera/_match.js` are load-bearing rather than polish: a first run with no prior
  snapshot records what it saw and announces **nothing** (otherwise tick one fires
  ~30 pings), every new signature is remembered **whether or not it matched** (so
  creating a rule can't fire for holes already up), and more than
  `EVESCOUT_MAX_ALERTS_PER_TICK` matches collapses to one summary message.

## Tab

| Tab (`?tab=`) | Component | Reached via | Notes |
|---|---|---|---|
| `thera` | `Thera.jsx` | Navigation → Routes → Thera (an inner tab of Routes since 0.151.0, `route-planner.md`; its `?tab=` is unchanged) | EVE-Scout Thera/Turnur connections + per-member Discord watch rules (**corp-only, not guest** — wormhole-route intel). Three views via `&view=connections\|watches\|health` (the last leadership-only, filtered out of the switcher for everyone else and bounced back to Connections on a stale deep link — the endpoint is the real gate), plus `&q=` / `&hub=` (own `replaceState` routing through `lib/urlParams.js`). Reads `/api/thera/*`; the browser never calls EVE-Scout directly, so the CSP `connect-src` allow-list is untouched. React-free logic in `theraLogic.js`; class colors reuse `whClasses.js`'s `classSuffix` so every class has one fixed hue. |

## API

### Thera / EVE-Scout

All **corp** tier — `verifyEveAuth(request, env)` with **no** `allowGuest`. The
upstream data is public, but wormhole routes are exactly the intel a hostile
wants, and the watch rules are per-character.

| Route | Methods | Auth | Purpose |
|---|---|---|---|
| `/api/thera/signatures` | GET | corp | `?refresh=1` forces a re-poll. The live Thera/Turnur connection list, enriched and sorted by time remaining. Echoes `fetchedAt`, a `degraded` flag (last poll failed, this is the previous list) and `notificationsEnabled` (false when `EVE_SCOUT_CHANNEL_ID`/`DISCORD_BOT_TOKEN` are unset, so the tab can say so rather than letting someone write a rule that can never ping). `hoursLeft` is recomputed from `expiresAt` on the way out — the stored value drifts by up to the TTL between polls. |
| `/api/thera/watches` | GET/POST | corp | GET = the **caller's own** rules + `maxRules`. POST creates one, capped at `EVESCOUT_MAX_RULES` (409 past it). Not leader-gated: a watch rule is personal config. |
| `/api/thera/test-alert` | POST | corp | Posts a sample alert to the configured channel mentioning **only the caller**, built from a real cached signature. Exercises the production path (`postChannelMessage` → `formatAlert`), so one click proves the channel ID, all three bot permissions and that the caller's own mention resolves — the four ways alert setup fails identically (no ping ever arrives). Translates the status into the fix: 403 → missing permission (usually Embed Links), 404 → wrong channel ID. Rate-limited (`thera-test` bucket) because it writes to a shared channel. |
| `/api/thera/health` | GET | **leader** | Every watch rule in the corp, judged against the live connection list: per rule `matchesNow` (+ a few example systems), `lastMatchedAt`, `discordLinked` and `flags`, plus corp `totals` and pipeline-level `warnings`. Three indexed reads, no upstream call, no cache. Reads the snapshot with `readSnapshot` so the stale-snapshot warning isn't destroyed by looking; expired holes are dropped before matching. Not audited — it's a read, and the leader-only write it pairs with (deleting someone else's rule) already is. |
| `/api/thera/watches/:watchId` | PATCH/DELETE | owner or leader | PATCH is a partial update — an omitted field is untouched, an explicit `null` **clears** it (clearing a filter is how a member widens a rule, so the two must not read alike). A leader deleting someone else's rule is audited `THERA_WATCH_DELETE`; deleting your own is not. Another corp's rule reads as 404, not 403 (the forum convention). |

Feature helpers: `thera/_evescout.js` (`fetchSignatures` — UA + `If-None-Match` +
8s timeout; `readSnapshot`/`writeSnapshot`/`getSnapshot` over the shared
`universe_overlay_cache` row), `thera/_match.js` (**pure** — `enrichSignature`,
`matchesRule`, `diffSignatures`/`matchWatchers` (the two halves of
`selectNotifications`, split so the cron can diff without a DB read),
`pruneNotified`, `groupWatchers`, `formatAlert`, `formatOverflow`,
`staticClasses`, `normalizeShipSize`, `hoursLeft`),
`thera/_helpers.js` (`validateWatch`/`serializeWatch`, pure + unit-tested),
`thera/_health.js` (**pure** — `evaluateRule`/`evaluateWatches`/`buildAlertWarnings`/
`isUnfiltered`, the Alert health judging; a paused rule is matched with `enabled`
forced on, since matchesRule short-circuits it to 0 and "paused, and would be
catching two holes right now" is the sentence that gets it unpaused) and
`thera/_cron.js` (`runEveScoutWatch` + `stampMatched`).

**`runEveScoutWatch`'s ORDER is load-bearing.** `diffSignatures` and the
`writeSnapshot` that persists `notified` run **before** the channel and rules
checks, so the seen-set advances on every tick — including ticks with alerts
switched off or no rules written. They used to sit after those early returns,
which froze `notified` for the whole pre-setup period and made the first tick
with a channel *and* a rule treat every live hole as new (measured: four
spurious pings for an `any C5` rule, a 28-hole summary for a broad one). The
pure matcher implements "adding a rule isn't a spam button" correctly; the job
returned before reaching it. `matchWatchers` — and the `evescout_watches` read
that feeds it — then sit behind `if (!fresh.length) return`, which is ~90% of
ticks at the observed ~0.1-new-holes-per-tick turnover.

**Watchers, not mention strings.** `formatAlert`/`formatOverflow` take
`[{ discordId, characterId, name, label }]` — one per matching *rule* — and
`groupWatchers` collapses them per person, keyed on Discord ID (falling back to
character ID for someone unlinked). That is what makes a hole three people watch
one message naming all three, and what stops a member's two matching rules — or
their main and alt, which share a `discord_user_id` — appearing twice. A watcher
with a null `discordId` is named in the embed with a "link Discord" nudge rather
than dropped: they asked for the hole, and silently omitting them left them with
no way to learn why they were never pinged.

**Two details that look like polish and are not.** `formatAlert` pins
`allowed_mentions` to `{ parse: [], users: [...] }`: system names, region names
and hole codes in the embed are third-party text, and without this a crafted
value could turn an alert into an `@everyone`. And `matchesRule` **fails** a
`min_ship_size` filter when the size is unknown rather than passing it — someone
who asked for xlarge is trying not to hear about holes their ship can't use, and
"we couldn't tell" is not a yes.

**The snapshot row is written by two callers**, the cron and any tab read that
finds it stale. Both must carry `notified` through unchanged — a write that
dropped it would make every live hole look new to the next tick, so one stray
page view would spam the channel. `getSnapshot` is the only writer on the read
path and preserves it by construction.

## Schema

EVE-Scout watches: `evescout_watches` (one row per member watch rule — `corp_id`,
`character_id`/`character_name`, `label`, `hub`, and the array filters `systems` /
`classes` / `effects` / `statics` / `regions` plus `min_ship_size` and `enabled`;
indexed `(corp_id) where enabled`, which is the cron's read; plus
`last_matched_at`, stamped by the cron for every rule that matched a fresh hole
— the only per-rule record that an alert ever fired, and what lets Admin-side
Alert health tell a correct-but-specific rule from one with a typo in it). Every array column
is AND-ed against the others and OR-ed within itself, and an empty array is a
**wildcard** — invert that and every rule silently matches nothing. **Not a
cache**: nothing prunes it, it is member-authored config, and it is annotated
`permanent` in `admin/_usage.js`'s `RETENTION_KNOBS` so Admin → Usage never
reports it as an unpruned leak. The live signature list and the announced-ID set
live together in **one** `universe_overlay_cache` row (`evescout:snapshot`), not
a table of their own.
