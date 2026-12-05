# Authentication (EVE SSO) and guest access

> Reference, split out of `CONTRIBUTING.md`. `CONTRIBUTING.md` keeps the short
> version of every rule here; this file keeps the detail.

- `eveAuth.js` — `useEveAuth()` hook: EVE SSO PKCE login, token refresh, corp
  membership check (see below). `login(tier)` and `authorizeDirectorToken()`
  share one `startAuthorize` + the pure `buildAuthorizeUrl`; they used to be
  byte-identical copies differing only in two storage keys. Also exposes
  `grantPending` (which dedicated grant is mid-return) — see the Authentication
  section for why App.jsx has to route off it — and, since 0.115.0,
  `loginReturn` / `clearLoginReturn`: `login(tier, { returnTab })` parks the tab
  a login started from (`pkce_return`, validated by the exported
  `normalizeReturnTab`), and App routes back to it once the callback lands,
  instead of every login ending on Doctrines. **The returned object is
  `useMemo`'d (0.108.1) and must stay that way**: two dozen components key a
  fetch on `[auth]`, and when this hook returned a fresh literal every App
  re-render (opening the palette, prefs hydrating, the admin check resolving)
  re-ran all of them — on Profile, a new `/api/profile` each time, i.e. an ESI
  read, a DB write and a Discord API call. Every function it returns is already
  a `useCallback`, so identity changes only when a field does;
  `eveAuth.test.js` asserts the memo and that every field is in its deps.
- `ssoScopes.js` — the **scope tiers** (React-free, unit-tested): `MEMBER_SCOPES`,
  `DIRECTOR_EXTRA_SCOPES`, `CHARACTER_SCOPES`, `CHARACTER_CORP_EXTRA_SCOPES`
  (0.111.0), `HUNTER_SCOPES` (0.115.0), `SCOPE_TIERS`, `normalizeTier`, `scopeForTier`. See
  the Authentication section for why the tiers exist.

- `admin.js` — `useIsAdmin(auth)` hook: asks `/api/admin/me` after login to
  decide whether to show the Admin tab, and again when the tab comes back into
  view (at most every `ADMIN_RECHECK_MS`, 30 min).
- `guestAccess.js` — `useGuestAccess(auth)` hook: asks `/api/guest/me` for
  a logged-in **non-corp** character (corp members skip it) to decide whether to
  show the guest tab subset or Profile only, and returns the grant's `features`
  (add-ons; `[]` unless the grant is active). `App.jsx` waits for it to resolve
  before bouncing a guest off their tab on first paint. It re-asks on tab
  return (at most every `GUEST_RECHECK_MS`, 5 min) and at the grant's own
  expiry instant (a timer off `accessUntil`; the server's answer wins, and the
  grant is closed on the clock only if the server can't be reached).
- `accessRecheck.js` — the pure timing helpers both hooks share (`recheckDue`,
  `msUntilExpiry`, `expiryTimerStep`, and `timeLeftPhrase` for the "12 days
  left" wording on Profile and Admin → Guests) and their intervals. Both hooks **retry a
  first read the server never answered** once (`ACCESS_RETRY_MS`) before
  reporting `ready` — one failed request must not read as "no access" — and a
  failed *background* re-check keeps the last known answer.
- `guestFeatures.js` (0.108.0) — React-free, unit-tested: `GUEST_BASE_TABS`
  (appraise / lp / pvp / hunter / warzone / map — every active
  guest; hunter since 0.115.0), `GUEST_FEATURE_TABS`
  (add-on key → the tabs it opens; **mirror** of the server's `GUEST_FEATURES`
  keys, held together by `guestFeatures.test.js`), `guestTabsFor(features)`,
  `filterTabOptions` (the group-aware tab-tree filter), `hasGuestFeature` and `guestTabsSentence`
  (the base tabs named by their menu labels — the copy on Profile's Guest
  Access card and Admin → Guests, both of which once left a new tab out). App computes each
  guest's tab list from these per render (`guestTabs` / `guestTabOptions`,
  memoised on the joined feature list). It only decides what to **show** —
  every endpoint an add-on opens re-checks the grant.

## Authentication (EVE SSO)

The entire app is gated. `App.jsx` shows `AuthGate` until the user logs in
**and** is a member of the configured corp.

**Frontend** (`src/lib/eveAuth.js`): PKCE OAuth flow against
`login.eveonline.com`. Tokens are stored in localStorage (`conduit:auth:` prefix).
`getAccessToken()` returns a valid access token, transparently refreshing via
the refresh token when expired. The hook also **pre-refreshes on
`visibilitychange`** when under two minutes remain, so the first click after an
idle spell doesn't stall on the round trip to EVE.

**Scope tiers** (`src/lib/ssoScopes.js`, 0.103.0; a fourth added in 0.105.0,
a fifth, `character_corp`, in 0.111.0, and a sixth, `hunter`, in 0.115.0).
`login(tier)` picks one — but only from `LOGIN_TIERS`, see `normalizeLoginTier`
below. **`guest`** is deliberately the empty string — the
authorize URL then omits the `scope` param entirely, because a blank value is
not the same request as no value. It is sufficient: the Discord `[TICKER] Name`
nickname is built from the character name carried in the login token itself plus
the corp ticker read from **public** ESI server-side, and the `__guest__` role
is a static `title_role_map` row, so an outsider who only wants their corp tag
needs no ESI permission at all. **`member`** is byte-identical to the old
single `SSO_SCOPE` constant, order included, so no existing member is ever asked
to consent to something new. **`director`** is the member set plus the four
corp-audit scopes, and is requested **only** by `authorizeDirectorToken()` —
those are corp-wide reads gated at ESI on the in-game Director/Accountant roles,
so a member granting them gets nothing, but they would still read as "read your
corporation's wallets and assets" on every member's consent screen. Scopes a
member cannot use are not scopes a member is asked for.

**`character`** (0.105.0) is the fourth set: the six scopes a member grants for
**one of their own characters** so the site can read its assets, wallet,
blueprints, industry jobs and market orders while they are offline (Profile →
My Characters). It is captured by `authorizeCharacterToken()` — a dedicated
grant whose refresh token goes straight to the server, never the browser
session — and it is **these scopes ALONE, not member + character**. The
inverse of the principle above applies: this token is stored and polled
unattended, so it carries the minimum that justifies storing it, and half the
member set 403s for an out-of-corp trading alt anyway. The accepted
consequence, documented rather than worked around: adding your own main means a
second consent screen even though you are logged in as it.

**`character_corp`** (0.111.0) is `character` **plus** one scope,
`esi-wallet.read_corporation_wallets.v1` (`CHARACTER_CORP_EXTRA_SCOPES`), so a
member can have the wallet of a corp of their own (an alt corp) counted in net
worth. Same `GRANT_KINDS.character` round trip and endpoint —
`authorizeCharacterToken({ corpWallet: true })` picks the tier (strict `=== true`,
because `onClick={auth.authorizeCharacterToken}` hands in an event) and
`link.js` simply stores what the token's `scp` covers. It is **opt-in per
character** and never what "+ Add a character" asks for: most characters are
not an Accountant of anything, and the principle above applies. Its capability
is `corp_funds` — **not** `corp_wallet`, since `wallet` would then be a
substring of it and the vocabulary test that makes whole-token matching
sufficient would rightly fail — and it is in `OPTIONAL_CAPABILITIES`, so the
card never reports it as "not granted". A Re-authorize on a character that had
it asks for it again; the plain grant would quietly drop it. ESI also needs the
in-game Accountant / Junior Accountant role (a Director or the CEO has both); a
403 there is reported as the missing role, not as a missing permission.

**`hunter`** (0.115.0) is a **login** tier, not a grant: exactly
`esi-location.read_location.v1` + `esi-ui.write_waypoint.v1` (`HUNTER_SCOPES`,
a subset of the member set — `ssoScopes.test.js` pins both). It exists for a
**paid guest** who wants the Hunter tab to follow them: the guest door grants
nothing, and asking an outsider for the member set to read their location
would be asking for all seven member permissions to use two. `useLocationTracking`'s
re-login asks for it whenever the caller is not a corp member
(`tier: auth.isCorpMember ? "member" : "hunter"`); a corp member re-logs in as
a member. Profile's upgrade banner treats `hunter` like `guest`, since a corp
member on either tier is missing the scopes their tabs read.

**Every grant returns through ONE callback URL, and that is why App.jsx routes.**
`SSO_CALLBACK_URL` is a fixed string (`https://your-site.example/?tab=inventory&sso=callback`)
because EVE matches the registered Callback URL **byte-for-byte** — there is no
second one and it cannot carry a per-grant return tab. App's `tab` is derived
from the URL *during render*, so rewriting the URL from `eveAuth`'s mount effect
cannot move it either (the effect runs after the state initializer). The result:
every dedicated grant comes back on a URL that names Doctrines (since 0.131.0
App starts that load on the landing page instead — `lib/landing.js`
`initialTab` — but it is still not where the grant was asked for). `eveAuth` therefore exposes
**`grantPending`** — the `GRANT_KINDS` key, set the moment the callback is
*recognised* and cleared when it settles — and App.jsx routes off that
(`character` → Profile, `director` → Admin → Members). It is deliberately the
**pending** flag and not the result: the exchange is two round trips, and
routing on the result means staring at the wrong tab until they finish. App also
deliberately does **not** consume `characterLinkResult` — `MyCharacters` owns
the toast and the reload and can only run either once Profile is mounted, so
clearing it in App would land the member on a card that never says what
happened. A new grant kind needs a branch in that effect or it lands on
Doctrines too. A plain **login** has the same problem and, since 0.115.0, the
same kind of answer: `login(tier, { returnTab })` stores the tab in
`pkce_return` (cleared on every error path), the callback surfaces it as
`loginReturn`, and App routes there and clears it. Only re-logins started from
a tab pass one (the Hunter's tracking consent, and the Jump
Planner's **📍 Me** when the scope is missing); the login screen
does not, so a fresh login still opens wherever the URL says.

`director`, `character` and `character_corp` are **grant-only**: `LOGIN_TIERS` holds just `guest`,
`member` and (0.115.0) `hunter`, and `normalizeLoginTier` resolves anything else to `member`.
Without that guard a future call site could hand `login()` a grant tier and
silently mint a session carrying none of the scopes the tabs read — a login
that half-works. `eveAuth.js` drives both grants from one `GRANT_KINDS`
registry (`director`, `character`) rather than the old fixed `_dir` PKCE
suffix; the keys stay fixed per kind because only one grant can be in flight
per browser and `state` is already per-attempt.

The granted tier is stamped onto the stored session as `scopeTier` and survives
refreshes via the `{ ...auth }` spread in `performRefresh`; `logout()` clears it
with the session. **An absent tier resolves to `member`, not `guest`**
(`normalizeTier`) — every session issued before 0.103.0 carries no tier and was
granted the full set, so defaulting the other way would make the whole existing
membership look scopeless overnight. `normalizeTier` also absorbs React's
SyntheticEvent, which an `onClick={auth.login}` site would otherwise pass in as
the tier. A corp member who picks the guest door gets a banner on Profile
offering the upgrade — never an automatic redirect, which is a login loop.

`esi-ui.write_waypoint.v1` (0.97.0) is in the member set for the maps' Set
destination; like the location scope it is optional — an older session keeps
working and the button detects the gap. The refresh is **single-flight** (`lib/
singleFlight.js`, shared with `sessionBearer`): EVE rotates the refresh token on
every use, so the parallel refreshes that fire on page load — `useSyncedPrefs`,
`useIsAdmin`/`useGuestAccess` and the open tab's own fetches all call
`getAccessToken` from their mount effects — used to mean one succeeded and the
rest got `invalid_grant`, which cleared the session and bounced the member to
the login screen on roughly every return visit past the ~20-minute token
lifetime. Only a rejected grant (400/401) ends the session now; a transient
failure propagates to the caller with the stored session left intact. The corp
ID to check against is fetched from `/api/inventory/config`; `isCorpMember`
compares it to the character's corp.

**Corp re-check.** The session's `corporationId` is captured at login and
tokens refresh indefinitely, so it would otherwise go stale (a pilot who
logged in before joining stayed clamped to Profile). On page load, and each
time the tab comes back into view, `useEveAuth` re-reads it from ESI's public `/characters/{id}/` — **browser to ESI, never
through `/api/*`**, so it adds no Worker requests — throttled per browser by
the `conduit:auth:corpCheck` stamp (`corpCheckDue`: hourly for a session already
seen as a member, every 5 minutes for a non-member; login writes the stamp).
`applyCorpCheck` returns null for an unchanged corp, and state is set only on
a change, so the memoised `auth` keeps its identity. A failed read changes
nothing. This is UI-only: the server checks the corp on every request anyway.

**Other tabs.** `localStorage` is shared between tabs and React state is not,
so `useEveAuth` listens for the `storage` event on `conduit:auth:eveAuth` and runs
`adoptStoredSession(prev, stored)`: it follows a logout, a login, a different
character, a corp change or a tier change made in another tab, and returns
`prev` itself for a mere token rotation (so the memoised `auth` keeps its
identity). `singleFlight` only covers one tab, so `performRefresh` also checks,
on a 400/401, whether another tab has already stored a rotated pair for the
same character and uses that instead of ending the session — looking twice,
`REFRESH_RACE_WAIT_MS` apart, because the winning tab may not have finished
writing yet.

**A session EVE ended says so.** A rejected refresh (400/401 with no rotated
pair to fall back on) clears the session and sets `ssoError`, which `AuthGate`
shows on the login screen. A logout racing a refresh is fatal too but sets no
message.

**403 wording.** `verifyEveAuth`'s 403 text comes from `_guest.js`'s
`guestDenialMessage`: "Not a corp member" for everyone on a corp-only endpoint
and for anyone with no grant; on a guest-reachable endpoint a lapsed guest is
told their access expired, and an active guest missing the add-on is told
which one. The status is 403 in every case, and a caller only ever learns
about their own grant.

**Backend** (`functions/api/_auth.js`):
- `verifyEveAuth(request, env, { allowNonCorp, allowGuest, guestFeature })` — reads the
  `Authorization: Bearer` token,
  **verifies the JWT signature against EVE's published JWKS** (cached an hour;
  a stale copy is kept on JWKS fetch failure to avoid locking everyone out
  during a brief outage), then runs the pure `checkEveClaims` (issuer, audience,
  expiry, character subject — see below) and takes the character ID from it,
  fetches the character's corp + faction from ESI (cached in-memory per
  character for 5 minutes — the tradeoff is that corp-leave revocation is
  delayed by up to that window), and enforces the corp matches `EVE_CORP_ID`.
  Both upstream fetches also pass `cf: { cacheTtl, cacheEverything }` at the
  same TTLs, so the colo's edge cache backs the per-isolate memory: a cold
  isolate after a deploy no longer pays two round trips before its first
  authed request (the option is ignored outside Workers).
  Returns `{ characterId, corporationId, factionId, characterName, token }` or
  `{ error, status }`. The token is returned so callers can reuse it for ESI
  calls without making the client send it twice. The ESI lookup has a 5-second
  timeout; if it fails, a stale cache entry is reused rather than locking the
  user out. A cold isolate has no stale entry, so there a failed lookup is a
  502 "Could not load character info" on every request of the page load; to
  keep that rare a **5xx or network error is retried once** (not a timeout,
  which already cost 5s, and not a 4xx), and the edge cache uses
  `cacheTtlByStatus` so **only a 2xx is stored** — a bare `cacheTtl` caches
  whatever came back, replaying one bad ESI answer colo-wide for 5 minutes.
  The retry is not shared between concurrent requests: Workers can't await
  another request's I/O. Two opt-in escape hatches for non-corp characters:
  `{ allowNonCorp: true }` admits any valid EVE login (used by Profile /
  Discord-link / `/api/guest/me`, so guests and allies can link Discord);
  `{ allowGuest: true }` additionally admits a character with an **active paid
  guest grant** (a `guest_access` row whose `access_until` is in the future —
  checked via the pure helpers in `functions/api/_guest.js`) and stamps
  `inCorp` / `guestAccess` / `guestUntil` / `guestFeatures` on the result. Used
  by the PvP, Warzone, Map and Hunter endpoints. `{ guestFeature: "<key>" }` (0.108.0)
  admits an active guest **only** if leadership ticked that add-on on their
  grant — `allowGuest` does not widen it. The admission rule is the pure
  `guestAdmits` table in `_guest.js`, and the "active + has the add-on" half is
  `guestEntitled`, shared with the character sweep so the request gate and the
  poller can never disagree. `getGuestAccess` reads `select("*")` on purpose:
  naming a column an unapplied migration never added is a PostgREST 400, which
  would read as "no grant" and lock out every guest. Expiry is hard: a lapsed
  grant fails closed at the next request.
- `homeCorpId(auth, env)` (0.108.0) — the corp a record written on the caller's
  behalf belongs to: their own for a member, `EVE_CORP_ID` for a guest. Use it
  for `recordAudit`'s `corpId` on any endpoint a guest can reach — Admin → Audit
  reads corp-scoped, and a row stamped with the guest's own corp is written and
  never shown.
- `checkEveClaims(jwt, clientId, now)` (0.185.1) — pure, unit-tested; every
  claim check a signature-verified EVE token must pass, shared by
  `verifyEveAuth` and `identityFromToken` so the two can't drift. In order:
  `issuerIsEve` (the `iss` is **exactly** `login.eveonline.com` or
  `https://login.eveonline.com`, EVE's two documented forms; it was a substring
  test until 0.185.1, which a look-alike host would pass), `tokenIsForClient`,
  expiry, and `characterIdFromSub` (`sub` must be `CHARACTER:EVE:<id>`). Each
  failure is a 401 naming the claim.
- `tokenIsForClient(jwt, clientId)` — the audience gate. A valid signature +
  issuer only prove EVE minted the token, not that it was minted **for us** —
  members authorize plenty of third-party EVE tools, and without this check
  any of those tools' tokens authenticate here. EVE sets `azp` to the issuing
  client ID and `aud` to `[clientId, "EVEOnline"]`. **Every claim present must
  name our client** (a token whose `azp` and `aud` disagree is refused) and at
  least one must be present. **Fails closed** when `EVE_CLIENT_ID` is unset
  (0.185.1; it used to pass everything), so `identityFromToken`'s client ID
  argument is required.
- `isLeader(characterId, env)` — async. Returns true if the character ID is in
  the comma-separated `EVE_LEADERSHIP_IDS` env var **or** in the `admin_users`
  table (so directors can grant admin at runtime without a redeploy). Fails
  closed on a DB blip. **Fail-secure**: empty env list with no DB rows means
  nobody can write. Gates SRP approvals/payouts, trust fund edits, income
  statement edits, and the entire Admin tab.
- `AUTH_HEADERS` — the shared JSON `Content-Type` header. **No CORS headers**
  (0.185.1): the API is only called by the site's own same-origin pages, so no
  endpoint sends `Access-Control-Allow-*`, and another website's scripts can't
  read any response. Server-to-server callers (Discord fetching link previews,
  bots) don't use CORS. `functions/corsPolicy.test.js` fails on any
  `Access-Control-Allow-Origin` in `functions/` or `worker/`.

Auth tiers used below: **anon** (no token), **corp** (`verifyEveAuth` — any
corp member), **corp+guest** (`verifyEveAuth` with `allowGuest` — corp member
or active paid guest), **corp+industry-guest** (`verifyEveAuth` with
`guestFeature: "industry"` — corp member, or active guest with the Industry
add-on; this is what `memberDataGate` does), **leader** (`verifyEveAuth` +
`isLeader`).
