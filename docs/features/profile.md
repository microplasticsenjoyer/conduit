# Profile

> Feature reference, split out of `CONTRIBUTING.md`. The cross-cutting rules it
> relies on (auth tiers, member-data privacy, caching, checking Supabase
> writes, the subrequest budget) are in `CONTRIBUTING.md` and `docs/reference/`.
> **Update this file in the same commit as any change to the feature.**

## Overview

- **Profile** — per-member self-service: confirms EVE character + corp
  membership, links a Discord account via OAuth, shows the in-game titles and
  the Discord roles they should grant, and exposes a manual re-sync button.
  Also carries **My Characters** (`MyCharacters.jsx`, 0.105.0) — add any
  character you own (including out-of-corp alts) via a dedicated OAuth grant,
  declare your main, see per-character tracking status (`tracked` / `untracked`
  / `paused` / **⚠ re-authorize**), and **switches per character**: the
  blueprint-sharing opt-in and, since 0.106.0, **Tracking** on/off (plus, since
  0.111.0, a **Count its corp wallet** link for a character in another player
  corp — the opt-in `character_corp` grant — and a **Count corp wallet** switch
  once it is granted; both via `corpWalletState`). Those two
  act on different audiences and the card says so — Tracking is what the *site*
  reads, Share blueprints is what other *members* see. Tracking off pauses the
  poll and deletes the three replace-in-place tables while **keeping the grant
  and the filing**; the filing is the point, since that is the one thing
  leadership reads and `Remove` (which also unfiles) was previously the only
  way off. The switch is a `<button role="switch">` and not a checkbox because
  two of its four states aren't a toggle at all: `untracked` and `revoked` have
  no grant to resume, so pressing it opens EVE's consent screen — which is also
  the answer to "why is my main not tracked", since EVE issues the read
  permission per character and being signed in as one is not having authorized
  it. The
  card comes **after the character header and before Discord** in reading order (left column on a wide screen since 0.126.0) on
  purpose: titles and
  Discord roles are account-wide *unions* across every linked character, so
  reading them without first knowing which characters contribute is reading a
  union with no visible operands. (The header's **Titles** row is the
  signed-in character's own live titles, so it sits with that character.) Since 0.126.0 the page is a header card
  (character + status chips) over a
  two-column grid at ≥960px of `.profile` (a container query) — My Characters
  left, Guest Access / Discord right — with `ProfileView` exported for
  `profileRender.test.js`; Discord is ONE card (link, roles, re-sync, a folded
  Recent changes) where it was three. My Characters is one compact row per
  character (`CharacterRow`, exported): name, status, Tracking and a ▾ drawer
  holding Share blueprints / Count corp wallet / Make main / Remove; a problem
  (poll error, missing scope) is never behind the ▾. Rows are sorted main →
  needs attention → you → name and, past `CHARACTER_FILTER_MIN` (6), filtered
  by name and All / Tracked / Off / Attention — `needsAttention`,
  `characterSummary`, `sortCharacters`, `filterCharacters` in
  `profileLogic.js`; two rows across at ≥540px of card (620 until 0.156.0,
  which the ×1.25 desktop zoom kept out of reach on a 1440px screen), each row
  its own container so a narrow half hides the switch's label. The long how-it-works
  copy is a `<details>`; the privacy line stays above the Add button.
  **0.156.0 trims the card once the member has characters** (`compact` =
  loaded and non-empty): the pitch and the "EVE will ask…" note go (the note
  becomes the Add button's `title`, and both long texts move into the
  `<details>`), and the privacy answer is one line, still before the button.
  An empty card keeps the full pitch and privacy box — that member is still
  deciding. With the filter showing, its buttons carry the counts
  (`characterFilterOptions`) and the header's summary chips are hidden; without
  it, the chips stay. A tracked row's status is just "Read 12m ago" — the green
  switch already says tracking — and status lines wrap instead of ellipsizing.
  **The header (0.156.0)** holds the corp/militia chips, a Discord chip only
  when it needs action ("Discord not linked", "Roles out of sync"), and a
  **Titles** row (corp members only; the reauth / ESI-error states as one line)
  — the In-game Titles card is gone. **The Discord card** shows in-sync roles
  as chips (`compactRoles`), the Should have / On Discord table behind "Show
  the role table" and always when out of sync; Re-sync is a quiet ghost button
  (`btnQuiet`) when roles and nickname both match. Its copy leads with who can see the data
  **before** the button, because the member is about to be shown a consent
  screen for five new scopes one month after the corp built a theft-audit
  panel; `industryRender.test.js` asserts that ordering rather than just the
  presence of the text. Since 0.107.0 the card also has **Make main** (POST
  `/api/characters/main` — the main used to be whoever claimed first, so a
  member whose first login was an alt had their real main filed under it with
  no way back) and renders the two fields `/api/characters` had always returned
  and the card never showed: missing **capabilities** (`missingCapabilities`,
  e.g. no wallet scope, so net worth leaves out wallet ISK) and the poll's
  **`lastError`** (`pollErrorLabel`, which drops `budget` deferrals — a busy
  tick is not a failure), each with a Re-authorize link. Both helpers live in
  `industryLogic.js`; `CHARACTER_CAPABILITY_LABELS` is mirror-tested against
  the server's `CAPABILITY_NAMES`. Since 0.108.0 Profile also renders the card
  for a **guest with the Industry add-on** (`guest` prop): no Share blueprints
  switch (the pool is corp-only), no SRP/kill-folding copy, a line saying reads
  depend on the grant, and a `suspended` row state whose switch toasts "ask
  leadership to renew" rather than sending `tracking:false` — which would
  *pause*, i.e. purge, a character that is only waiting on a renewal. The
  guest's **Guest Access** card lists what the grant includes, and the time
  left on it (`timeLeftPhrase`, 0.129.0). Since 0.109.0
  the page also says three things about the member's Discord account: their
  corp by name + ticker on the EVE Character card; the `[TICKER] Name`
  **nickname** the next sync will set next to the one they have now
  (`nicknameLine`); and **Recent Discord Changes**, a filtered read of
  `discord_sync_log` naming which roles changed, when, and what triggered it
  (`historyLine`). Right after linking it also reports what the first sync did
  (`formatLinkResult`) — the link endpoint always returned it and the page
  dropped it.
  Reached from the character chip dropdown in the top-right on a desktop, and from the bottom tab bar's More sheet on a phone (0.163.0).

## Tab

| Tab (`?tab=`) | Component | Reached via | Notes |
|---|---|---|---|
| `profile` | `Profile.jsx` | Header chip dropdown | Header card (character, status chips, titles), then My Characters left and Guest Access / Discord right (0.126.0, wide main column — in `WIDE_TABS`). `ProfileView` is the loaded page, exported for `profileRender.test.js`. |

## Frontend modules

`src/components/profileLogic.js` (0.108.1; the My Characters list helpers `needsAttention`/`characterSummary`/`sortCharacters`/`filterCharacters` since 0.126.0, `characterFilterOptions` since 0.156.0) — the Profile tab's role table:
`visibleRoleRows` (folds away mapped roles that neither apply to the member nor
sit on their Discord account — for a guest, every corp title used to be a row
of dashes — but **never** a held role they shouldn't have, since that row is
what explains "out of sync", and never an unknown one) and `roleKindLabel` (the
old inline ternary printed "title" for the guest role); since 0.109.0 also
`historyLine` (one Recent Discord Changes line — who triggered it, which roles,
and a `warn` tone for anything lost or refused so a demotion never reads like a
promotion), `joinLabels` and `nicknameLine` (planned vs current nickname,
saying "unknown" rather than guessing when Discord couldn't be read).

- `discordLink.js` — `useDiscordLink(auth)` hook: Discord OAuth flow. Lives
  alongside `eveAuth.js`; the user starts the OAuth from the Profile tab and
  Discord redirects back to `/discord/callback`, which the hook handles on
  mount (exchanges the code via `/api/discord/link`, then cleans the URL to
  `/?tab=profile`). `linkDiscord` fetches `/api/discord/config` itself when the
  mount-time fetch hasn't landed or failed (0.108.1) — a click before it
  arrived used to say "Discord is not configured — contact the site admin".
  The pure `discordConfigProblem` keeps "couldn't reach the site" and "not
  configured" apart. Since 0.109.0 it also keeps `lastLink` (`{ username,
  sync }` from the link response), which Profile turns into the post-link
  message.

- `syncMessage.js` — `formatSyncResult(sync, { titlesWarning })`: turns a
  `/api/profile/sync` result into the user-facing message + tone (`ok`/`warn`)
  the Profile tab shows (React-free, unit-tested). `titlesWarning` appends the
  "titles weren't refreshed, the ones on file were used" caveat. Since 0.109.0
  it also reports the nickname a sync set (or that Discord refused it), treats a
  thrown sync (`{ error }`, how the link endpoint wraps one) as a failure rather
  than "already up to date", and `formatLinkResult` prefixes "Linked to X.".

## API

### Profile, Discord & guest access
| Route | Methods | Auth | Purpose |
|---|---|---|---|
| `/api/profile` | GET | any EVE login | Self-view: EVE character, current ESI titles, linked Discord account, computed-vs-applied roles, last sync time. `allowNonCorp` so guests/allies can see their link state. The role table (`roles: { memberFound, lookupFailed, inSync, roles[] }`) is built by the pure `buildRoleRows` in `profile/_roles.js` from **the same** `accountRoleInputs` + `computeDesiredRoles` the real sync runs (0.108.1) — it had its own copy of that derivation which never read `manual_roles`, so a leadership-granted role read "⚠ Out of sync" forever while Re-sync (correctly) kept it. Override roles no mapping names get their own `kind: "manual"` rows, labelled via one `listGuildRoles` call only when such a role exists (`needsRoleNames`). A Discord outage is `lookupFailed: true, memberFound: null` — it used to be `memberFound: false`, which told members already in the server to go and join it. A failed live titles read falls back to the caller's **stored** titles for the table, never to "no titles". Since 0.109.0 it also returns `character.corporationName`/`corporationTicker` (`getCorporationInfo`), `roles.nickname` (`nicknameStatus` — the `resolveNickname` plan against the member's current `nick` from `getGuildMemberDetail`; `matches` is null when either side is unknown) and `roles.history` (`describeSyncHistory` over the account's last `HISTORY_READ` (40) `discord_sync_log` rows, read with `select("*")` so an unapplied `changes` column can't 400 it). The history is a **filter** as much as a formatter: the daily sweep force-syncs everyone, so most rows are "+0 -0" and are dropped; repeated "not in the server" / nickname refusals collapse to one line; internal lookup errors are left out; a leadership override says "Leadership", never the leader's name (the audit log keeps that); pre-0.109.0 rows keep their bare "+N -M" counts, flagged as older entries. The member lookup, the history read and the nickname plan run in one `Promise.all`, and `listGuildRoles` is called only when an override or a history row names a role no mapping labels (`historyRoleIds` + `needsRoleNames`). All of it lives in `profile/_roles.js` (`roleLabelMap`/`historyRoleIds`/`describeSyncHistory`/`nicknameStatus`, pure + tested). |
| `/api/profile/sync` | POST | any EVE login | Force a `syncDiscordUser` for the caller's own linked account (`allowNonCorp` — out-of-corp accounts sync their guest/militia roles). A titles read that fails (403 — the guest-door login or an old token lacking the scope — or an ESI error) **no longer aborts the sync** (0.108.1): it syncs against the titles on file, exactly as the background sweep does, never overwriting them with `[]`, and returns `titlesWarning: "reauth"\|"esi"` for the UI to say so. Before, such a member could not re-sync even their base role. Also returns the `inCorp` it synced with, and is called automatically by `lib/joinSync.js` when the browser sees the session join the corp (0.128.2 — see `docs/reference/discord.md`). Rate-limited (`profile-sync`). |
| `/api/discord/config` | GET | anon | Returns `DISCORD_CLIENT_ID` for the frontend OAuth start. |
| `/api/discord/link` | POST/DELETE | any EVE login | POST exchanges an OAuth code + links Discord to the caller (reading titles first only for corp members — for anyone else it was a guaranteed 403, 0.108.1). DELETE unlinks — if it was the account's last linked character it first strips the app-managed roles from the Discord member (`revokeManagedRoles`, best-effort); if alts remain it re-syncs the account against them. `allowNonCorp` so allies can link. |
| `/api/guest/me` | GET | any EVE login | `{ inCorp, guestAccess, accessUntil, features }` — powers `useGuestAccess` (which tabs a non-corp character may see). `features` is the grant's hand-picked add-ons, `[]` unless the grant is active. |
