// Server-backed user preferences sync (core trading prefs only). Local
// localStorage stays the source-of-truth for offline + first-paint speed; on
// successful login we hydrate from the server, and changes are pushed back
// debounced. The set is intentionally tiny:
//
//   defaultStationId, salesTax, brokerFee, lpPrice, mfgTax
//
// plus Home's recentPages ("Jump back in", 0.161.0 — lib/recentPages.js).
//
// All other prefs (UI toggles, doctrines, hauling cargo text, etc.) remain
// localStorage-only and don't sync.

import { useEffect, useRef, useState } from "react";
import { normalizeRecent, writeRecent } from "./recentPages.js";

const KEY_MAP = {
  defaultStationId: "conduit:appraise:stationId",
  salesTax:         "conduit:appraise:salesTax",
  brokerFee:        "conduit:appraise:brokerFee",
  lpPrice:          "conduit:lpStore:lpPrice",
  mfgTax:           "conduit:lpStore:mfgTax",
};

function writeLocal(prefKey, value) {
  try {
    if (value == null) localStorage.removeItem(KEY_MAP[prefKey]);
    else localStorage.setItem(KEY_MAP[prefKey], String(value));
  } catch {}
}

// Hydrates server prefs into localStorage on first authenticated render.
// Returns a `pushPrefs(partial)` function for callers to upload local changes
// back to the server (debounced internally).
export function useSyncedPrefs(auth) {
  const { eveAuth, isCorpMember, getAccessToken } = auth ?? {};
  const [hydrated, setHydrated] = useState(false);
  const [error, setError] = useState(null);
  const pushTimer = useRef(null);
  const pendingRef = useRef({});

  useEffect(() => {
    if (!eveAuth || !isCorpMember) return;
    let cancelled = false;
    (async () => {
      try {
        const token = await getAccessToken();
        if (!token) return;
        const res = await fetch("/api/prefs", { headers: { Authorization: `Bearer ${token}` } });
        if (!res.ok) throw new Error(`prefs fetch ${res.status}`);
        const json = await res.json();
        if (cancelled) return;
        const remote = json.prefs ?? {};
        // Server wins on first hydration — corp mates expect their settings to
        // follow them across devices. If the server has no value for a key,
        // we leave the local value alone so first-time-on-server users don't
        // get reset to nulls.
        for (const k of Object.keys(KEY_MAP)) {
          if (remote[k] != null) writeLocal(k, remote[k]);
        }
        // Home's "Jump back in" (0.161.0): the character's list, so the chips
        // follow them across devices. Null = never synced (or the column isn't
        // there yet) — keep this browser's own list then.
        if (Array.isArray(remote.recentPages) && normalizeRecent(remote.recentPages).length) {
          writeRecent(remote.recentPages);
        }
        setHydrated(true);
      } catch (err) {
        if (!cancelled) setError(err.message);
      }
    })();
    return () => { cancelled = true; };
  }, [eveAuth?.characterId, isCorpMember]); // eslint-disable-line react-hooks/exhaustive-deps

  const flushRef = useRef(null);

  // `{ now: true }` skips the debounce — for a caller flushing its own
  // pending write on the way out (App's recent pages).
  function pushPrefs(partial, { now = false } = {}) {
    if (!eveAuth || !isCorpMember) return;
    pendingRef.current = { ...pendingRef.current, ...partial };
    if (pushTimer.current) clearTimeout(pushTimer.current);
    if (now) { pushTimer.current = null; flushRef.current?.(); return; }
    pushTimer.current = setTimeout(() => flushRef.current?.(), 800);
  }

  // The actual PUT, shared by the debounce timer and the pagehide flush below.
  flushRef.current = async () => {
    if (pushTimer.current) { clearTimeout(pushTimer.current); pushTimer.current = null; }
    const payload = pendingRef.current;
    if (!payload || Object.keys(payload).length === 0) return;
    pendingRef.current = {};
    try {
      const token = await getAccessToken();
      if (!token) return;
      await fetch("/api/prefs", {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload),
        // Survives the page going away mid-request — this is the one write
        // that used to be lost when a member changed a fee and immediately
        // navigated off.
        keepalive: true,
      });
    } catch {}
  };

  // A debounced push that hasn't fired when the tab is closed or backgrounded
  // is a change that never reaches the server. Flush on the way out (both
  // events, for the same cross-browser reason lib/perf.js listens to both).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onHide = () => { if (document.visibilityState === "hidden") flushRef.current?.(); };
    const onPageHide = () => flushRef.current?.();
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, []);

  return { hydrated, error, pushPrefs };
}

export const SYNCED_PREF_KEYS = Object.keys(KEY_MAP);
