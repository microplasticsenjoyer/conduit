import React from "react";
import styles from "./FundTiles.module.css";
import StatTile from "./StatTile.jsx";
import { fmtIsk } from "../lib/format.js";
import { monthLabel, monthlyInterestPaid } from "./fundLogic.js";

// The three interest tiles under the headline, each in its own color — this
// month orange, next month's estimate blue, paid this year green — the same
// colors the investors table's columns wear. Each carries a small graphic:
// how much of this month is paid, how next month compares, and what each
// month of the year paid.

export default function FundTiles({ currentMonth, followingMonth, year, totals, thisMonth, currentLabel, nextLabel, growth }) {
  const owed = thisMonth?.expected ?? totals.monthlyObligation;
  const paidNow = thisMonth?.paid ?? 0;
  const paidPct = owed > 0 ? Math.min(100, (paidNow / owed) * 100) : null;
  const change = followingMonth ? totals.nextMonthObligation - totals.monthlyObligation : null;
  const bars = monthlyInterestPaid(growth, year);
  const barMax = Math.max(0, ...bars.map((b) => b.amount));

  return (
    <div className={styles.grid}>
      <div className={styles.tile} data-family="now">
        <StatTile label={`Interest for ${monthLabel(currentMonth)}`} value={`${fmtIsk(totals.monthlyObligation)} ISK`} sub={currentLabel}>
          {paidPct != null && (
            <div className={styles.meterWrap}>
              <span className={styles.meter} role="img" aria-label={`${paidPct.toFixed(0)}% of this month's interest paid`}>
                <span style={{ width: `${paidPct}%` }} />
              </span>
              <span className={styles.meterLabel}>
                {paidNow > 0 ? `${fmtIsk(paidNow)} of ${fmtIsk(owed)} paid` : "not paid yet"}
              </span>
            </div>
          )}
        </StatTile>
      </div>
      {followingMonth && (
        <div className={styles.tile} data-family="next">
          <StatTile label={`${monthLabel(followingMonth)} (estimate)`} value={`${fmtIsk(totals.nextMonthObligation)} ISK`} sub={nextLabel}>
            {change != null && change !== 0 && (
              <span className={styles.change}>
                {change > 0 ? "▲" : "▼"} {change > 0 ? "+" : "−"}{fmtIsk(Math.abs(change))} vs {monthLabel(currentMonth)}
              </span>
            )}
          </StatTile>
        </div>
      )}
      <div className={styles.tile} data-family="paid">
        <StatTile label={`Interest paid in ${year}`} value={`${fmtIsk(totals.interestPaidYtd)} ISK`}>
          {barMax > 0 && (
            <span className={styles.bars} role="img" aria-label={bars.map((b) => `${monthLabel(b.month)} ${fmtIsk(b.amount)}`).join(", ")}>
              {bars.map((b) => (
                <span key={b.month} title={`${monthLabel(b.month)} — ${fmtIsk(b.amount)} ISK`}>
                  <span style={{ height: `${b.amount > 0 ? Math.max(8, (b.amount / barMax) * 100) : 0}%` }} />
                </span>
              ))}
            </span>
          )}
        </StatTile>
      </div>
    </div>
  );
}
