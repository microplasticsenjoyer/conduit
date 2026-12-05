// Collapse concurrent calls of an async function into one shared in-flight run.
//
// The motivating case is the EVE SSO token refresh: several mount effects
// (useSyncedPrefs, useIsAdmin/useGuestAccess, plus whatever the open tab
// fetches) all reach for an access token at the same moment, and EVE rotates
// the refresh token on every use. N parallel refreshes therefore mean one
// succeeds and the rest fail with invalid_grant — which looked exactly like an
// expired session and bounced the member to the login screen. Sharing one
// promise makes the extra callers wait for the first refresh instead.
//
// The slot resets once the run settles (success or failure), so a later call
// starts a fresh run rather than replaying a stale result. Arguments come from
// whichever call opened the slot; that's fine for the refresh case, where every
// concurrent caller wants the same thing.

export function singleFlight(fn) {
  let inFlight = null;
  return (...args) => {
    if (!inFlight) {
      // Promise.resolve().then() so a synchronous throw inside fn becomes a
      // rejection that still clears the slot, rather than leaving it wedged.
      inFlight = Promise.resolve()
        .then(() => fn(...args))
        .finally(() => { inFlight = null; });
    }
    return inFlight;
  };
}
