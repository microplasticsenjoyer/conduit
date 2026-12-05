import React, { useState, useEffect, useCallback, useRef } from "react";
import styles from "./AdminAudit.module.css";
import SkeletonRows from "./SkeletonRows.jsx";
import { fmtDate, timeAgo } from "../lib/format.js";

// Admin → Audit sub-tab. Reads the append-only admin_audit_log via the
// leader-gated /api/admin/audit endpoint: who did what sensitive action, when.

const ACTION_FILTERS = [
  { v: "", label: "All actions" },
  { v: "ERROR", label: "⚠ Server errors" },
  { v: "BACKUP_EXPORT", label: "Backup export" },
  { v: "GRANT_ADMIN", label: "Grant admin" },
  { v: "REVOKE_ADMIN", label: "Revoke admin" },
  { v: "GUEST_GRANT", label: "Guest grant" },
  { v: "GUEST_REVOKE", label: "Guest revoke" },
  { v: "MEMBER_SYNC", label: "Member sync" },
  { v: "MEMBER_ADD_ROLE", label: "Member +role" },
  { v: "MEMBER_REMOVE_ROLE", label: "Member −role" },
  { v: "MEMBER_DELETE", label: "Member delete" },
  { v: "SRP_APPROVE", label: "SRP approve" },
  { v: "SRP_REJECT", label: "SRP reject" },
  { v: "SRP_PAY", label: "SRP pay" },
  { v: "SRP_UNPAY", label: "SRP un-pay" },
  { v: "SRP_FLEET_DELETE", label: "SRP fleet delete" },
  { v: "FUND_LEDGER_ADD", label: "Fund add" },
  { v: "FUND_LEDGER_EDIT", label: "Fund edit" },
  { v: "FUND_LEDGER_DELETE", label: "Fund delete" },
  { v: "FUND_LEDGER_RESTORE", label: "Fund restore" },
  { v: "FUND_RATE_SET", label: "Fund rate set" },
  { v: "FUND_INTEREST_RUN", label: "Fund interest run" },
  { v: "FUND_INTEREST_UNDO", label: "Fund interest undo" },
  { v: "FUND_MONTH_ACK", label: "Fund month marked as intended" },
  { v: "FUND_MONTH_UNACK", label: "Fund month mark removed" },
  { v: "INCOME_ADD", label: "Income add" },
  { v: "INCOME_EDIT", label: "Income edit" },
  { v: "INCOME_DELETE", label: "Income delete" },
  { v: "INCOME_RESTORE", label: "Income restore" },
  { v: "FORUM_CATEGORY_DELETE", label: "Forum category delete" },
  { v: "FORUM_TOPIC_DELETE", label: "Forum topic delete" },
  { v: "FORUM_POLL_DELETE", label: "Forum poll removed" },
  { v: "FORUM_POST_DELETE", label: "Forum post delete" },
  { v: "JUMP_SPOT_DELETE", label: "Cyno spot delete" },
  { v: "ANNOUNCEMENT_POST", label: "Announcement post" },
  { v: "ANNOUNCEMENT_EDIT", label: "Announcement edit" },
  { v: "ANNOUNCEMENT_DELETE", label: "Announcement delete" },
];

// Pretty one-line summary of a details JSON blob.
function summariseDetails(details) {
  if (!details || typeof details !== "object") return "";
  return Object.entries(details)
    .filter(([, v]) => v != null && v !== "")
    .map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`)
    .join(" · ");
}

export default function AdminAudit({ auth }) {
  const [action, setAction] = useState("");
  const [page, setPage] = useState(0);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  // Latest-request-wins across quick page / filter changes.
  const seq = useRef(0);
  const load = useCallback(async () => {
    const mine = ++seq.current;
    setData(null); setError(null);
    try {
      const token = await auth.getAccessToken();
      const qs = new URLSearchParams({ page: String(page) });
      if (action) qs.set("action", action);
      const r = await fetch(`/api/admin/audit?${qs}`, { headers: { Authorization: `Bearer ${token}` } });
      const j = await r.json().catch(() => ({}));
      if (mine !== seq.current) return;
      if (!r.ok) throw new Error(j.error || "Failed to load audit log");
      setData(j);
    } catch (e) {
      if (mine === seq.current) setError(e.message);
    }
  }, [auth, page, action]);
  useEffect(() => { load(); }, [load]);

  // Reset to page 0 whenever the filter changes.
  function onFilter(v) { setAction(v); setPage(0); }

  return (
    <div className={styles.audit}>
      <div className={styles.controls}>
        <h3 className={styles.title}>Audit Log</h3>
        <select className={styles.input} value={action} aria-label="Filter by action" onChange={(e) => onFilter(e.target.value)}>
          {ACTION_FILTERS.map((a) => <option key={a.v} value={a.v}>{a.label}</option>)}
        </select>
      </div>
      <p className={styles.blurb}>An append-only record of sensitive leadership actions (admin, SRP, finances, guests, forum moderation) — plus server errors, highlighted in red.</p>

      {error && <div className={styles.error}>⚠ {error}</div>}
      {!data && !error && <SkeletonRows rows={10} label="Loading audit log" />}
      {data && (
        data.entries.length === 0 ? (
          <p className={styles.dim}>No audit entries{action ? " for this action" : ""} yet.</p>
        ) : (
          <>
            <table className={`${styles.table} dataTable scrollTable`}>
              <thead>
                <tr><th>When</th><th>Actor</th><th>Action</th><th>Target</th><th>Details</th></tr>
              </thead>
              <tbody>
                {data.entries.map((e) => (
                  <tr key={e.id} className={e.action === "ERROR" ? styles.errorRow : undefined}>
                    <td title={fmtDate(e.createdAt)}>{timeAgo(e.createdAt)}</td>
                    <td>{e.actorName || e.actorId}</td>
                    <td><code className={e.action === "ERROR" ? styles.actionError : styles.action}>{e.action}</code></td>
                    <td className={styles.dim}>{e.targetType ? `${e.targetType}:${e.targetId ?? ""}` : (e.targetId ?? "")}</td>
                    <td className={styles.details}>{summariseDetails(e.details)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {(page > 0 || data.hasMore) && (
              <div className={styles.pager}>
                <button className={styles.btnGhost} disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>← Newer</button>
                <span className={styles.pageNum}>Page {page + 1}</span>
                <button className={styles.btnGhost} disabled={!data.hasMore} onClick={() => setPage((p) => p + 1)}>Older →</button>
              </div>
            )}
          </>
        )
      )}
    </div>
  );
}
