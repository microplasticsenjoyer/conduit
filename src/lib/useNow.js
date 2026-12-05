import { useEffect, useState } from "react";

/**
 * A clock that ticks, for anything rendered from elapsed time.
 *
 * For anything drawn as "time left" or "how long ago" against the current
 * time: nothing else re-renders it between fetches, so a countdown would sit
 * frozen until some unrelated state changed. This is the tick that makes a
 * countdown actually count down.
 *
 * Stops while the tab is hidden and re-reads on the way back, matching what
 * the pollers and whTracking already do — an interval firing behind a hidden
 * tab spends battery to update pixels nobody is looking at.
 */
export function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let timer = null;

    const stop = () => {
      if (timer != null) clearInterval(timer);
      timer = null;
    };

    const start = () => {
      stop();
      setNow(Date.now()); // catch up immediately, don't wait out an interval
      timer = setInterval(() => setNow(Date.now()), intervalMs);
    };

    const onVisibility = () => {
      if (typeof document !== "undefined" && document.hidden) stop();
      else start();
    };

    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [intervalMs]);

  return now;
}
