// React-free logic for Admin → Guests and Admin → Role Map, testable in Node.

import { msUntilExpiry, timeLeftPhrase } from "../lib/accessRecheck.js";

// A grant this close to its end is worth a look: the guest either renews or
// drops off, and until 0.129.0 nothing said which was about to happen.
export const EXPIRING_SOON_MS = 3 * 24 * 60 * 60 * 1000;

// One row's status. `kind` drives the tone; `detail` is the time left, or null.
// Judged on the clock, not on the server's `active` flag alone, so a list left
// open past an expiry does not keep saying "active".
export function guestRowStatus(guest, now) {
  const ms = msUntilExpiry(guest?.accessUntil, now);
  // An expiry nobody can read is unknown, not expired — it gets its own
  // wording and the muted tone, never a statement about the grant.
  if (ms == null) return { kind: "unknown", label: "expiry unknown", detail: null };
  if (ms <= 0) return { kind: "expired", label: "expired", detail: null };
  if (ms <= EXPIRING_SOON_MS) return { kind: "expiring", label: "expiring soon", detail: timeLeftPhrase(guest.accessUntil, now) };
  return { kind: "active", label: "active", detail: timeLeftPhrase(guest.accessUntil, now) };
}

// Live grants first, the one ending soonest on top — that is the row someone
// needs to act on. Then the lapsed ones, most recently lapsed first. Returns a
// new array.
export function sortGuestRows(guests, now) {
  const until = (g) => {
    const t = new Date(g?.accessUntil ?? "").getTime();
    return Number.isFinite(t) ? t : 0;
  };
  return [...(guests ?? [])].sort((a, b) => {
    const la = until(a) > now, lb = until(b) > now;
    if (la !== lb) return la ? -1 : 1;
    return la ? until(a) - until(b) : until(b) - until(a);
  });
}

// Is a mapped Discord role gone from the server? Only answerable when the
// guild's role list actually loaded — an empty list (Discord not configured,
// or the lookup failed) means "unknown", and must not flag every mapping.
export function roleIsMissing(roleId, guildRoles) {
  if (!Array.isArray(guildRoles) || guildRoles.length === 0) return false;
  return !guildRoles.some((r) => String(r.id) === String(roleId));
}
