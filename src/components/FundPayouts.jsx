import React, { useState, useEffect, useCallback, useRef } from "react";
import styles from "./Fund.module.css";
import { fmtIsk } from "../lib/format.js";
import ConfirmButton from "./ConfirmButton.jsx";
import SkeletonRows from "./SkeletonRows.jsx";
import { showToast } from "../lib/toast.js";
import {
  MONTH_STATUS_LABEL,
  iskForClipboard,
  monthLabel,
  pctLabel,
  rateLabel,
} from "./fundLogic.js";

// The monthly payout checklist (leadership). One row per investor owed for the
// month: copy the exact amount, send it in game, click "Mark paid". Each click
// posts that one investor's interest row, so the fund always matches what has
// actually been sent — no batch to remember at the end, and a mistake is
// undone per row.
//
// Every amount comes from the server's preview (`/api/fund/interest-run`). The
// server recomputes on each POST and refuses one that no longer matches, so
// what's on screen is what gets written.

export default function FundPayouts({ auth, month, onMonthChange, onChanged }) {
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null); // characterId being posted, "all", or "ack"
  const [ackNote, setAckNote] = useState("");
  const abortRef = useRef(null);
  const mounted = useRef(true);

  useEffect(() => () => { mounted.current = false; abortRef.current?.abort(); }, []);

  const load = useCallback(async () => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setError(null);
    try {
      const token = await auth.getAccessToken();
      const res = await fetch(`/api/fund/interest-run?month=${encodeURIComponent(month)}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: ctrl.signal,
      });
      const body = await readJson(res);
      if (!res.ok) throw new Error(body?.error || `Couldn't load payouts (${res.status})`);
      if (mounted.current) setPreview(body);
    } catch (err) {
      if (err.name !== "AbortError" && mounted.current) setError(err.message);
    }
  }, [auth, month]);

  useEffect(() => { setPreview(null); load(); }, [load]);

  async function markPaid(rows, key) {
    if (!rows.length) return;
    setBusy(key);
    setError(null);
    try {
      const token = await auth.getAccessToken();
      const res = await fetch("/api/fund/interest-run", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          month,
          characterIds: rows.map((r) => r.characterId),
          // Not inputs — proof these are the figures on screen. The server
          // recomputes and refuses if they've moved.
          expectedInvestors: rows.length,
          expectedTotal: rows.reduce((s, r) => s + r.amount, 0),
        }),
      });
      const body = await readJson(res);
      if (!res.ok) {
        if (body?.preview && mounted.current) setPreview(body.preview);
        throw new Error(body?.error || `Couldn't mark paid (${res.status})`);
      }
      showToast(
        rows.length === 1
          ? `${rows[0].characterName} marked paid — ${fmtIsk(body.totals.amount)} ISK`
          : `${rows.length} investors marked paid — ${fmtIsk(body.totals.amount)} ISK`,
      );
      onChanged?.();
      await load();
    } catch (err) {
      if (mounted.current) setError(err.message);
    } finally {
      if (mounted.current) setBusy(null);
    }
  }

  // Undo one investor's payout: soft-deletes just their interest entries.
  async function undo(row) {
    setBusy(row.characterId);
    setError(null);
    try {
      const token = await auth.getAccessToken();
      for (const id of row.entryIds ?? []) {
        const res = await fetch(`/api/fund/ledger/${id}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) throw new Error((await readJson(res))?.error || "Undo failed");
      }
      showToast(`${row.characterName} marked unpaid`);
      onChanged?.();
      await load();
    } catch (err) {
      if (mounted.current) setError(err.message);
    } finally {
      if (mounted.current) setBusy(null);
    }
  }

  // "Paid as intended": settles a wrong-amount month without editing the
  // ledger. `remove` takes the mark off, bringing the warning back.
  async function acknowledge(remove = false) {
    setBusy("ack");
    setError(null);
    try {
      const token = await auth.getAccessToken();
      const res = remove
        ? await fetch(`/api/fund/acknowledge?month=${encodeURIComponent(month)}`, {
            method: "DELETE",
            headers: { Authorization: `Bearer ${token}` },
          })
        : await fetch("/api/fund/acknowledge", {
            method: "POST",
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
            body: JSON.stringify({ month, note: ackNote.trim() }),
          });
      const body = await readJson(res);
      if (!res.ok) throw new Error(body?.error || `Couldn't save (${res.status})`);
      showToast(remove ? `${monthLabel(month)} flagged again` : `${monthLabel(month)} marked as paid as intended`);
      setAckNote("");
      onChanged?.();
      await load();
    } catch (err) {
      if (mounted.current) setError(err.message);
    } finally {
      if (mounted.current) setBusy(null);
    }
  }

  async function copy(row) {
    const text = iskForClipboard(row.amount);
    try {
      await navigator.clipboard.writeText(text);
      showToast(`Copied ${text} ISK for ${row.characterName}`);
    } catch {
      showToast(`Couldn't copy — the amount is ${text}`);
    }
  }

  const months = (preview?.months ?? []).filter((m) => m.status !== "none");
  const rows = (preview?.rows ?? []).filter((r) => r.amount > 0 || r.existing !== null);
  const toPay = rows.filter((r) => r.skipReason === null);
  const paid = rows.filter((r) => r.existing !== null);
  const waiting = (preview?.rows ?? []).filter((r) => r.skipReason === "starts next month");
  const leftToSend = toPay.reduce((s, r) => s + r.amount, 0);
  const monthState = (preview?.months ?? []).find((m) => m.month === month) ?? null;
  const intended = monthState?.status === "acknowledged";

  return (
    <div className={`${styles.panel} ${styles.panelLeadership}`}>
      <div className={styles.interestHead}>
        <div>
          <span className={styles.panelTitle}>Pay interest</span>
          <span className={styles.panelSubtitle}>
            {" "}· copy each amount, send it in game, then mark it paid
          </span>
        </div>
      </div>

      {months.length > 0 && (
        <div className={styles.monthStrip} role="list" aria-label="Interest by month">
          {months.map((m) => (
            <button
              key={m.month}
              type="button"
              role="listitem"
              className={`${styles.monthChip} ${styles[`month_${m.status}`] ?? ""} ${m.month === month ? styles.monthChipActive : ""}`}
              aria-pressed={m.month === month}
              onClick={() => onMonthChange(m.month)}
              title={`${monthLabel(m.month)} — ${MONTH_STATUS_LABEL[m.status] ?? m.status} · ${rateLabel(m.model, m.ratePct)}`}
            >
              <span className={styles.monthChipMonth}>{monthLabel(m.month)}</span>
              <span className={styles.monthChipStatus}>{MONTH_STATUS_LABEL[m.status] ?? m.status}</span>
            </button>
          ))}
        </div>
      )}

      {error && <div className={styles.error} role="alert">⚠ {error}</div>}
      {!preview && !error && <SkeletonRows rows={3} label="Loading payouts" />}

      {preview && (
        <>
          <div className={styles.interestSummary}>
            <span>
              <strong>{monthLabel(month)}</strong> · {rateLabel(preview.model, preview.ratePct)}
            </span>
            <span>
              {paid.length} of {rows.length} paid
              {toPay.length > 0 && <> · <strong>{fmtIsk(leftToSend)} ISK</strong> left to send</>}
            </span>
          </div>

          {rows.length === 0 ? (
            <div className={styles.dim}>Nothing is owed for {monthLabel(month)}.</div>
          ) : (
            <ul className={styles.payList}>
              {rows.map((r) => {
                const isPaid = r.existing !== null;
                const wrong = isPaid && Math.abs(r.existing - r.amount) > 1;
                return (
                  <li key={r.characterId} className={`${styles.payRow} ${isPaid ? styles.payRowDone : ""}`}>
                    <span className={styles.payName}>{r.characterName}</span>
                    <span className={styles.payAmount}>
                      {fmtIsk(isPaid ? r.existing : r.amount)} ISK
                      {preview.model === "tiered" && r.ratePct != null && (
                        <span className={styles.dim}> {pctLabel(r.ratePct)}</span>
                      )}
                    </span>
                    <span className={styles.payActions}>
                      {isPaid ? (
                        <>
                          <span className={!wrong ? styles.payDone : intended ? styles.payIntended : styles.payWrong}>
                            {!wrong ? "✓ paid" : intended ? `✓ as intended (rule: ${fmtIsk(r.amount)})` : `✗ should be ${fmtIsk(r.amount)}`}
                          </span>
                          <button
                            type="button"
                            className={`${styles.btn} ${styles.btnGhost} ${styles.btnSm}`}
                            onClick={() => undo(r)}
                            disabled={busy !== null}
                          >
                            Undo
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            className={`${styles.btn} ${styles.btnGhost} ${styles.btnSm}`}
                            onClick={() => copy(r)}
                            title="Copy the exact amount for EVE's Give ISK window"
                          >
                            Copy amount
                          </button>
                          <button
                            type="button"
                            className={`${styles.btn} ${styles.btnSm}`}
                            onClick={() => markPaid([r], r.characterId)}
                            disabled={busy !== null}
                          >
                            {busy === r.characterId ? "Saving…" : "Mark paid"}
                          </button>
                        </>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}

          {monthState?.status === "mismatch" && monthState.unpaid === 0 && (
            <div className={styles.ackBox}>
              <span>
                {monthLabel(month)} paid <strong>{fmtIsk(monthState.paid)} ISK</strong> against{" "}
                <strong>{fmtIsk(monthState.expected)} ISK</strong> owed
                {Math.abs(monthState.delta) > 1
                  ? ` (${monthState.delta > 0 ? "+" : "−"}${fmtIsk(Math.abs(monthState.delta))})`
                  : ", the right total split differently between investors"}. If that was on purpose, mark
                it as intended: the ledger keeps what was actually paid, and the warning clears.
              </span>
              <div className={styles.ackRow}>
                <input
                  className={styles.ackInput}
                  value={ackNote}
                  onChange={(e) => setAckNote(e.target.value)}
                  placeholder="Why, e.g. rate raised mid-month"
                  maxLength={500}
                  aria-label="Why the amount was intended"
                />
                <ConfirmButton
                  className={styles.btn}
                  confirmLabel="Confirm — paid as intended"
                  onConfirm={() => acknowledge(false)}
                  timeout={6000}
                  disabled={busy !== null || !ackNote.trim()}
                >
                  {busy === "ack" ? "Saving…" : "Mark as intended"}
                </ConfirmButton>
              </div>
            </div>
          )}

          {intended && (
            <div className={styles.ackBox} data-done="1">
              <span>
                ✓ Paid as intended: {fmtIsk(monthState.paid)} ISK against {fmtIsk(monthState.expected)} ISK owed
                {monthState.ack?.byName ? ` · marked by ${monthState.ack.byName}` : ""}
                {monthState.ack?.note ? ` — “${monthState.ack.note}”` : ""}
              </span>
              <div className={styles.ackRow}>
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnGhost} ${styles.btnSm}`}
                  onClick={() => acknowledge(true)}
                  disabled={busy !== null}
                >
                  Remove mark
                </button>
              </div>
            </div>
          )}

          {waiting.length > 0 && (
            <div className={styles.helperText}>
              Not earning yet (deposited in {monthLabel(month)}): {waiting.map((r) => r.characterName).join(", ")}.
            </div>
          )}

          {toPay.length > 1 && (
            <div className={styles.interestActions}>
              <ConfirmButton
                className={`${styles.btn} ${styles.btnGhost}`}
                confirmLabel={`Confirm — mark all ${toPay.length} paid (${fmtIsk(leftToSend)} ISK)`}
                onConfirm={() => markPaid(toPay, "all")}
                timeout={6000}
                disabled={busy !== null}
              >
                {busy === "all" ? "Saving…" : `Mark all ${toPay.length} paid`}
              </ConfirmButton>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// A non-JSON body (an HTML 502 from the edge) must not surface to the user as
// "Unexpected token '<'".
async function readJson(res) {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
