import React, { useMemo, useState } from "react";
import styles from "./LpStore.module.css";
import InfoTip from "./InfoTip.jsx";
import { fmtIsk } from "../lib/format.js";
import { showToast } from "../lib/toast.js";
import { planLpSpend, planMultibuy, MARKET_SHARE } from "./lpPlanner.js";

// "Spend my LP" (0.175.0): enter the LP you hold and how many days you'll sell
// over; lpPlanner.js splits it across this store's liquid items, best ISK/LP
// first, never planning more of an item than its market takes in that time.

const KEY = "conduit:lpStore:plan";
function readPlan() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return { lp: String(v.lp ?? ""), days: String(v.days ?? "7"), types: Array.isArray(v.types) ? v.types : [] };
  } catch {
    return { lp: "", days: "7", types: [] };
  }
}

const fmt = (v) => fmtIsk(v, { zeroDash: true, maxFractionDigits: 2 });
const fmtLp = (v) => (v == null || !Number.isFinite(v) ? "—" : Math.round(v).toLocaleString("en-US"));
const num = (s) => Math.max(0, parseFloat(String(s).replace(/[, _]/g, "")) || 0);

// The "type" chip for an offer: "built" for a blueprint offer we price as its
// product, otherwise its EVE category id as a string.
export const BUILT_TYPE = "built";

export default function LpPlanner({ offers, lpPrice, historyLoaded, unchecked = 0, categoryLabels = {}, onClose }) {
  const [draft, setDraft] = useState(readPlan);
  const lp = num(draft.lp);
  const days = Math.max(1, Math.min(90, Math.round(num(draft.days)) || 7));

  function update(field, value) {
    setDraft((d) => {
      const next = { ...d, [field]: value };
      try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }

  // Type filters (0.175.0): plan only from the picked kinds — ships, built
  // BPCs, implants… None picked means every kind.
  const typeOptions = useMemo(() => {
    const seen = new Map();
    for (const o of offers ?? []) {
      if (o.liquidity !== "liquid") continue;
      if (o.built) seen.set(BUILT_TYPE, "Built from BPC");
      if (o.categoryId != null) {
        const k = String(o.categoryId);
        if (!seen.has(k)) seen.set(k, categoryLabels[o.categoryId] ?? "Other");
      }
    }
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [offers, categoryLabels]);
  const types = draft.types.filter((t) => typeOptions.some(([k]) => k === t));
  const picked = useMemo(() => {
    if (!types.length) return offers;
    return (offers ?? []).filter((o) =>
      types.includes(String(o.categoryId)) || (o.built && types.includes(BUILT_TYPE)));
  }, [offers, types.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps

  function toggleType(k) {
    update("types", types.includes(k) ? types.filter((t) => t !== k) : [...types, k]);
  }

  const plan = useMemo(() => planLpSpend(picked, { lp, days }), [picked, lp, days]);
  const lpBought = lpPrice > 0 ? plan.lpUsed * lpPrice : null;

  function copyAll() {
    const text = planMultibuy(plan.lines);
    if (!text) return;
    navigator.clipboard.writeText(text).catch(() => {});
    showToast("Copied to clipboard");
  }

  return (
    <section className={styles.planner} aria-label="Spend my LP">
      <div className={styles.worthHead}>
        <div className={styles.topPicksLabel}>
          SPEND MY LP
          <InfoTip>
            Splits your LP across this store's liquid items, best ISK/LP first. It never plans
            more of an item than you could sell in the days given, taking about
            {" "}{Math.round(MARKET_SHARE * 100)}% of what trades each day, since you won't be the
            only seller, and never more than are listed at Jita right now, since doubling the
            supply would undercut the price. Uses your sales tax, broker fee and MFG tax.
          </InfoTip>
        </div>
        <button type="button" className={styles.toggleBtn} onClick={onClose}>CLOSE</button>
      </div>

      <div className={styles.plannerInputs}>
        <label className={styles.field}>
          <span className={styles.label}>LP YOU HAVE</span>
          <input
            className={styles.numInput}
            type="text"
            inputMode="numeric"
            placeholder="e.g. 500000"
            value={draft.lp}
            onChange={(e) => update("lp", e.target.value)}
          />
        </label>
        <label className={styles.field}>
          <span className={styles.label}>SELL OVER (DAYS)</span>
          <input
            className={styles.numInput}
            type="text"
            inputMode="numeric"
            value={draft.days}
            onChange={(e) => update("days", e.target.value)}
          />
        </label>
      </div>

      {typeOptions.length > 1 && (
        <div className={styles.chipRow} role="group" aria-label="Plan only these kinds of items">
          <button
            type="button"
            className={`${styles.chip} ${types.length === 0 ? styles.chipActive : ""}`}
            onClick={() => update("types", [])}
            aria-pressed={types.length === 0}
          >
            ALL
          </button>
          {typeOptions.map(([k, label]) => (
            <button
              key={k}
              type="button"
              className={`${styles.chip} ${types.includes(k) ? styles.chipActive : ""}`}
              onClick={() => toggleType(k)}
              aria-pressed={types.includes(k)}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {!historyLoaded ? (
        <p className={styles.worthNote}>Waiting for trade history to see what sells…</p>
      ) : lp <= 0 ? (
        <p className={styles.worthNote}>Enter the LP you have to see a plan.</p>
      ) : plan.lines.length === 0 ? (
        <p className={styles.worthNote}>
          {plan.liquidCount > 0 && plan.leftReason === "small"
            ? `Not enough LP for any liquid item here — the cheapest takes ${fmtLp(plan.cheapestLp)} LP.`
            : types.length > 0 && plan.liquidCount === 0
              ? "None of the picked kinds trade steadily here. Try ALL or another kind."
              : unchecked > 0
              ? `Nothing to plan yet — ${unchecked} items are still waiting for their trade history.`
              : "Nothing in this store trades steadily enough to plan around."}
        </p>
      ) : (
        <>
          <div className={styles.plannerTotals}>
            <span><b>{plan.lines.length}</b> {plan.lines.length === 1 ? "item" : "items"}</span>
            <span><b>{fmtLp(plan.lpUsed)}</b> LP used</span>
            <span>Pay <b>{fmt(plan.iskIn)}</b></span>
            <span>Sell for <b className={styles.sell}>{fmt(plan.iskOut)}</b></span>
            <span>
              Profit <b className={plan.profit >= 0 ? styles.sell : styles.danger}>{fmt(plan.profit)}</b>
              {" "}({fmtLp(plan.iskPerLp)} ISK/LP)
            </span>
            {lpBought != null && (
              <span>
                After LP at {fmtLp(lpPrice)}:{" "}
                <b className={plan.profit - lpBought >= 0 ? styles.sell : styles.danger}>{fmt(plan.profit - lpBought)}</b>
              </span>
            )}
          </div>
          {unchecked > 0 && (
            <p className={`${styles.worthNote} ${styles.worthThin}`}>
              {unchecked} items are still waiting for their trade history, so this plan may change.
            </p>
          )}
          {plan.lpLeft > 0 && (
            <p className={`${styles.worthNote} ${styles.worthThin}`}>
              {plan.leftReason === "small"
                ? `${fmtLp(plan.lpLeft)} LP left over: less than the next liquid item costs.`
                : unchecked > 0
                  ? `${fmtLp(plan.lpLeft)} LP left over so far.`
                  : `${fmtLp(plan.lpLeft)} LP left over: the liquid markets here can't take more in ${days} days (sales pace and what is listed at Jita). Try more days or another store.`}
            </p>
          )}
          {/* About ten rows tall; the rest scroll inside, header pinned. */}
          <div className={`${styles.wrapper} ${styles.plannerScroll}`} tabIndex={0} aria-label={`${plan.lines.length} items in the plan`}>
            <table className={`uiTable ${styles.plannerTable}`}>
              <thead>
                <tr>
                  <th className={styles.thName}>ITEM</th>
                  <th className={styles.thNum}>REDEEM</th>
                  <th className={styles.thNum}>LP</th>
                  <th className={styles.thNum}>PAY</th>
                  <th className={styles.thNum}>SELL FOR</th>
                  <th className={styles.thNum}>ISK/LP</th>
                  <th className={styles.thNum}>DAYS</th>
                </tr>
              </thead>
              <tbody>
                {plan.lines.map((l) => (
                  <tr key={l.offer.offerId}>
                    <td className={styles.tdName}>
                      {l.offer.name}
                      {l.offer.quantity > 1 && <span className={styles.dimNote}> · {l.units.toLocaleString()} units</span>}
                      {l.cappedBy === "stock" && (
                        <span className={styles.dimNote}> · capped at Jita stock ({fmtLp(l.offer.sellVolume)})</span>
                      )}
                    </td>
                    <td className={styles.tdNum}>{l.redemptions.toLocaleString()}×</td>
                    <td className={styles.tdNum}>{fmtLp(l.lp)}</td>
                    <td className={styles.tdNum}>{fmt(l.iskIn)}</td>
                    <td className={`${styles.tdNum} ${styles.sell}`}>{fmt(l.iskOut)}</td>
                    <td className={`${styles.tdNum} ${styles.sell}`}>{fmtLp(l.offer.iskPerLpGross)}</td>
                    <td className={styles.tdNum}>{Math.max(1, Math.ceil(l.days))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {plan.lines.some((l) => l.offer.inputs?.length) && (
            <button type="button" className={styles.toggleBtn} onClick={copyAll}>
              COPY ALL INPUTS (MULTIBUY)
            </button>
          )}
        </>
      )}
    </section>
  );
}
