import React from "react";
import styles from "./FundInvestors.module.css";
import { fmtIsk } from "../lib/format.js";
import InfoTip from "./InfoTip.jsx";
import { investorShares, donutArcs, monthLabel, pctLabel, shortIsk } from "./fundLogic.js";

// The investors section: the table on the left, each investor's share of the
// fund as a donut on the right (stacked on narrow screens). The table's money
// columns wear the same colors as the stat tiles above them: this month
// orange, next month blue, paid green. Each name carries its donut color.

const shortCap = (cap) => (cap ? shortIsk(cap) : "30B");

export default function FundInvestors({
  investors, principal, currentMonth, followingMonth, currentModel, nextModel,
  earningCap, isLeader, onEntry,
}) {
  const shares = investorShares(investors, principal);
  const colorOf = new Map(shares.filter((s) => s.characterId != null).map((s) => [s.characterId, s]));

  return (
    <div className={styles.layout}>
      <div className={styles.tableWrap}>
        <table className={`dataTable ${styles.table}`}>
          <thead>
            <tr>
              <th scope="col" className={styles.nameCol}>Investor</th>
              <th scope="col">Balance</th>
              <th scope="col" className={styles.thNow}>{monthLabel(currentMonth)}</th>
              {followingMonth && (
                <th scope="col" className={styles.thNext}>
                  {monthLabel(followingMonth)}{" "}
                  <InfoTip label="About the estimate" align="end">
                    What {monthLabel(followingMonth)} would pay if nothing changes. ISK deposited
                    this month starts earning next month; ISK withdrawn earns nothing
                    in the month it leaves. Only the first {shortCap(earningCap)} of a
                    balance earns interest.
                  </InfoTip>
                </th>
              )}
              <th scope="col" className={styles.thPaid}>Paid so far</th>
              {isLeader && <th scope="col"><span className={styles.srOnly}>Record</span></th>}
            </tr>
          </thead>
          <tbody>
            {investors.map((inv) => {
              const share = colorOf.get(inv.characterId);
              return (
                <tr key={inv.characterId} className={inv.dormant ? styles.rowDormant : undefined}>
                  <td className={styles.nameCol}>
                    <span
                      className={styles.swatch}
                      style={share ? { background: share.color } : undefined}
                      data-none={share ? undefined : "1"}
                      aria-hidden="true"
                    />
                    {inv.characterName}
                  </td>
                  <td className={styles.balance}>
                    <span>{fmtIsk(inv.balance)}</span>
                    {share && (
                      <span className={styles.shareBar} aria-label={`${share.pct.toFixed(1)}% of the fund`}>
                        <span style={{ width: `${Math.max(2, share.pct)}%`, background: share.color }} />
                      </span>
                    )}
                    {inv.aboveEarningCap && (
                      <span className={styles.capNote}>first {shortCap(earningCap)} earns</span>
                    )}
                  </td>
                  <ReturnCell tone="now" amount={inv.monthlyReturn} pct={inv.effectivePct} showPct={currentModel === "tiered"} />
                  {followingMonth && (
                    <ReturnCell tone="next" amount={inv.nextMonthReturn} pct={inv.nextEffectivePct} showPct={nextModel === "tiered"} />
                  )}
                  <td className={inv.interestPaid > 0 ? styles.paid : styles.dim}>
                    {inv.interestPaid > 0 ? fmtIsk(inv.interestPaid) : "—"}
                  </td>
                  {isLeader && (
                    <td className={styles.actions}>
                      <button type="button" className={styles.btnSm} onClick={() => onEntry(inv, "deposit")}>
                        Deposit
                      </button>
                      {!inv.dormant && (
                        <button type="button" className={styles.btnSm} onClick={() => onEntry(inv, "withdrawal")}>
                          Withdraw
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {shares.length > 0 && <ShareDonut shares={shares} principal={principal} />}
    </div>
  );
}

function ReturnCell({ amount, pct, showPct, tone }) {
  if (!(amount > 0)) return <td className={styles.dim}>—</td>;
  return (
    <td className={tone === "next" ? styles.next : styles.now}>
      {fmtIsk(amount)} ISK
      {showPct && pct != null && <span className={styles.pct}> {pctLabel(pct)}</span>}
    </td>
  );
}

// Who holds the fund. A donut for the part-to-whole at a glance, with a legend
// that names every slice and its share, so color is never the only key.
export function ShareDonut({ shares, principal }) {
  const SIZE = 168;
  const arcs = donutArcs(shares, { size: SIZE, thickness: 22 });
  return (
    <figure className={styles.donutCard}>
      <figcaption className={styles.donutTitle}>Share of the fund</figcaption>
      <div className={styles.donutBox}>
        <svg
          viewBox={`0 0 ${SIZE} ${SIZE}`}
          className={styles.donut}
          role="img"
          aria-label={shares.map((s) => `${s.characterName} ${s.pct.toFixed(1)}%`).join(", ")}
        >
          <circle cx={SIZE / 2} cy={SIZE / 2} r={SIZE / 2 - 11} className={styles.donutTrack} />
          {arcs.map((a) => (a.full ? (
            <circle key={a.characterId ?? "other"} cx={a.c} cy={a.c} r={a.r} fill="none" stroke={a.color} strokeWidth="22">
              <title>{`${a.characterName} — ${fmtIsk(a.balance)} ISK (${a.pct.toFixed(1)}%)`}</title>
            </circle>
          ) : (
            <path key={a.characterId ?? "other"} d={a.d} fill="none" stroke={a.color} strokeWidth="22" className={styles.arc}>
              <title>{`${a.characterName} — ${fmtIsk(a.balance)} ISK (${a.pct.toFixed(1)}%)`}</title>
            </path>
          )))}
        </svg>
        <div className={styles.donutCenter} aria-hidden="true">
          <span className={styles.donutValue}>{shortIsk(principal)}</span>
          <span className={styles.donutLabel}>ISK</span>
        </div>
      </div>
      <ul className={styles.legend}>
        {shares.map((s) => (
          <li key={s.characterId ?? "other"}>
            <span className={styles.swatch} style={{ background: s.color }} aria-hidden="true" />
            <span className={styles.legendName}>{s.characterName}</span>
            <span className={styles.legendPct}>{s.pct.toFixed(1)}%</span>
          </li>
        ))}
      </ul>
    </figure>
  );
}
