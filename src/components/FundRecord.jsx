import React, { useState, useEffect, useRef } from "react";
import styles from "./Fund.module.css";
import { fmtIsk } from "../lib/format.js";
import ConfirmButton from "./ConfirmButton.jsx";
import { parseIskInput, defaultEntryMonth } from "./fundLogic.js";

// Record a deposit, withdrawal or correction in one line: pick the action, the
// investor, type the amount the way it's said in game ("5b", "500m"), confirm.
// The month defaults to this month — the month the ISK changed hands — or, in a
// flat-rate month before the tiered schedule starts, next month
// (`defaultEntryMonth`), and is tucked behind "different month" because it's almost never needed. Interest
// isn't entered here: it's marked paid from the payout checklist.

const ACTIONS = [
  { value: "deposit", label: "Deposit", verb: "deposit", sign: "+" },
  { value: "withdrawal", label: "Withdraw", verb: "withdrawal", sign: "−" },
  { value: "adjustment", label: "Correction", verb: "correction", sign: "" },
];

export default function FundRecord({ auth, currentMonth, tieredSince, investors, prefill, onChange }) {
  const [action, setAction] = useState("deposit");
  const [name, setName] = useState("");
  const [amountText, setAmountText] = useState("");
  const [note, setNote] = useState("");
  const [month, setMonth] = useState(defaultEntryMonth(currentMonth, tieredSince));
  const [showMonth, setShowMonth] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(null);
  const amountRef = useRef(null);

  // An investor row's Deposit/Withdraw button fills the form and jumps to the
  // amount, so recording a payment is: click, type "5b", confirm.
  useEffect(() => {
    if (!prefill) return;
    setAction(prefill.action);
    setName(prefill.name);
    setError(null);
    setSuccess(null);
    amountRef.current?.focus();
  }, [prefill]);

  const isCorrection = action === "adjustment";
  const amount = parseIskInput(amountText, { allowNegative: isCorrection });
  const investor = (investors ?? []).find(
    (i) => i.characterName?.toLowerCase() === name.trim().toLowerCase()
  );
  const meta = ACTIONS.find((a) => a.value === action);
  const ready = name.trim() && amount !== null && /^\d{4}-\d{2}$/.test(month);

  async function submit() {
    if (!ready) return;
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      const token = await auth.getAccessToken();
      const res = await fetch("/api/fund/ledger", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          characterName: name.trim(),
          ...(investor ? { characterId: investor.characterId } : {}),
          kind: action,
          amount,
          effectiveMonth: month,
          notes: note.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't record that");
      setSuccess(
        `Recorded ${meta.verb} of ${fmtIsk(Math.abs(amount))} ISK for ${data.entry.characterName}.`
        + (data.warning ? ` ${data.warning}` : "")
      );
      setAmountText("");
      setNote("");
      onChange?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className={styles.recordForm} onSubmit={(e) => e.preventDefault()}>
      <span className={styles.panelTitle}>Record a deposit or withdrawal</span>
      {error && <div className={styles.error} role="alert">⚠ {error}</div>}
      {success && <div className={styles.success} role="status">✓ {success}</div>}

      <div className={styles.segmented} role="group" aria-label="What happened">
        {ACTIONS.map((a) => (
          <button
            key={a.value}
            type="button"
            className={`${styles.segBtn} ${action === a.value ? styles.segBtnActive : ""}`}
            aria-pressed={action === a.value}
            onClick={() => setAction(a.value)}
          >
            {a.label}
          </button>
        ))}
      </div>

      <div className={styles.recordRow}>
        <label className={styles.fieldRow}>
          <span className={styles.label}>Investor</span>
          <input
            className={styles.input}
            type="text"
            list="fund-investor-names"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="In-game name"
            autoComplete="off"
          />
          <datalist id="fund-investor-names">
            {(investors ?? []).map((i) => <option key={i.characterId} value={i.characterName} />)}
          </datalist>
          <span className={styles.helperText}>
            {investor
              ? `Balance ${fmtIsk(investor.balance)} ISK`
              : name.trim() ? "New investor — checked against EVE when saved" : " "}
          </span>
        </label>

        <label className={styles.fieldRow}>
          <span className={styles.label}>Amount</span>
          <input
            ref={amountRef}
            className={styles.input}
            type="text"
            inputMode="decimal"
            value={amountText}
            onChange={(e) => setAmountText(e.target.value)}
            placeholder={isCorrection ? "e.g. 500m or -500m" : "e.g. 5b or 500m"}
            autoComplete="off"
          />
          <span className={`${styles.helperText} ${amountText && amount === null ? styles.helperWarn : ""}`}>
            {amount !== null
              ? `= ${Math.abs(amount).toLocaleString("en-US")} ISK${isCorrection ? (amount < 0 ? " off the balance" : " onto the balance") : ""}`
              : amountText ? "Not an amount — try 5b, 500m or 250k" : " "}
          </span>
        </label>

        <label className={styles.fieldRow}>
          <span className={styles.label}>Note (optional)</span>
          <input
            className={styles.input}
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={2000}
            placeholder={isCorrection ? "Why — e.g. typo in the May deposit" : "e.g. sent via corp wallet"}
          />
          <span className={styles.helperText}>{" "}</span>
        </label>
      </div>

      <div className={styles.formActions}>
        <ConfirmButton
          className={`${styles.btn} ${styles.btnSolid}`}
          confirmLabel={ready
            ? `Confirm — ${meta.sign}${fmtIsk(Math.abs(amount))} ISK for ${name.trim()}`
            : "Confirm"}
          onConfirm={submit}
          timeout={6000}
          disabled={!ready || submitting}
        >
          {submitting ? "Saving…" : `Record ${meta.verb}`}
        </ConfirmButton>
        {showMonth ? (
          <label className={styles.inlineMonth}>
            <span className={styles.label}>Month</span>
            <input
              className={styles.input}
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
            />
          </label>
        ) : (
          <button type="button" className={styles.smallLink} onClick={() => setShowMonth(true)}>
            Happened in a different month?
          </button>
        )}
      </div>
      <span className={styles.helperText}>
        Deposits start earning interest the month after they arrive. ISK withdrawn earns
        nothing in the month it leaves.
      </span>
    </form>
  );
}
