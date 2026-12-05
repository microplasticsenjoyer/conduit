import { useState, useEffect, useRef } from "react";
import {
  recheckDue, msUntilExpiry, expiryTimerStep,
  GUEST_RECHECK_MS, ACCESS_RETRY_MS, EXPIRY_RECHECK_MS, EXPIRY_RECHECK_TRIES,
} from "./accessRecheck.js";

// Tells the app whether a logged-in non-corp character holds active paid guest
// access (and until when), so App.jsx can reveal the guest-scoped tabs
// (Appraise / LP Store / PvP Discovery / Hunter / Warzone / Map) plus any add-ons
// leadership hand-picked for this guest (`features`, e.g. ["industry"] — see
// lib/guestFeatures.js). Corp members get full access regardless, so they skip
// the check. Mirrors useIsAdmin's shape.
//
// The answer is kept current while the site stays open (see accessRecheck.js):
//   - a first read the server never answered is retried once before the app is
//     told "no access" — one blip used to lock a paying guest onto Profile;
//   - coming back to the tab re-asks (throttled), so a grant, an extension or
//     an add-on given meanwhile shows up without a reload;
//   - a timer set for the grant's own expiry re-asks at that instant, so the
//     tabs close when access does instead of staying up and failing.
// A background re-check that fails leaves the last known answer in place.
const NO_FEATURES = [];

export function useGuestAccess(auth) {
  const [guestAccess, setGuestAccess] = useState(false);
  const [accessUntil, setAccessUntil] = useState(null);
  const [features, setFeatures] = useState(NO_FEATURES);
  const [ready, setReady] = useState(false);
  // getAccessToken is a stable useCallback from useEveAuth, so these deps are
  // exactly the values that should re-trigger the check (same pattern as
  // useSyncedPrefs).
  const characterId = auth?.eveAuth?.characterId;
  const isCorpMember = !!auth?.isCorpMember;
  const getAccessToken = auth?.getAccessToken;
  // The current session's reader, for the expiry timer below. Null when there
  // is nothing to ask (logged out, or a corp member).
  const loadRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    let retryTimer = null;
    let lastAt = 0;
    loadRef.current = null;
    if (!characterId || isCorpMember) {
      setGuestAccess(false);
      setAccessUntil(null);
      setFeatures(NO_FEATURES);
      setReady(true);
      return;
    }
    setReady(false);

    // Resolves true when the server answered (and state now reflects it).
    async function load() {
      lastAt = Date.now();
      try {
        const token = await getAccessToken();
        if (!token) return false;
        const r = await fetch("/api/guest/me", {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!r.ok) return false;
        const data = await r.json();
        if (cancelled) return false;
        setGuestAccess(!!data.guestAccess);
        setAccessUntil(data.accessUntil ?? null);
        // Only an active grant's add-ons count; the server already sends
        // [] otherwise, and this keeps a malformed body from opening tabs.
        // Keyed compare so an unchanged list keeps its identity.
        const next = data.guestAccess && Array.isArray(data.features) ? data.features : NO_FEATURES;
        setFeatures((prev) => (prev.join(",") === next.join(",") ? prev : next));
        return true;
      } catch {
        return false;
      }
    }
    loadRef.current = load;

    // First read: `ready` stays false across the one retry, so App does not
    // clamp a guest to Profile on the strength of a single failed request.
    load().then((answered) => {
      if (cancelled) return;
      if (answered) { setReady(true); return; }
      retryTimer = setTimeout(() => {
        load().finally(() => { if (!cancelled) setReady(true); });
      }, ACCESS_RETRY_MS);
    });

    function onVisible() {
      if (document.visibilityState !== "visible") return;
      if (!recheckDue(lastAt, Date.now(), GUEST_RECHECK_MS)) return;
      load();
    }
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [characterId, isCorpMember, getAccessToken]);

  // The grant's expiry is known, so don't wait to be told: ask again at that
  // instant. The server's answer wins (leadership may have extended it); only
  // if it cannot be reached is the grant closed on the clock alone.
  useEffect(() => {
    if (!guestAccess) return;
    let cancelled = false;
    let timer = null;
    let earlyFires = 0;
    function arm() {
      const ms = msUntilExpiry(accessUntil, Date.now());
      if (ms == null) return;
      const { delay, final } = expiryTimerStep(ms);
      timer = setTimeout(final ? fire : arm, delay);
    }
    async function fire() {
      const answered = loadRef.current ? await loadRef.current() : false;
      if (cancelled) return;
      if (!answered) {
        setGuestAccess(false);
        setFeatures(NO_FEATURES);
        return;
      }
      // The server answered. If it said "expired" or gave a new expiry, state
      // changed and this effect has been torn down and re-run. If it said
      // "still active, same expiry", nothing changed and NOTHING re-arms the
      // timer — which is what a browser clock running ahead of the server's
      // produces, and it left the tabs up past the real expiry. Ask again
      // shortly, a bounded number of times; the tab-return check covers a
      // clock that is wrong by more than that.
      if (earlyFires < EXPIRY_RECHECK_TRIES) {
        earlyFires += 1;
        timer = setTimeout(fire, EXPIRY_RECHECK_MS);
      }
    }
    arm();
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [guestAccess, accessUntil]);

  return { guestAccess, accessUntil, features, ready };
}
