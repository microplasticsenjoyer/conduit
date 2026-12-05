import React, { useState, useEffect, useCallback, useRef } from "react";
import styles from "./SrpTab.module.css";
import { fmtIsk as fmt } from "../lib/format.js";
import SkeletonRows from "./SkeletonRows.jsx";
import { StatCard, ClaimProgress } from "./srpUi.jsx";
import { fmtKillDate } from "./srpFormat.js";

// My SRP: every claim of the caller's character cluster across all fleets,
// each with a Filed → Decided → Paid tracker (0.127.0).
export default function MyClaims({ auth, onSelect }) {
  const [data,  setData]  = useState(null);
  const [error, setError] = useState(null);
  const abortRef = useRef(null);

  const load = useCallback(async () => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setError(null);
    try {
      const token = await auth.getAccessToken();
      const res = await fetch("/api/srp/mine", {
        headers: { Authorization: `Bearer ${token}` },
        signal: ctrl.signal,
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Failed to load your SRP");
      setData(body);
    } catch (err) {
      if (err.name !== "AbortError") setError(err.message);
    }
  }, [auth]);

  useEffect(() => { load(); return () => abortRef.current?.abort(); }, [load]);

  const summary = data?.summary ?? null;
  const losses = data?.losses ?? [];
  // My SRP covers every character filed under your main (0.107.0). The Pilot
  // column only earns its width once more than one of them has a claim.
  const multiPilot = new Set(losses.map((l) => l.characterId)).size > 1;

  return (
    <div className={styles.stack}>
      {error && <div className={styles.error}>⚠ {error}</div>}

      {!error && data === null && <SkeletonRows rows={6} label="Loading my SRP" />}

      {summary && (
        <div className={`${styles.statsRow} ${styles.statsRow6}`}>
          <StatCard label="Pending"      value={summary.pending}  accent="warning" />
          <StatCard label="Approved"     value={summary.approved} accent="success" />
          <StatCard label="Rejected"     value={summary.rejected} accent="danger" />
          <StatCard label="Approved ISK" value={`${fmt(summary.totalApproved)} ISK`} accent="success" />
          <StatCard label="Paid Out"     value={`${fmt(summary.totalPaid)} ISK`} accent="success" />
          <StatCard label="Outstanding"  value={`${fmt(summary.totalOutstanding)} ISK`} />
        </div>
      )}

      {data !== null && losses.length === 0 && !error && (
        <div className={styles.empty}>
          You haven't filed any SRP claims yet. Open a fleet under <strong>Fleets</strong> to file a loss.
        </div>
      )}

      {losses.length > 0 && (
        <div className={styles.tableWrap}>
          <table className={`uiTable ${styles.table} ${styles.tableStatic} ${styles.cardTable}`}>
            <thead>
              <tr>
                <th>Fleet</th>
                {multiPilot && <th>Pilot</th>}
                <th>Ship</th>
                <th>Lost</th>
                <th className={styles.num}>Loss Value</th>
                <th className={styles.num}>Payment</th>
                <th>Progress</th>
              </tr>
            </thead>
            <tbody>
              {losses.map((l) => {
                const slug = l.fleetSlug ?? l.fleetId;
                return (
                  <tr key={l.id}>
                    <td className={styles.cardTitle}>
                      {slug ? (
                        <button type="button" className={styles.linkCell} onClick={() => onSelect(slug)}>
                          {l.fleetName ?? "—"}
                        </button>
                      ) : (l.fleetName ?? "—")}
                    </td>
                    {multiPilot && <td data-label="Pilot">{l.characterName ?? <span className={styles.dim}>—</span>}</td>}
                    <td data-label="Ship">{l.shipName ?? <span className={styles.dim}>Unknown</span>}</td>
                    <td className={`${styles.dim} ${styles.nowrap}`} data-label="Lost">{l.killTime ? fmtKillDate(l.killTime) : "—"}</td>
                    <td className={styles.num} data-label="Loss value">{fmt(l.lossValue)} ISK</td>
                    <td className={styles.num} data-label="Payment">
                      {l.status === "approved"
                        ? <span className={styles.paymentAmt}>{fmt(l.paymentAmount)} ISK</span>
                        : <span className={styles.dim}>—</span>}
                    </td>
                    <td data-label="Progress">
                      <ClaimProgress loss={l} />
                      {l.status === "rejected" && l.rejectionReason && (
                        <span className={styles.rejReasonInline}>{l.rejectionReason}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
