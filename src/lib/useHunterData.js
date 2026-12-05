// The Hunter tab's data hook: one /api/hunter/nearby read per (home, radius) —
// or, in the "Whole region" view (0.116.0), one /api/hunter/region read per
// region — kept fresh on ESI's clock rather than a fixed poll. A region view
// has no jumps to settle, so it re-reads only on that clock.
//
// Several pilots keep this tab open while they fly, so the request rate is the
// thing to get right:
//   • a jump re-reads once, after a short settle (`settleMs`) — one read per
//     jump: the location poll is 5s and a gate takes longer, so jumps are not
//     merged (2026-10-27 review);
//   • otherwise it re-reads when the next EVE hour should have landed
//     (nextFetchDelay: ~6 min after ESI's Expires, at most every 15 min, every
//     2 min while the newest hour is still missing its kills);
//   • nothing while the tab is hidden — a due refresh waits for it to show —
//     unless alerts are on (`keepAliveHiddenRef`): a background tab is when an
//     alert matters, and the hourly cadence is ~4 requests an hour either way;
//   • failures back off (15s → 5m).
// The browser talks to ESI for location itself (useLocationTracking), so a
// pilot sitting still costs the Worker about four requests an hour.
//
// The previous result stays on screen during a re-read (`refreshing`), so the
// page dims rather than flashing a skeleton.
//
// Not cached by lib/apiCache.js on purpose — every call carries an
// AbortSignal, which that cache bypasses, and a 60s-stale answer here would
// hide a new hour.

import { useEffect, useRef, useState, useCallback } from "react";
import { nextFetchDelay } from "../components/hunterLogic.js";

export function hunterQuery(home, radius) {
  if (!home) return null;
  const q = new URLSearchParams();
  if (home.sysId) q.set("sysId", String(home.sysId));
  else if (home.sys) q.set("sys", home.sys);
  else return null;
  q.set("radius", String(radius));
  return q.toString();
}

/**
 * The read for a target: `{ region }` → the region endpoint, `{ sys }` /
 * `{ sysId }` → nearby with the radius. Null when there is nothing to read.
 */
export function hunterUrl(target, radius) {
  if (target?.region != null) {
    const r = String(target.region).trim();
    return r ? `/api/hunter/region?region=${encodeURIComponent(r)}` : null;
  }
  const q = hunterQuery(target, radius);
  return q ? `/api/hunter/nearby?${q}` : null;
}

// The region picker's list: bundled data on the server, so it is read once a
// page load and kept (a module-level promise, shared by every mount).
// → { regions, error, retry }: a failed read says so (the region view's first
// screen is this picker, so a silent empty list would be a dead end), and
// `retry` asks again — the failed promise is forgotten for exactly that.
let regionsPromise = null;
export function useHunterRegions(auth, enabled) {
  const [state, setState] = useState({ regions: null, error: null });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;
    if (!regionsPromise) {
      const p = (async () => {
        const token = await auth.getAccessToken();
        const res = await fetch("/api/hunter/region", { headers: token ? { Authorization: `Bearer ${token}` } : {} });
        if (!res.ok) throw new Error(`request failed, ${res.status}`);
        const body = await res.json();
        return Array.isArray(body.regions) ? body.regions : [];
      })();
      regionsPromise = p;
      p.catch(() => { if (regionsPromise === p) regionsPromise = null; });
    }
    regionsPromise.then(
      (list) => { if (!cancelled) setState({ regions: list, error: null }); },
      (err) => { if (!cancelled) setState((s) => ({ regions: s.regions, error: err?.message || "request failed" })); },
    );
    return () => { cancelled = true; };
  }, [auth, enabled, attempt]);
  const retry = useCallback(() => {
    setState((s) => ({ ...s, error: null }));
    setAttempt((n) => n + 1);
  }, []);
  return { ...state, retry };
}

export function useHunterData(auth, home, radius, { settleMs = 0, keepAliveHiddenRef = null } = {}) {
  const url = hunterUrl(home, radius);
  const [state, setState] = useState({ data: null, error: null, loading: false, refreshing: false });
  const [tick, setTick] = useState(0);
  const failuresRef = useRef(0);
  const dataRef = useRef(null);

  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    if (!url) {
      setState({ data: null, error: null, loading: false, refreshing: false });
      return undefined;
    }
    const controller = new AbortController();
    let timer = null;
    let onVisible = null;
    let cancelled = false;

    const scheduleNext = (hours) => {
      const delay = nextFetchDelay({ hours, failures: failuresRef.current });
      timer = setTimeout(() => {
        if (cancelled) return;
        if (typeof document !== "undefined" && document.hidden && !keepAliveHiddenRef?.current) {
          // Due while hidden: wait for the tab to come back, then read once.
          onVisible = () => {
            if (document.hidden) return;
            document.removeEventListener("visibilitychange", onVisible);
            onVisible = null;
            if (!cancelled) setTick((t) => t + 1);
          };
          document.addEventListener("visibilitychange", onVisible);
          return;
        }
        setTick((t) => t + 1);
      }, delay);
    };

    const run = async () => {
      setState((s) => ({ ...s, loading: !dataRef.current, refreshing: !!dataRef.current }));
      try {
        const token = await auth.getAccessToken();
        const res = await fetch(url, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          signal: controller.signal,
        });
        const body = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) throw Object.assign(new Error(body.error || `Request failed (${res.status})`), { status: res.status });
        failuresRef.current = 0;
        dataRef.current = body;
        setState({ data: body, error: null, loading: false, refreshing: false });
        scheduleNext(body.hours);
      } catch (err) {
        if (cancelled || err?.name === "AbortError") return;
        failuresRef.current += 1;
        // A 404 (unknown system or region) clears the old reading — showing
        // the previous area's numbers under a new name would be wrong. Anything else keeps
        // the last good answer on screen beside the error.
        if (err.status === 404) dataRef.current = null;
        setState({ data: dataRef.current, error: err.message, status: err.status ?? null, loading: false, refreshing: false });
        if (err.status !== 404 && err.status !== 503 && err.status !== 403) scheduleNext(dataRef.current?.hours);
      }
    };

    const start = setTimeout(run, settleMs);
    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(start);
      clearTimeout(timer);
      if (onVisible) document.removeEventListener("visibilitychange", onVisible);
    };
  }, [auth, url, tick, settleMs, keepAliveHiddenRef]);

  return { ...state, refresh };
}
