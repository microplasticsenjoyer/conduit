import { useState, useEffect } from "react";
import { recheckDue, ADMIN_RECHECK_MS, ACCESS_RETRY_MS } from "./accessRecheck.js";

// Tells the rest of the app whether the logged-in character has admin rights
// (either env-listed in EVE_LEADERSHIP_IDS, or in the admin_users table).
// Used by App.jsx to decide whether to show the Admin tab.
//
// Kept current while the site stays open (see accessRecheck.js): a first read
// the server never answered is retried once, and coming back to the tab
// re-asks (throttled), so someone added in Admin → Admins gets their Admin
// entry without a reload and someone removed loses it. A background re-check
// that fails leaves the last known answer in place. This is display only —
// every leadership endpoint checks for itself.
export function useIsAdmin(auth) {
  const [isAdmin, setIsAdmin] = useState(false);
  const [ready, setReady] = useState(false);
  // getAccessToken is a stable useCallback from useEveAuth, so these deps are
  // exactly the values that should re-trigger the check (same pattern as
  // useSyncedPrefs).
  const characterId = auth?.eveAuth?.characterId;
  const isCorpMember = !!auth?.isCorpMember;
  const getAccessToken = auth?.getAccessToken;

  useEffect(() => {
    let cancelled = false;
    let retryTimer = null;
    let lastAt = 0;
    if (!characterId || !isCorpMember) {
      setIsAdmin(false);
      setReady(true);
      return;
    }

    // Resolves true when the server answered (and state now reflects it).
    async function load() {
      lastAt = Date.now();
      try {
        const token = await getAccessToken();
        if (!token) return false;
        const r = await fetch("/api/admin/me", {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!r.ok) return false;
        const data = await r.json();
        if (cancelled) return false;
        setIsAdmin(!!data.isAdmin);
        return true;
      } catch {
        return false;
      }
    }

    load().then((answered) => {
      if (cancelled) return;
      if (answered) { setReady(true); return; }
      retryTimer = setTimeout(() => {
        load().finally(() => { if (!cancelled) setReady(true); });
      }, ACCESS_RETRY_MS);
    });

    function onVisible() {
      if (document.visibilityState !== "visible") return;
      if (!recheckDue(lastAt, Date.now(), ADMIN_RECHECK_MS)) return;
      load();
    }
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [characterId, isCorpMember, getAccessToken]);

  return { isAdmin, ready };
}
