// EVE SSO scope tiers. React-free so it can be unit-tested in plain Node, the
// same split as markdownTokens.js out of MarkdownText.jsx.
//
// WHY TIERS EXIST. Until 0.103.0 there was one scope string, requested both at
// member login and by the Director-token grant. That was fine while the two
// wanted the same things. It stopped being fine the moment the corp-audit
// feeds arrived (Admin → Outflow, 0.104.0): those are corp-wide reads gated at
// ESI on the in-game Director/Accountant roles, so granting them as an ordinary
// member yields nothing — but they would still have appeared on every member's
// consent screen as "read your corporation's wallets and assets", at precisely
// the moment the corp was nervous about who was taking what. Scopes a member
// cannot use should not be scopes a member is asked for.

// The member set. BYTE-IDENTICAL to the pre-0.103.0 SSO_SCOPE constant, order
// included — an existing member must see no new consent prompt, ever.
//
// read_corporation_contracts powers the Inventory tab; read_projects powers the
// Corp Projects leaderboard refresh (Director-only — regular members just get a
// harmless extra grant and read the cached board); read_titles (characters)
// powers the Profile tab's self-service role sync; read_titles (corporations)
// lets a Director refresh every member's titles in one call so the Admin sync
// can apply title changes without each member having to log in/out themselves
// (Director-only — a harmless extra grant otherwise).
// esi-location.read_location.v1 backs the Hunter's optional location
// tracking and the Jump Planner's 📍 Me. It is requested for everyone so
// a member only ever authorizes once, but nothing depends on it: sessions
// issued before it was added keep working, and the tracking toggle detects the
// missing scope and offers a re-login rather than erroring. A missing optional
// scope must never invalidate a session that works for everything else.
// esi-ui.write_waypoint.v1 (0.97.0) is the same shape: it backs the maps'
// "Set destination" button (lib/esiUi.js), which checks the token's `scp` and
// offers a re-login when the session predates it.
export const MEMBER_SCOPES = [
  "esi-contracts.read_corporation_contracts.v1",
  "esi-corporations.read_projects.v1",
  "esi-characters.read_titles.v1",
  "esi-corporations.read_titles.v1",
  "esi-killmails.read_corporation_killmails.v1",
  "esi-location.read_location.v1",
  "esi-ui.write_waypoint.v1",
];

// The corp-audit feeds behind Admin → Outflow. Requested ONLY by the
// Director-token grant, never by login(). Each maps to one ESI feed whose
// upstream retention is short and unrecoverable — see functions/api/outflow/.
export const DIRECTOR_EXTRA_SCOPES = [
  "esi-wallet.read_corporation_wallets.v1",        // wallet journal, 30 days upstream
  "esi-assets.read_corporation_assets.v1",         // corp hangar contents, no history at all
  "esi-corporations.read_container_logs.v1",       // ALSC access logs, SEVEN days upstream
  "esi-corporations.read_corporation_membership.v1", // role grant history, 30 days upstream
];

// The scopes a member grants for ONE of their own characters, so the site can
// read that character's assets, wallet, blueprints and industry jobs while they
// are offline (Profile -> My Characters). Captured by a dedicated grant whose
// refresh token is stored server-side, never by the browser session.
//
// THIS TIER IS THESE SCOPES ALONE — not member + character. The principle this
// file already states is "scopes a member cannot use are not scopes a member is
// asked for"; the inverse applies here. The token is polled unattended, so it
// carries the minimum that justifies storing it, and half the member set 403s
// for an out-of-corp trading alt anyway. The accepted consequence: adding your
// own main means a second consent screen even though you are logged in as it.
export const CHARACTER_SCOPES = [
  "esi-assets.read_assets.v1",                 // what you own and where
  "esi-wallet.read_character_wallet.v1",       // liquid ISK
  "esi-characters.read_blueprints.v1",         // the blueprint library (ME/TE/runs)
  "esi-industry.read_character_jobs.v1",       // what is building, and when it lands
  "esi-markets.read_character_orders.v1",      // sell-order value + buy escrow
  "esi-universe.read_structures.v1",           // names a citadel you are docked in
];

// The OPT-IN extra for one character (0.111.0): the wallet divisions of the
// corp it is in, so a member whose ISK sits in a corp of their own (an alt
// corp) can have it counted in their net worth. Requested only by the
// `character_corp` tier — Profile -> My Characters -> "Count corp wallet" —
// never by "+ Add a character". Most characters are not an Accountant of
// anything, and the principle above applies: a permission a member cannot use
// is not one they are asked for. ESI also wants the in-game Accountant role
// (a Director or the CEO has it) on top of the scope.
export const CHARACTER_CORP_EXTRA_SCOPES = [
  "esi-wallet.read_corporation_wallets.v1",    // the corp's seven wallet divisions
];

// The Hunter tab's tracking sign-in for someone OUTSIDE the corp (0.115.0): a
// paid guest who wants "Track me" to follow them and ⌖ to set their autopilot.
// Exactly the two permissions those buttons use, already in the member set —
// so a corp member never needs this tier; their login already carries both.
// A LOGIN tier (it issues a session), unlike `character`: the browser itself
// polls ESI with it, nothing is stored server-side.
export const HUNTER_SCOPES = [
  "esi-location.read_location.v1",
  "esi-ui.write_waypoint.v1",
];

// `guest` is deliberately EMPTY. Someone who only wants their corp tag on
// Discord needs no ESI permission whatsoever: the nickname is built from the
// character name carried in the login token itself plus the corp ticker read
// from PUBLIC ESI server-side, and the guest Discord role is a static map row.
// Asking for nothing is both the honest ask and the strongest signal we can
// send to an outsider deciding whether to trust us.
export const SCOPE_TIERS = {
  guest: "",
  member: MEMBER_SCOPES.join(" "),
  director: [...MEMBER_SCOPES, ...DIRECTOR_EXTRA_SCOPES].join(" "),
  character: CHARACTER_SCOPES.join(" "),
  character_corp: [...CHARACTER_SCOPES, ...CHARACTER_CORP_EXTRA_SCOPES].join(" "),
  hunter: HUNTER_SCOPES.join(" "),
};

export const DEFAULT_TIER = "member";

// Which tiers may issue a SESSION. `director` and `character` (and
// `character_corp`) are grant-only:
// their tokens are handed straight to the server and stored, and neither would
// make a usable login (a character grant carries none of the scopes the tabs
// read, and no corp-membership claim the app checks). Keeping the two sets
// apart means login() cannot be handed a grant tier by a future call site and
// silently mint a session that half-works.
export const LOGIN_TIERS = ["guest", "member", "hunter"];

/**
 * Coerce anything into a known tier.
 *
 * Not defensive padding. `onClick={auth.login}` hands React's SyntheticEvent in
 * as the first argument, so the moment login() takes a tier, every such call
 * site would silently request tier `[object Object]`. The call sites are fixed
 * too, but this makes the whole class of mistake unrepresentable.
 *
 * Unknown resolves to `member`, not `guest`: every session issued before tiers
 * existed carries no tier and WAS granted the full member set, so defaulting
 * the other way would make the entire existing membership look scopeless.
 */
export function normalizeTier(value) {
  return typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(SCOPE_TIERS, value)
    ? value
    : DEFAULT_TIER;
}

/**
 * Coerce anything into a tier that may issue a session.
 *
 * Stricter than normalizeTier: a grant-only tier resolves to `member` rather
 * than being honoured. See LOGIN_TIERS.
 */
export function normalizeLoginTier(value) {
  return LOGIN_TIERS.includes(value) ? value : DEFAULT_TIER;
}

/** The space-separated scope string for a tier. Empty string for `guest`. */
export function scopeForTier(tier) {
  return SCOPE_TIERS[normalizeTier(tier)];
}
