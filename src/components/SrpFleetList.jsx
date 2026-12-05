import React, { useState, useEffect, useCallback, useRef } from "react";
import styles from "./SrpTab.module.css";
import { fmtIsk as fmt } from "../lib/format.js";
import SkeletonRows from "./SkeletonRows.jsx";
import { StatusBadge } from "./srpUi.jsx";
import { fmtFleetWhen } from "./srpFormat.js";
import { reviewQueue } from "./srpStatus.js";

// The status strip at the top of Fleets (0.127.0): what's waiting on you
// (your pending claims and unpaid ISK, from /api/srp/mine) and what's waiting
// on leadership (pending claims across open fleets, from the fleet list).
// Renders nothing when neither has anything to say.
function StatusStrip({ auth, fleets, onSelect, onViewMine }) {
  const [mine, setMine] = useState(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const token = await auth.getAccessToken();
        const res = await fetch("/api/srp/mine", { headers: { Authorization: `Bearer ${token}` } });
        const body = await res.json().catch(() => ({}));
        // A failed read shows no "you" line rather than a false "nothing pending".
        if (!cancelled && res.ok) setMine(body.summary ?? null);
      } catch { /* the strip is a convenience; My SRP shows the real error */ }
    })();
    return () => { cancelled = true; };
  }, [auth]);

  const queue = reviewQueue(fleets);
  const myPending = mine?.pending ?? 0;
  const myOutstanding = mine?.totalOutstanding ?? 0;
  const showMine = mine && (myPending > 0 || myOutstanding > 0);
  if (!showMine && queue.pending === 0) return null;

  return (
    <div className={styles.statusStrip}>
      {showMine && (
        <button type="button" className={`${styles.statusChip} ${styles.statusChipMine}`} onClick={onViewMine}>
          <span className={styles.statusChipLabel}>You</span>
          <span>
            {myPending > 0 && `${myPending} ${myPending === 1 ? "claim" : "claims"} in review`}
            {myPending > 0 && myOutstanding > 0 && " · "}
            {myOutstanding > 0 && <><strong className={styles.paymentAmt}>{fmt(myOutstanding)} ISK</strong> awaiting payout</>}
          </span>
          <span className={styles.statusChipGo} aria-hidden="true">→</span>
        </button>
      )}
      {queue.pending > 0 && (
        <button
          type="button"
          className={`${styles.statusChip} ${styles.statusChipQueue}`}
          onClick={() => onSelect(queue.topFleet.slug ?? queue.topFleet.id)}
          title={`Open ${queue.topFleet.fleetName}, the fleet with the most claims waiting`}
        >
          <span className={styles.statusChipLabel}>Review</span>
          <span>
            {queue.pending} {queue.pending === 1 ? "claim" : "claims"} awaiting a decision
            {queue.fleetCount > 1 ? ` across ${queue.fleetCount} fleets` : ` in ${queue.topFleet.fleetName}`}
          </span>
          <span className={styles.statusChipGo} aria-hidden="true">→</span>
        </button>
      )}
    </div>
  );
}

export default function FleetList({ auth, onSelect, onViewMine }) {
  const [fleets,  setFleets]  = useState(null);
  const [error,   setError]   = useState(null);
  const [scope,   setScope]   = useState("current"); // "current" | "historic"
  const [query,   setQuery]   = useState("");
  const abortRef = useRef(null);

  const load = useCallback(async () => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setError(null);
    try {
      const token = await auth.getAccessToken();
      const res = await fetch("/api/srp/fleets", {
        headers: { Authorization: `Bearer ${token}` },
        signal: ctrl.signal,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load fleets");
      setFleets(data.fleets ?? []);
    } catch (err) {
      if (err.name !== "AbortError") setError(err.message);
    }
  }, [auth]);

  useEffect(() => { load(); return () => abortRef.current?.abort(); }, [load]);

  const currentFleets  = (fleets ?? []).filter((f) => f.status === "open");
  const historicFleets = (fleets ?? []).filter((f) => f.status === "closed");
  const displayed = scope === "current" ? currentFleets : historicFleets;
  // Client-side filter by fleet name or FC — the list is bounded (500) so this
  // stays instant without a server round-trip.
  const q = query.trim().toLowerCase();
  const filtered = q
    ? displayed.filter((f) =>
        (f.fleetName ?? "").toLowerCase().includes(q) ||
        (f.fcCharacterName ?? "").toLowerCase().includes(q))
    : displayed;
  const hasAnyFleet = (fleets ?? []).length > 0;

  return (
    <div className={styles.stack}>
      {fleets !== null && (
        <StatusStrip auth={auth} fleets={fleets} onSelect={onSelect} onViewMine={onViewMine} />
      )}

      <div className={styles.toolbar}>
        <div className={styles.segmented} role="group" aria-label="Which fleets">
          {[
            ["current", "Open", currentFleets.length],
            ["historic", "Closed", historicFleets.length],
          ].map(([value, label, count]) => (
            <button
              key={value}
              type="button"
              className={`${styles.segBtn} ${scope === value ? styles.segBtnOn : ""}`}
              aria-pressed={scope === value}
              onClick={() => setScope(value)}
            >
              {label}
              {count > 0 && <span className={styles.segCount}>{count}</span>}
            </button>
          ))}
        </div>
        {hasAnyFleet && (
          <input
            className={styles.searchInput}
            type="search"
            placeholder="Search fleets by name or FC…"
            aria-label="Search fleets"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        )}
        {q && (
          <span className={styles.dim}>
            {filtered.length} match{filtered.length === 1 ? "" : "es"}
          </span>
        )}
      </div>

      {error && <div className={styles.error}>⚠ {error}</div>}

      {fleets === null && !error && <SkeletonRows rows={5} label="Loading fleets" />}

      {fleets !== null && displayed.length === 0 && (
        <div className={styles.empty}>
          {scope === "current"
            ? "No open fleets. Create one to get started."
            : "No closed fleets yet."}
        </div>
      )}

      {displayed.length > 0 && filtered.length === 0 && (
        <div className={styles.empty}>No {scope === "current" ? "open" : "closed"} fleets match “{query.trim()}”.</div>
      )}

      {filtered.length > 0 && (
        <div className={styles.tableWrap}>
          <table className={`uiTable ${styles.table} ${styles.cardTable}`}>
            <thead>
              <tr>
                <th>Fleet</th>
                <th>FC</th>
                <th>When</th>
                <th>Status</th>
                <th className={styles.num}>Losses</th>
                <th className={styles.num}>Pending</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((f) => (
                <tr key={f.id} onClick={() => onSelect(f.slug ?? f.id)}>
                  <td className={styles.cardTitle}>
                    {/* A real button so the row is reachable by keyboard; the
                        row click is the mouse shortcut. */}
                    <button
                      type="button"
                      className={styles.linkCell}
                      onClick={(e) => { e.stopPropagation(); onSelect(f.slug ?? f.id); }}
                    >
                      {f.fleetName}
                    </button>
                  </td>
                  <td className={styles.dim} data-label="FC">{f.fcCharacterName}</td>
                  <td className={`${styles.dim} ${styles.nowrap}`} data-label="When">
                    {fmtFleetWhen(f)}
                    {f.coversMonth && <span className={styles.monthTag} title="Covers the whole month">month</span>}
                    {f.fromOp && <span className={styles.opTag} title="Scheduled in Fleet Comp">op</span>}
                  </td>
                  <td data-label="Status"><StatusBadge status={f.status} /></td>
                  <td className={`${styles.num} ${styles.dim}`} data-label="Losses">{f.lossCount}</td>
                  <td className={styles.num} data-label="Pending">
                    {f.pendingCount > 0
                      ? <span className={styles.pendingBadge}>{f.pendingCount}</span>
                      : <span className={styles.dim}>—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
