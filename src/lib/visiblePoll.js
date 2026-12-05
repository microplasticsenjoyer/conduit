import { useEffect, useRef } from "react";

const TIMER_SLACK_MS = 1000;

/**
 * Pure: is a poll that last ran at `lastAt` due again at `now`? A missing
 * reading (never ran) is always due.
 */
export function pollDue(lastAt, now, intervalMs) {
  if (!Number.isFinite(lastAt)) return true;
  return now - lastAt >= intervalMs;
}

/**
 * Call `callback` every `intervalMs` while the browser tab is visible.
 *
 * A hidden tab skips its ticks (nobody is looking, and each tick is a Worker
 * request plus database reads), and coming back runs one straight away if a
 * tick was missed, so the view is never older than one interval once seen.
 * The caller's own first load counts as the first run.
 *
 * `callback` may change identity every render; the latest one is called.
 */
export function useVisibleInterval(callback, intervalMs) {
  const cbRef = useRef(callback);
  cbRef.current = callback;

  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    let last = Date.now();
    const run = () => {
      last = Date.now();
      cbRef.current?.();
    };
    // The tick checks pollDue too: a catch-up run on return already counts,
    // so the next scheduled tick seconds later doesn't repeat it. A second of
    // slack, because a timer can fire a hair early against Date.now().
    const timer = setInterval(() => {
      if (!document.hidden && pollDue(last, Date.now() + TIMER_SLACK_MS, intervalMs)) run();
    }, intervalMs);
    const onVisibility = () => {
      if (!document.hidden && pollDue(last, Date.now(), intervalMs)) run();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [intervalMs]);
}
