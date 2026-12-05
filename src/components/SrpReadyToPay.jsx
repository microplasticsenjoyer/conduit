import React, { useState, useEffect, useRef } from "react";
import styles from "./SrpTab.module.css";
import { showToast } from "../lib/toast.js";
import { fmtIsk as fmt } from "../lib/format.js";
import { fmtDate, fmtKillDate } from "./srpFormat.js";

// Ready to Pay: approved losses grouped by pilot (`groupReadyToPay`), with
// copy-to-clipboard for the in-game transfer and per-pilot / per-loss "paid".
export default function ReadyToPay({ pilots, canApprove, onMarkPaid }) {
  const [copiedKey, setCopiedKey] = useState(null);
  const [busyKey, setBusyKey] = useState(null);
  const [payErr, setPayErr] = useState(null);
  const [expanded, setExpanded] = useState(new Set());
  const [confirmKey, setConfirmKey] = useState(null);
  const confirmTimer = useRef(null);
  useEffect(() => () => clearTimeout(confirmTimer.current), []);
  const outstanding = pilots.reduce((s, p) => s + p.unpaidTotal, 0);
  const paidTotal = pilots.reduce((s, p) => s + p.paidTotal, 0);
  const paidCount = pilots.filter((p) => p.paid).length;

  function copyText(text, key) {
    navigator.clipboard.writeText(text).then(() => {
      showToast("Copied to clipboard");
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((k) => (k === key ? null : k)), 1500);
    }).catch(() => {});
  }

  // Only emit what's still owed — skip pilots with nothing outstanding so the
  // paste matches exactly what leadership needs to transfer in-game.
  function copyAll() {
    const lines = pilots
      .filter((p) => p.unpaidTotal > 0)
      .map((p) => `${p.name}\t${Math.round(p.unpaidTotal)}`)
      .join("\n");
    if (!lines) { showToast("Nothing outstanding to copy"); return; }
    copyText(lines, "__all__");
  }

  // lossId present → pay just that loss; absent → the pilot's whole balance.
  // busyKey is the lossId or the pilot name so only the pressed control spins.
  async function mark(name, paid, lossId) {
    const key = lossId ?? name;
    setBusyKey(key);
    setPayErr(null);
    try {
      await onMarkPaid(name, paid, lossId);
      showToast(paid ? `Marked ${lossId ? "loss" : name} paid` : "Payment undone");
    } catch (err) {
      setPayErr(err.message);
    } finally {
      setBusyKey(null);
    }
  }

  // Marking paid is two-step: the first click arms the button ("Confirm?",
  // auto-reverts after 3s), the second commits. Undo stays one click — it's
  // the recovery path.
  function requestMark(name, lossId) {
    const key = lossId ?? name;
    if (confirmKey !== key) {
      clearTimeout(confirmTimer.current);
      setConfirmKey(key);
      confirmTimer.current = setTimeout(() => setConfirmKey(null), 3000);
      return;
    }
    clearTimeout(confirmTimer.current);
    setConfirmKey(null);
    mark(name, true, lossId);
  }

  function toggleExpand(name) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }

  return (
    <section className={styles.panel} aria-labelledby="srp-ready-to-pay">
      <div className={styles.panelHead}>
        <h3 className={styles.panelTitle} id="srp-ready-to-pay">Ready to Pay</h3>
        <span className={styles.panelSub}>
          {pilots.length} {pilots.length === 1 ? "pilot" : "pilots"} · <strong className={styles.paymentAmt}>{fmt(outstanding)} ISK</strong> outstanding
          {paidTotal > 0 && ` · ${fmt(paidTotal)} ISK already paid`}
          {paidCount > 0 && ` · ${paidCount}/${pilots.length} fully paid`}
        </span>
        <button
          type="button"
          className={`${styles.btn} ${styles.panelHeadAction} ${copiedKey === "__all__" ? styles.btnSuccess : ""}`}
          onClick={copyAll}
        >
          {copiedKey === "__all__" ? "✓ Copied" : "Copy all (Name⇥Amount)"}
        </button>
      </div>
      {payErr && <div className={styles.error}>⚠ {payErr}</div>}
      <div className={styles.tableWrap}>
        <table className={`uiTable ${styles.table} ${styles.tableStatic} ${styles.cardTable}`}>
          <thead>
            <tr>
              <th>Pilot</th>
              <th className={styles.num}>Losses</th>
              <th className={styles.num}>Amount</th>
              <th>Paid</th>
              <th><span className={styles.srOnly}>Copy</span></th>
            </tr>
          </thead>
          <tbody>
            {pilots.map((p) => {
              const isOpen = expanded.has(p.name);
              return (
              <React.Fragment key={p.name}>
              <tr className={p.paid ? styles.rowPaid : ""}>
                <td className={styles.cardTitle}>
                  <button
                    type="button"
                    className={styles.expandBtn}
                    onClick={() => toggleExpand(p.name)}
                    title={isOpen ? "Hide individual losses" : "Show individual losses"}
                    aria-expanded={isOpen}
                    aria-label={`${isOpen ? "Hide" : "Show"} ${p.name}'s losses`}
                  >
                    {isOpen ? "▾" : "▸"}
                  </button>
                  {p.name}
                  {p.mainName && (
                    <span className={styles.altOfTag} title="Filed under this main in Profile → My Characters">
                      alt of {p.mainName}
                    </span>
                  )}
                </td>
                <td className={`${styles.num} ${styles.dim}`} data-label="Losses">
                  {p.unpaidCount > 0 && p.paidCount > 0
                    ? `${p.unpaidCount} new / ${p.count}`
                    : p.count}
                </td>
                <td className={styles.num} data-label="Amount">
                  {p.unpaidTotal > 0 ? (
                    <>
                      <span className={styles.paymentAmt}>{fmt(p.unpaidTotal)} ISK</span>
                      {p.paidTotal > 0 && (
                        <span className={styles.paidEarlier}>{fmt(p.paidTotal)} ISK already paid</span>
                      )}
                    </>
                  ) : (
                    <span className={styles.dim}>{fmt(p.paidTotal)} ISK paid</span>
                  )}
                </td>
                <td data-label="Paid">
                  {p.paid ? (
                    <span className={styles.paidCell}>
                      <span
                        className={styles.paidBadge}
                        title={p.paidBy ? `Marked paid by ${p.paidBy}` : "Marked paid"}
                      >
                        ✓ {fmtDate(p.paidAt)}
                      </span>
                      {canApprove && (
                        <button
                          type="button"
                          className={styles.linkBtn}
                          onClick={() => mark(p.name, false)}
                          disabled={busyKey === p.name}
                        >
                          {busyKey === p.name ? "…" : "undo all"}
                        </button>
                      )}
                    </span>
                  ) : canApprove ? (
                    <button
                      type="button"
                      className={`${styles.btnSm} ${styles.btnApprove}`}
                      onClick={() => requestMark(p.name)}
                      disabled={busyKey === p.name}
                      title="Record the whole outstanding balance as paid (stamps the current time)"
                    >
                      {busyKey === p.name
                        ? "Saving…"
                        : confirmKey === p.name ? "Confirm?"
                        : p.paidCount > 0 ? "Mark rest paid" : "Mark all paid"}
                    </button>
                  ) : (
                    <span className={styles.dim}>Unpaid</span>
                  )}
                </td>
                <td className={styles.cellEnd}>
                  <button
                    type="button"
                    className={styles.btnSm}
                    onClick={() => copyText(String(Math.round(p.unpaidTotal > 0 ? p.unpaidTotal : p.total)), p.name)}
                    title={p.unpaidTotal > 0 ? "Copy outstanding ISK to clipboard" : "Copy ISK amount to clipboard"}
                  >
                    {copiedKey === p.name ? "✓" : "Copy ISK"}
                  </button>
                </td>
              </tr>
              {isOpen && p.losses.map((l) => (
                <tr key={l.id} className={styles.subRow}>
                  <td className={styles.subRowShip}>
                    {l.shipName ?? "Unknown ship"}
                    {l.killTime && <span className={styles.subRowDate}>{fmtKillDate(l.killTime)}</span>}
                  </td>
                  <td className={styles.hideOnCard}></td>
                  <td className={styles.num} data-label="Amount"><span className={styles.paymentAmt}>{fmt(l.paymentAmount)} ISK</span></td>
                  <td data-label="Paid">
                    {l.paidAt ? (
                      <span className={styles.paidCell}>
                        <span
                          className={styles.paidBadge}
                          title={l.paidBy ? `Paid by ${l.paidBy}` : "Paid"}
                        >
                          ✓ {fmtDate(l.paidAt)}
                        </span>
                        {canApprove && (
                          <button
                            type="button"
                            className={styles.linkBtn}
                            onClick={() => mark(p.name, false, l.id)}
                            disabled={busyKey === l.id}
                          >
                            {busyKey === l.id ? "…" : "undo"}
                          </button>
                        )}
                      </span>
                    ) : canApprove ? (
                      <button
                        type="button"
                        className={`${styles.btnSm} ${styles.btnApprove}`}
                        onClick={() => requestMark(p.name, l.id)}
                        disabled={busyKey === l.id}
                        title="Mark just this loss paid"
                      >
                        {busyKey === l.id ? "Saving…" : confirmKey === l.id ? "Confirm?" : "Mark Paid"}
                      </button>
                    ) : (
                      <span className={styles.dim}>Unpaid</span>
                    )}
                  </td>
                  <td className={styles.hideOnCard}></td>
                </tr>
              ))}
              </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
