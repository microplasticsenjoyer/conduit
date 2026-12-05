import React, { useEffect, useRef, useState } from "react";
import styles from "./SrpTab.module.css";
import { claimSteps } from "./srpStatus.js";
import { fmtDay } from "./srpFormat.js";

// Small presentational pieces shared by the SRP views (split out of
// SrpTab.jsx in 0.127.0).

export function StatusBadge({ status }) {
  const cls = {
    open:     styles.badgeOpen,
    closed:   styles.badgeClosed,
    pending:  styles.badgePending,
    approved: styles.badgeApproved,
    rejected: styles.badgeRejected,
  }[status] ?? styles.badgeClosed;
  return <span className={`${styles.badge} ${cls}`}>{status}</span>;
}

// A stat tile. With `onClick` it is a toggle button (the fleet view's tiles
// double as the status filter, 0.127.0) and `active` lights it.
export function StatCard({ label, value, sub, accent, onClick, active }) {
  const accentCls = accent === "success" ? styles.statCardSuccess
    : accent === "warning" ? styles.statCardWarning
    : accent === "danger"  ? styles.statCardDanger
    : "";
  const cls = [styles.statCard, accentCls, onClick ? styles.statCardButton : "", active ? styles.statCardActive : ""]
    .filter(Boolean).join(" ");
  const body = (
    <>
      <span className={styles.statLabel}>{label}</span>
      <span className={styles.statValue}>{value}</span>
      {sub && <span className={styles.statSub}>{sub}</span>}
    </>
  );
  if (!onClick) return <div className={cls}>{body}</div>;
  return (
    <button type="button" className={cls} onClick={onClick} aria-pressed={!!active}>
      {body}
    </button>
  );
}

// "⋯" overflow menu for secondary actions. Closes on an outside click, on
// Escape, and after an item runs. Items are rendered by the caller so a
// ConfirmButton can live inside one (Delete stays two-click).
export function MoreMenu({ label = "More actions", children, disabled }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    function onDown(e) {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false);
    }
    function onKey(e) { if (e.key === "Escape") setOpen(false); }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div className={styles.moreMenu} ref={rootRef}>
      <button
        type="button"
        className={styles.moreBtn}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
      >
        ⋯
      </button>
      {open && (
        <div className={styles.moreList} role="menu">
          {typeof children === "function" ? children(() => setOpen(false)) : children}
        </div>
      )}
    </div>
  );
}

// My SRP's Filed → Decided → Paid tracker (0.127.0). The step a claim is
// waiting on pulses; a rejection ends the line in red.
export function ClaimProgress({ loss }) {
  const steps = claimSteps(loss);
  return (
    <ol className={styles.progress} aria-label="Claim progress">
      {steps.map((s) => (
        <li key={s.key} className={`${styles.progressStep} ${styles["progress_" + s.state] ?? ""}`}>
          <span className={styles.progressDot} aria-hidden="true">
            {s.state === "done" ? "✓" : s.state === "failed" ? "✕" : ""}
          </span>
          <span className={styles.progressLabel}>
            {s.label}
            {s.at && <span className={styles.progressAt}>{fmtDay(s.at)}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}
