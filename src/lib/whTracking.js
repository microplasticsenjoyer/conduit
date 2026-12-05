// Watching the pilot's own location (the Hunter's "Track me"; the Jump
// Planner's one-shot 📍 Me uses readLocationOnce below).
//
// This runs entirely in the browser: it calls ESI directly with the member's
// own access token, so it costs the Worker nothing no matter how many people
// have it on. Only an actual system change results in a request to us.
//
// The scope (`esi-location.read_location.v1`) is newer than most members'
// stored sessions, so this never assumes it is present. It reads the token's
// own `scp` claim and, failing that, treats a 403 from ESI as "not granted" —
// either way the UI offers a re-login rather than showing an error. A missing
// optional scope must never break a session that works fine for everything else.

import { useCallback, useEffect, useRef, useState } from "react";

const ESI_LOCATION = "https://esi.evetech.net/latest/characters";
// ESI caches this endpoint for 5s; polling faster only burns the member's own
// error budget.
const POLL_MS = 5000;
const STORAGE_KEY = "conduit:wh:tracking";
export const LOCATION_SCOPE = "esi-location.read_location.v1";
// After this many failed polls in a row (not 403s — those are "not granted"),
// `failing` turns true so the page can say EVE isn't answering, while keeping
// the last known system and how old it is.
const FAILING_AFTER = 3;

// Read the scopes out of an EVE access token without verifying it — this is a
// UI hint, not a security decision (the real check is ESI's own 403).
export function scopesFromToken(token) {
  try {
    const payload = JSON.parse(atob(String(token).split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    const scp = payload?.scp;
    if (Array.isArray(scp)) return scp;
    if (typeof scp === "string") return scp.split(" ");
    return [];
  } catch {
    return [];
  }
}

// One read of the pilot's location from ESI — the request the hook's poll
// makes, shared so a one-shot caller asks exactly the same way.
export function fetchLocation(token, characterId) {
  return fetch(`${ESI_LOCATION}/${characterId}/location/?datasource=tranquility`, {
    headers: { Authorization: `Bearer ${token}` },
  });
}

// Where the pilot is right now, once — the Jump Planner's "📍 Me"
// (0.118.0), which wants a starting system, not a stream of them.
// → { systemId } | { needsScope: true } | { error }
export async function readLocationOnce(auth) {
  if (auth?.scopeTier === "guest") return { needsScope: true };
  try {
    const token = await auth.getAccessToken();
    const charId = auth.eveAuth?.characterId;
    if (!token || !charId) return { error: "Not signed in." };
    const scopes = scopesFromToken(token);
    if (scopes.length > 0 && !scopes.includes(LOCATION_SCOPE)) return { needsScope: true };
    const res = await fetchLocation(token, charId);
    if (res.status === 403) return { needsScope: true };
    if (!res.ok) return { error: `EVE didn't answer (${res.status}).` };
    const next = Number((await res.json())?.solar_system_id);
    return Number.isFinite(next) ? { systemId: next } : { error: "EVE didn't say where you are." };
  } catch {
    return { error: "EVE didn't answer." };
  }
}

// Options (all optional):
//   storageKey — where the on/off choice is remembered, so two tabs that both
//                track don't share one switch (Hunter: conduit:hunter:tracking)
//   tier       — the login tier `reauthorize` asks for (Hunter: "hunter" for a
//                non-corp pilot, whose guest session carries no scopes at all)
//   returnTab  — where that login should land afterwards (see eveAuth loginReturn)
export function useLocationTracking(auth, {
  enabled: allowed = true, onJump, storageKey = STORAGE_KEY, tier = "member", returnTab,
} = {}) {
  const [enabled, setEnabledState] = useState(() => {
    try { return localStorage.getItem(storageKey) === "1"; } catch { return false; }
  });
  const [systemId, setSystemId] = useState(null);
  const [needsScope, setNeedsScope] = useState(false);
  const [lastSeenAt, setLastSeenAt] = useState(null);
  const [failures, setFailures] = useState(0);

  const lastRef = useRef(null);
  const onJumpRef = useRef(onJump);
  onJumpRef.current = onJump;

  const setEnabled = useCallback((next) => {
    setEnabledState(next);
    try { localStorage.setItem(storageKey, next ? "1" : "0"); } catch { /* private mode */ }
    if (!next) lastRef.current = null;
    // A fresh start says nothing until EVE answers: a system, a failure count
    // or a "last seen" left over from an earlier session would be shown as
    // this one's (2026-10-27 review).
    else { setSystemId(null); setFailures(0); setLastSeenAt(null); }
  }, [storageKey]);

  // Pre-check the stored token so the button offers a re-login before the
  // pilot turns tracking on and watches it fail.
  useEffect(() => {
    if (!enabled) return undefined;
    // A guest-door session was granted nothing — its token carries no `scp`
    // at all, which scopesFromToken can't tell from an unreadable one. Known
    // from the session itself, so ask up front rather than wait for ESI's 403.
    if (auth.scopeTier === "guest") { setNeedsScope(true); return undefined; }
    let cancelled = false;
    (async () => {
      try {
        const token = await auth.getAccessToken();
        if (cancelled || !token) return;
        const scopes = scopesFromToken(token);
        // An unreadable token yields an empty list; don't claim the scope is
        // missing on that basis, let ESI decide.
        if (scopes.length > 0 && !scopes.includes(LOCATION_SCOPE)) setNeedsScope(true);
      } catch { /* transient — the poll will find out */ }
    })();
    return () => { cancelled = true; };
  }, [enabled, auth]);

  useEffect(() => {
    if (!enabled || !allowed || needsScope) return undefined;

    let cancelled = false;
    let timer = null;

    async function poll() {
      if (cancelled) return;
      // Nothing to learn from a backgrounded tab, and the pilot isn't flying.
      if (typeof document !== "undefined" && document.hidden) return schedule();

      try {
        const token = await auth.getAccessToken();
        const charId = auth.eveAuth?.characterId;
        if (!token || !charId) return schedule();

        const res = await fetchLocation(token, charId);

        if (res.status === 403) {
          // The session predates the scope. Stop polling and let the UI ask.
          if (!cancelled) setNeedsScope(true);
          return;
        }
        if (!res.ok && !cancelled) setFailures((n) => n + 1);
        if (res.ok) {
          const body = await res.json();
          const next = Number(body?.solar_system_id);
          if (!cancelled && Number.isFinite(next)) {
            setSystemId(next);
            setLastSeenAt(Date.now());
            setFailures(0);
            const prev = lastRef.current;
            if (prev !== next) {
              lastRef.current = next;
              // The first reading is where they already were, not a jump —
              // reporting it would invent a jump that never happened.
              if (prev != null) {
                try { await onJumpRef.current?.(prev, next); } catch { /* ignore */ }
              }
            }
          }
        }
      } catch {
        /* offline, or ESI having a moment — the next tick retries */
        if (!cancelled) setFailures((n) => n + 1);
      }
      schedule();
    }

    function schedule() {
      if (cancelled) return;
      timer = setTimeout(poll, POLL_MS);
    }

    poll();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [enabled, allowed, needsScope, auth]);

  // Re-run the SSO flow to pick up the new scope. Everything else about the
  // session keeps working either way, so this is always the pilot's choice.
  const reauthorize = useCallback(() => {
    setNeedsScope(false);
    setEnabled(true);
    auth.login(tier, returnTab ? { returnTab } : undefined);
  }, [auth, setEnabled, tier, returnTab]);

  return {
    enabled, setEnabled, systemId, needsScope, reauthorize,
    lastSeenAt, failing: failures >= FAILING_AFTER,
  };
}
