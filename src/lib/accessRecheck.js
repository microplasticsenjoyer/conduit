// Pure timing helpers shared by useGuestAccess and useIsAdmin.
//
// Both hooks used to ask the server once, at login, and never again — the same
// shape of bug as the session's corporationId (0.126.1). A grant that lapsed,
// an add-on ticked or an admin added while the site was open only showed up
// after a reload, and one failed request at page load silently meant "no
// access" for the rest of the session. They now re-ask when the tab comes back
// into view (throttled by the intervals below) and retry a failed first read.
//
// Unlike the corp re-check these DO cost a Worker request, so the intervals
// are sized by how many people each applies to: a handful of guests, but every
// corp member for the admin check.

export const GUEST_RECHECK_MS = 5 * 60 * 1000;
export const ADMIN_RECHECK_MS = 30 * 60 * 1000;

// One retry, this long after a read the server never answered.
export const ACCESS_RETRY_MS = 4000;

// setTimeout's delay is a signed 32-bit int; anything longer fires at once.
export const MAX_TIMER_MS = 2 ** 31 - 1;

// Slack added to an expiry timer so the server — whose clock decides — has
// definitely passed the instant by the time we ask.
export const EXPIRY_SLACK_MS = 2000;

// When the expiry timer fires and the server still says "active" with the same
// expiry — the browser's clock is ahead of the server's — ask again this often,
// this many times (five minutes in all), rather than never.
export const EXPIRY_RECHECK_MS = 30 * 1000;
export const EXPIRY_RECHECK_TRIES = 10;

// Is a re-check due? `lastAt` is the ms timestamp of the last attempt (0 or
// junk = never). A stamp from the future (clock change) never suppresses it.
export function recheckDue(lastAt, now, minMs) {
  if (!Number.isFinite(lastAt) || lastAt <= 0) return true;
  const age = now - lastAt;
  if (!Number.isFinite(age) || age < 0) return true;
  return age >= minMs;
}

// Milliseconds until an ISO expiry, clamped at 0 for one already past. Null
// when there is no usable expiry — "unknown", which must not read as "expired".
export function msUntilExpiry(untilIso, now) {
  if (!untilIso) return null;
  const t = new Date(untilIso).getTime();
  if (!Number.isFinite(t)) return null;
  return Math.max(0, t - now);
}

// The next setTimeout delay on the way to an expiry `ms` away, and whether
// that timer is the final one (fire the re-check) or a waypoint (re-arm).
export function expiryTimerStep(ms) {
  if (ms + EXPIRY_SLACK_MS > MAX_TIMER_MS) return { delay: MAX_TIMER_MS, final: false };
  return { delay: ms + EXPIRY_SLACK_MS, final: true };
}

const DAY_MS = 24 * 60 * 60 * 1000;

// How long a grant has left, in words — "12 days left", "1 day left", "less
// than a day left". Null when it is unknown or already over: the caller has
// its own wording for expired, and "0 days left" on a dead grant reads as live.
export function timeLeftPhrase(untilIso, now) {
  const ms = msUntilExpiry(untilIso, now);
  if (ms == null || ms <= 0) return null;
  if (ms < DAY_MS) return "less than a day left";
  const days = Math.floor(ms / DAY_MS);
  return `${days} day${days === 1 ? "" : "s"} left`;
}
