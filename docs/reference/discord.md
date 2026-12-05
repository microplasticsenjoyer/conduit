# Discord integration

> Reference, split out of `CONTRIBUTING.md`. `CONTRIBUTING.md` keeps the short
> version of every rule here; this file keeps the detail.

Beyond the tabs, the app also acts as a **Discord identity provider** for the
corp: linked accounts automatically receive Discord roles that mirror their
in-game corp titles and Faction Warfare militia membership (and get their guild
nickname set to `[TICKER] CharacterName`), replacing the
role-sync that AllianceAuth used to handle.

## Discord integration

The app links each EVE character to a Discord user and pushes corp-title and
militia-derived roles into the guild, and renames the linked member to
`[TICKER] CharacterName`. The grant rules (`functions/api/_discord_sync.js`,
`computeDesiredRoles`):

1. Being **in the corp** grants the base "verified member" role (a row in
   `title_role_map` with a null `title_name`).
2. Being **in the corp** plus holding a mapped **in-game title** grants that
   title's role.
3. For an **out-of-corp** linked account, a special `title_role_map` row whose
   `title_name` is the `__guest__` sentinel grants a "guest" role. (The
   sentinel is guarded against ever applying to a corp member.)
4. Holding a mapped **militia** (Faction Warfare faction ID) grants its role —
   only for out-of-corp accounts, so allied militia members who linked
   previously stay recognised after they leave the corp.
5. A **manual override** granted from Admin → Members (stored in
   `discord_links.manual_roles`, kept identical across an account's rows like
   `applied_roles`) is unioned in unconditionally — it persists across syncs
   until removed via the same UI, shows in the roster immediately (the ✎
   dashed chip), and is revoked alongside mapped roles on member delete /
   last unlink.

Alongside roles, each sync sets the Discord guild **nickname** to
`[TICKER] CharacterName`, where the name + corp ticker come from the account's
**declared main** (`pickMainRow`, 0.105.0), falling back to the most recently
touched linked character when nobody has declared one. That fallback *was* the
whole function until mains became self-service, and it was always a proxy for
the question rather than an answer to it — "whichever character last re-synced"
is not "who this person is", so a member logging into their Jita alt to check a
price got their Discord nickname renamed to the alt. The deliberate
no-`updated_at`-bump in `syncDiscordUser` still matters, because an account that
has not declared a main still depends on it. Since 0.107.0 there is one more
case: a character claimed through My Characters carries no `discord_user_id`, so
when Discord was linked from an **alt's** session the declared main is not among
the account's rows at all. `externalMainId` (pure, tested) names the main the
rows share in that case and the sync reads that one row for the name and ticker
— reading its corp from public ESI first if it has none on record (a claimed
main's corp lookup is best-effort), and keeping the account's own row if that
fails, so the nickname never loses its `[TICKER]`.
The ticker is resolved via
`getCorporationTicker` (`functions/api/_corp_info.js`, 30-day Supabase-backed
cache); nickname failures are logged but never fail the role sync.

Implementation pieces:

- `functions/api/_discord.js` — low-level Discord REST helpers
  (`exchangeDiscordCode`, `getGuildMember`, `getGuildMemberDetail` (0.109.0 —
  the same one call, keeping `nick` as well as `roles`; `getGuildMember` is now
  a roles-only wrapper over it), `addGuildRole`, `removeGuildRole`,
  `listGuildRoles`, `setGuildNickname`, `postChannelMessage`). Has lightweight
  429-retry logic. `postChannelMessage` is the **only** write here that isn't
  role management — added for the Thera tab's EVE-Scout alerts and since
  0.97.0 also used by the SRP decision pings (`_srp_notify.js`) and the
  killboard feed (`killboard/_feed.js`), each behind its own optional channel
  var. It needs the bot
  to hold View Channel + Send Messages **+ Embed Links** on the target channel
  (Discord-side config, not code). Embed Links is load-bearing, not padding:
  every caller sends an `embeds` array and Discord 403s an embed from a bot
  without it, so a channel granted only Send Messages fails every post silently.
  Callers that mention anyone must also set `allowed_mentions` explicitly.
- `functions/api/_discord_sync.js` — the sync engine. `accountRoleInputs(rows,
  override?)` (0.108.1, pure + tested) is **the one copy** of "which corp /
  titles / militia / manual overrides does this account's set of rows add up
  to" — `syncDiscordUser` and `/api/profile`'s role table both call it (the
  Profile copy had drifted and ignored `manual_roles`); `override` lets Profile
  substitute the caller's live values for their stored row. `resolveNickname(db,
  env, rows, { log })` (0.109.0) is likewise **the one copy** of "which
  character's name + ticker is this account's nickname" — lifted out of
  `syncDiscordUser` so `/api/profile` can preview exactly what the sync sets; the
  sync passes `logSync` as `log`, the preview passes nothing. `syncDiscordUser`
  takes `opts.source` (`SYNC_SOURCES`: sweep / profile / link / unlink / admin /
  main / leadership — every caller passes one) and returns `nickname` /
  `nicknameError`. `logSync` is exported (the admin role override writes
  through it) and takes a structured `changes` — `{ added, removed, failed,
  source }`, role ids of what Discord **accepted**, never what was merely
  attempted — re-sending the row without it if the column is missing, since
  supabase-js resolves on that error and the old unchecked insert would have
  dropped every log row. `fetchTitles(token, id)`
  reads one EVE character's titles from ESI; `fetchCorpMemberTitles(token,
  corpId)` reads the **whole roster's** titles in one shot via a Director token
  (used by `/api/admin/refresh-titles`). `syncDiscordUser(db, env,
  discordUserId, opts)` reconciles one Discord account: pulls every linked
  character (main + alts), computes the desired role set, diffs against
  Discord's current roles, applies adds/removes, sets the `[TICKER] Name`
  nickname, and persists the result to `discord_links.applied_roles` and
  `discord_sync_log`. Only roles in `title_role_map` ∪ `militia_role_map` (the
  "managed set") are ever touched — manually-assigned roles in Discord are left
  alone. `revokeManagedRoles(db, env, discordUserId)` strips every managed role
  from a guild member (best-effort, logged) — called by the unlink path when
  the account's **last** linked character unlinks, since afterwards no sync can
  reach the account (and by the admin member-delete for the same reason);
  `computeUnlinkRevocations` is its pure, unit-tested core.
  `refreshCorpMembership(db, env, discordUserId)` re-reads every linked
  character's corp + militia from **public** ESI (`/characters/{id}/`, no
  token) and updates the stored `in_corp`/`corporation_id`/`faction_id` —
  called by the admin sync path so a member who changed corps doesn't stay
  reconciled against a stale flag until they log in themselves; membership
  flips are logged to `discord_sync_log` as `membership-refresh`.
  `computeMembershipPatch` is its pure, unit-tested core. The same read also
  picks up a **rename** (`computeNamePatch`, 0.128.2): `character_name` was
  otherwise only written when that character itself opened Profile or linked
  Discord, so a renamed alt nobody logs into kept its old name and nickname.
  (A rename is logged to the console, not `discord_sync_log` — the refresh runs
  inside the character sweep on a one-subrequest allowance.)
  `refreshCharacterMembership(db, env, characterId)` (0.106.2) is the same
  refresh keyed on the **character** instead of a Discord account, sharing one
  `refreshOneMembership` body with the above. It exists because
  `discord_links.in_corp` is `not null default false` and every writer of it
  needed that character to hold a session or a Discord link — which a character
  claimed through Profile → My Characters has neither of, so its row sat at the
  default and the card tagged corpmates **out of corp** as if it were a finding.
  Called by `characters/link.js` at claim time (never allowed to fail the claim
  — the member has already spent an EVE grant) and by the character sweep after
  each successful poll, which is what makes already-claimed characters
  self-heal within one `CHARACTER_POLL_TTL_MS` with no backfill.
- `functions/api/_corp_info.js` — `getCorporationTicker(db, corpId)`: corp
  ticker lookup (ESI `/corporations/{id}/`) behind a 30-day `corp_ticker_cache`,
  used to build Discord nicknames. Returns null on failure so the caller falls
  back to a bare name. `getCorporationInfo(db, corpId, { needName })` (0.109.0)
  returns `{ ticker, name }` from the same cache (which always stored the name —
  nothing read it); `needName` treats a nameless row as a miss, and is off on
  the ticker path so the nickname sync never spends ESI on a field it ignores.
- `functions/api/_militias.js` — militia ID → name table (server mirror of
  `src/lib/militias.js`).

Flow: Profile tab → click "Link Discord" → Discord OAuth → redirect to
`/discord/callback` → `useDiscordLink` POSTs `/api/discord/link` with the code
→ server exchanges code for Discord identity, upserts `discord_links`, runs
the first `syncDiscordUser`. The Admin tab can force a sync on any account (or
**Sync All** — the Members sub-tab fans the per-member force-sync out across
every linked account, deduped by `discord_user_id`, from the client so each
sync keeps its own subrequest budget). Both the single-member sync and Sync All
first POST `/api/admin/refresh-titles` to pull the whole roster's current
in-game titles via a Director token, so `syncDiscordUser` reconciles against
fresh titles instead of stale cached ones (it degrades gracefully to cached
titles if the caller lacks the Director scope). The Profile tab can request a
resync of just the caller. **Sync All is the on-demand bulk-resync path.**
Running around the clock alongside it is the **background sync sweep**
(`functions/api/_discord_cron.js`, `runDiscordSyncSweep`, dispatched from the
5-minute cron in `worker/index.js`): each tick force-syncs the few *stalest*
linked accounts whose `discord_links.last_synced_at` is older than ~24h
(`env.DISCORD_SYNC_INTERVAL_HOURS` overridable), running `refreshCorpMembership`
→ `syncDiscordUser` per account exactly like the admin per-member sync — so a
member who left the corp loses their verified-member + title roles automatically
(guest/militia roles are kept by design). **Background title sync:** when a corp
Director has enabled it (Admin → Members → *Background title sync*, storing an
offline Director refresh token in `eve_service_token` via
`/api/admin/director-token`), the sweep also refreshes the whole roster's
in-game **titles** once per hour before syncing (`TITLE_REFRESH_TTL_MS`, gated on
`eve_service_token.last_used_at`) — `getStoredDirectorToken` (`_eve_token.js`,
server-side PKCE refresh, no secret) → `fetchCorpMemberTitles` →
`writeCorpTitles` — so title changes for current members are applied
automatically. `writeCorpTitles` **must not write `updated_at`** (it did until
0.128.2): it touches every in-corp row hourly, and one shared stamp erases
`pickMainRow`'s fallback signal, exactly what the no-bump rule in
`syncDiscordUser` protects. With no token configured this is skipped and the sweep runs
against cached titles (title changes then still land only via Sync All). The
capture uses a **dedicated** OAuth grant independent of the Director's browser
session (EVE rotates refresh tokens, so sharing the session token would log them
out). The stalest-first ordering self-paces a full pass over ~24h and
respects the free-plan subrequest cap **without** a cursor table — the pure,
unit-tested `selectSyncBatch` helper picks each tick's batch. (An earlier
cursor-based sweep was scaffolded — a `discord_sync_cursor` table and reserved
`CRON_SECRET` — then dropped in `20260702_drop_dead_tables.sql`; this
reintroduction deliberately does **not** bring the cursor table back, leaning on
`last_synced_at` instead.)

**Sync on join (0.128.2).** The sweep reaches each account about once a day,
and titles are only written for rows already flagged `in_corp`, so a new
recruit used to wait ~24h for the member role and up to ~48h for title roles.
Now the browser's corp re-check (`useEveAuth`) calls `lib/joinSync.js`'s
`syncAfterJoin` the moment it sees the session flip from outside the corp to
inside: one `POST /api/profile/sync` (the Profile **Re-sync** button's
endpoint — live titles, forced reconcile). The server's corp check is cached
~5 min and may still see the old corp, so the endpoint returns the `inCorp` it
synced with and the client tries once more after `JOIN_SYNC_RETRY_MS` if that
was false — or if the `/api/characters` load it makes alongside (which resumes
a returning member's suspended characters) was refused with a 403, since a
pilot with no Discord link gets a 400 from the sync that says nothing about
their corp. It costs nothing in the steady state, and the sweep remains the
safety net for a pilot who never opens the site.

Discord: `discord_links` (one row per linked EVE character, with last-known
titles + applied roles + `manual_roles` (admin-granted override role IDs,
kept identical across an account's rows and unioned into every sync's desired
set); `discord_user_id` is **not** unique — main + alts
share it. **Since 0.105.0 it is also the CHARACTER REGISTRY** and carries
`main_character_id` (self-referencing FK), `main_claimed_at`,
`main_claim_source` (`seed`/`self`/`admin`) and `share_blueprints` — see
`20260921_character_mains.sql`. The table's name is misleading and it is
deliberately not renamed: it already *was* one row per `character_id`,
`/api/profile` upserts a row for any caller linked or not, and unlink nulls the
Discord columns rather than deleting the row — the right grain, index and
lifecycle, where a parallel table would duplicate `character_name` and add a
join to every read. **The NULL/self distinction is load-bearing**: `NULL` =
nobody has said anything, `main_character_id === character_id` = a declared
main, anything else = a declared alt — which is how the Profile card tells "no
alts linked yet" from "I am a main with three alts". The **one-level
invariant** (an alt's main must itself be a main) is not expressible as a CHECK,
so it is enforced three ways: the claim endpoint refuses both directions,
`foldToMain` does **one hop, never a loop** (a corrupt chain resolves to the
intermediate — wrong but *bounded*, versus a hung Worker in a hot aggregation
loop), and the seed migration's `do $$` self-check asserts no chains exist.
**`in_corp` has the opposite problem and needs the same care**: it is `not null
default false`, so it cannot say "nobody has looked" — and becoming the
character registry added a whole class of rows (claimed alts) that none of its
writers reach. Read it through the nullable `corporation_id`, which is written
by the same `computeMembershipPatch` and *is* nullable; `/api/characters`'s
`corpMembership` is the one copy of that rule),
`title_role_map` (title → role; the row with null `title_name` is
the base "verified member" role, and the `__guest__` sentinel `title_name`
maps an out-of-corp "guest" role), `militia_role_map` (FW faction → role),
`discord_sync_log` (append-only audit; pruned past
`DISCORD_SYNC_LOG_RETENTION_MS` (90d) by the warzone cron since 0.97.0; since
0.109.0 (`20260927_sync_log_changes.sql`) a nullable `changes jsonb` — `{
added, removed, failed, source }`, what the member's Recent Discord Changes
reads, NULL on older rows — and a `(character_id, created_at desc)` index for
that per-account read, which was otherwise a scan of 90 days of every member's
syncs), and `eve_service_token` (PK `corp_id` — one stored offline Director
refresh token so the background jobs can read corp titles **and ingest
killmails** unattended: `character_id`/`name`, the rotating `refresh_token`,
`scopes` (which of `titles`/`killboard` the grant covers — set on capture),
`last_used_at` (the cron's title-refresh TTL marker), `last_error` (**one
note shared by four jobs**, each prefixing its tag — `refresh:`, `titles:`,
`killboard:`, `sales ingest:`; a note is cleared **only by the job that wrote
it**, via `shouldClearNote` / `clearDirectorNote`, never by a successful token
refresh, which used to wipe it every five minutes), and
`refresh_lock_at` (the refresh-concurrency claim `getStoredDirectorToken` takes
before spending the rotating token, so two cron jobs can't double-spend it and
invalidate the grant — `20260803_service_token_lock.sql`), and
`access_token` / `access_expires_at` / `access_token_for` (0.161.1 — the
last refresh's 20-minute access token, reused until 10 minutes before expiry
without taking the lock; see `_access_token_cache.js` in
`backend-helpers.md`); written only
via `/api/admin/director-token` + the sweep, service-role only. Deliberately
excluded from the Admin backup export).

## Bot setup

One bot does everything Discord-side: role sync, guild nicknames, the Thera
tab's watch alerts, SRP decision pings and the killboard feed. They all authenticate with the same `DISCORD_BOT_TOKEN`, so
**adding alerts to an existing install needs no second bot, no new token, and no
re-invite** — only a permission grant on the alert channel.

The permissions the bot needs, and what breaks without each:

| Permission | Needed for | Without it |
|---|---|---|
| **Manage Roles** | Granting/revoking title + militia roles | Role sync fails |
| **Manage Nicknames** | Setting `[TICKER] CharacterName` | Nickname set fails (logged, non-fatal) |
| **View Channel** | Seeing the alert channel | The channel may as well not exist |
| **Send Messages** | Posting an alert | Nothing posts |
| **Embed Links** | Posting an alert *as an embed* | **Every alert 403s** — see below |

> **Embed Links is the one people miss.** Alerts are embeds, not plain text, and
> Discord rejects an embed from a bot that lacks this permission. A channel
> granted only *Send Messages* fails every post, silently and forever. (Discord
> also treats denying *Send Messages* as implicitly denying *Embed Links*, so
> the two always travel together.)
>
> Since 0.93.1 a failed post is recorded in **Admin → Audit** as a red ⚠ ERROR
> row carrying the HTTP status, so this is diagnosable in-site: `403` means a
> missing permission, `404` means the channel ID is wrong or the channel is gone.

**Role hierarchy matters too.** The bot can only manage roles positioned *below*
its own in Server Settings → Roles, and it can never rename the guild owner.
Drag the bot's role above every role it manages.

### Turning on Thera alerts

1. Pick or create the channel (e.g. `#thera-alerts`).
2. Enable **Developer Mode**: User Settings → Advanced.
3. Right-click the channel → **Copy Channel ID**.
4. Right-click the channel → **Edit Channel → Permissions → Add members or
   roles** → pick the bot (or its role) → set **View Channel**, **Send
   Messages** and **Embed Links** to green ✓. A channel-level override keeps the
   grant scoped to this one channel.

   > **A private channel — one with a 🔒 on its `#` — must be done this way.**
   > Private means `@everyone` is denied View Channel and only explicitly-added
   > roles or members get in, so granting the bot's role those permissions at
   > *server* level changes nothing: the channel override still hides it. The
   > bot has to be added to the channel itself. The symptom if you skip this is
   > a 403 that looks exactly like a missing Embed Links.
5. Put the ID in `wrangler.jsonc` as `EVE_SCOUT_CHANNEL_ID` and deploy. Set it
   in the file rather than the Cloudflare dashboard — Workers Builds redeploys
   from `wrangler.jsonc`, so a dashboard-only value is overwritten on the next
   push.
6. Open the Thera tab. The "alerts aren't configured" banner disappears once the
   worker can see the channel.

### Inviting a bot from scratch

Only needed for a fresh install. Discord Developer Portal → your application →
**OAuth2 → URL Generator** → scope **`bot`** → tick the five permissions above
(integer `402672640`). No privileged gateway intents are required: everything
here is plain REST, with no gateway connection.
