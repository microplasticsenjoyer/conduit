import React, { useEffect, useState } from "react";
import styles from "./Inventory.module.css";
import { timeAgo as timeAgoBase } from "../lib/format.js";
import { countdownLabel } from "./doctrineLogic.js";

// How fresh the corp contract data is, when it refreshes next, and a button
// for anyone who doesn't want to wait. The refresh itself is scheduled by
// useDoctrineState; this only displays it, so it owns the once-a-minute tick
// rather than re-rendering the whole Doctrines tree to move a countdown.
export default function DoctrineRefreshBar({ lastRefreshed, nextRefreshAt, loading, onRefresh, extra, compact = false }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30 * 1000);
    return () => clearInterval(t);
  }, []);
  // Re-read the clock when a refresh lands, or the countdown would start from
  // a stale "now" and read an hour and a minute.
  useEffect(() => { setNow(Date.now()); }, [nextRefreshAt, lastRefreshed, loading]);

  const updated = lastRefreshed ? (timeAgoBase(lastRefreshed) ?? "just now") : "never";
  const next = loading
    ? "updating now…"
    : nextRefreshAt == null
      ? null
      : `next update ${countdownLabel(nextRefreshAt - now)}`;

  return (
    <div className={compact ? styles.refreshBarCompact : styles.refreshBar} aria-live="polite">
      <span className={styles.refreshedAt}>
        {compact ? "Stock updated " : "Contracts updated "}{updated}
        {next && <span className={styles.dim}> · {next}</span>}
        {extra}
      </span>
      <button
        type="button"
        className={compact ? styles.btnSm : styles.btn}
        onClick={onRefresh}
        disabled={loading}
        title="Fetch corp contracts from EVE now. It also happens automatically every hour."
      >
        {loading ? "Refreshing…" : "↻ Refresh now"}
      </button>
    </div>
  );
}
