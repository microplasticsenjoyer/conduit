import React, { useState, useEffect, useCallback, useRef, useMemo } from "react";
import styles from "./SrpTab.module.css";
import { fmtIsk as fmt } from "../lib/format.js";
import SkeletonRows from "./SkeletonRows.jsx";
import { StatCard } from "./srpUi.jsx";
import { fmtMonth, fmtMonthShort } from "./srpFormat.js";
import { roundupSeries, niceMax } from "./srpStatus.js";

const PILOT_PREVIEW_COUNT = 10;
const CHART_MONTHS = 12;

// Chart geometry (SVG user units; the SVG scales to its container's width).
const CW = 720;
const CH = 210;
const PAD = { top: 12, right: 8, bottom: 26, left: 52 };
const BAR_GAP = 2; // surface gap between a month's two bars

// Rect with only its top corners rounded — the data end. The baseline end
// stays square so bars sit on the axis.
function barPath(x, y, w, h, r = 4) {
  if (h <= 0 || w <= 0) return "";
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

// Ship value lost vs ISK paid back, per month, for the last year. Two series,
// colors validated with the dataviz skill's validate_palette.js against the
// panel surface (#1b1510): --srp-chart-requested / --srp-chart-paid in the
// module CSS. Legend + per-month hover/focus tooltip; the month table below
// is the table view.
function RoundupChart({ months, currentMonth }) {
  const series = useMemo(() => roundupSeries(months, currentMonth, CHART_MONTHS), [months, currentMonth]);
  const [hover, setHover] = useState(null);
  if (series.length === 0) return null;
  const max = niceMax(Math.max(...series.map((s) => Math.max(s.requested, s.paid))));
  const plotW = CW - PAD.left - PAD.right;
  const plotH = CH - PAD.top - PAD.bottom;
  const slot = plotW / series.length;
  const barW = Math.max(2, Math.min(18, (slot * 0.62 - BAR_GAP) / 2));
  const y = (v) => PAD.top + plotH - (v / max) * plotH;
  const ticks = [0, max / 2, max];
  const latest = series[series.length - 1];
  const hovered = hover != null ? series[hover] : null;

  return (
    <figure className={styles.chart}>
      <figcaption className={styles.chartHead}>
        <span className={styles.chartTitle}>Last 12 months</span>
        <span className={styles.chartLegend}>
          <span className={styles.legendItem}>
            <span className={`${styles.legendSwatch} ${styles.swatchRequested}`} aria-hidden="true" />
            Ship value lost
          </span>
          <span className={styles.legendItem}>
            <span className={`${styles.legendSwatch} ${styles.swatchPaid}`} aria-hidden="true" />
            ISK paid back
          </span>
        </span>
      </figcaption>
      <div className={styles.chartBody}>
        <svg
          viewBox={`0 0 ${CW} ${CH}`}
          className={styles.chartSvg}
          role="img"
          aria-label={`SRP by month: ship value lost and ISK paid back. ${fmtMonth(latest.month)}: ${fmt(latest.requested)} ISK lost, ${fmt(latest.paid)} ISK paid.`}
          onMouseLeave={() => setHover(null)}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={CW - PAD.right} y1={y(t)} y2={y(t)} className={t === 0 ? styles.chartBaseline : styles.chartGrid} />
              <text x={PAD.left - 8} y={y(t)} className={styles.chartAxisText} textAnchor="end" dominantBaseline="middle">
                {fmt(t)}
              </text>
            </g>
          ))}
          {series.map((s, i) => {
            const cx = PAD.left + slot * i + slot / 2;
            const x1 = cx - barW - BAR_GAP / 2;
            const x2 = cx + BAR_GAP / 2;
            const isCurrent = s.month === currentMonth;
            return (
              <g
                key={s.month}
                className={`${styles.chartSlot} ${hover === i ? styles.chartSlotOn : ""}`}
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
                tabIndex={0}
                aria-label={`${fmtMonth(s.month)}: ${fmt(s.requested)} ISK lost, ${fmt(s.paid)} ISK paid`}
              >
                {/* Hit target: the whole slot, far bigger than the bars. */}
                <rect x={PAD.left + slot * i} y={PAD.top} width={slot} height={plotH} className={styles.chartHit} />
                <path d={barPath(x1, y(s.requested), barW, plotH + PAD.top - y(s.requested))} className={styles.barRequested} />
                <path d={barPath(x2, y(s.paid), barW, plotH + PAD.top - y(s.paid))} className={styles.barPaid} />
                <text
                  x={cx}
                  y={CH - 8}
                  textAnchor="middle"
                  className={`${styles.chartAxisText} ${isCurrent ? styles.chartAxisCurrent : ""}`}
                >
                  {fmtMonthShort(s.month)}
                </text>
              </g>
            );
          })}
        </svg>
        {hovered && (
          <div
            className={styles.chartTip}
            style={{ left: `${((PAD.left + slot * hover + slot / 2) / CW) * 100}%` }}
            role="status"
          >
            <strong>{fmtMonth(hovered.month)}</strong>
            <span><span className={`${styles.legendSwatch} ${styles.swatchRequested}`} aria-hidden="true" />Lost {fmt(hovered.requested)} ISK</span>
            <span><span className={`${styles.legendSwatch} ${styles.swatchPaid}`} aria-hidden="true" />Paid {fmt(hovered.paid)} ISK</span>
            <span className={styles.dim}>
              {hovered.losses} {hovered.losses === 1 ? "loss" : "losses"}
              {hovered.requested > 0 ? ` · ${Math.round((hovered.paid / hovered.requested) * 100)}% paid back` : ""}
            </span>
          </div>
        )}
      </div>
    </figure>
  );
}

export default function MonthlyRoundup({ auth }) {
  const [data,  setData]  = useState(null);
  const [error, setError] = useState(null);
  const [showAllPilots, setShowAllPilots] = useState(false);
  const abortRef = useRef(null);

  const load = useCallback(async () => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setError(null);
    try {
      const token = await auth.getAccessToken();
      const res = await fetch("/api/srp/summary", {
        headers: { Authorization: `Bearer ${token}` },
        signal: ctrl.signal,
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Failed to load roundup");
      setData(body);
    } catch (err) {
      if (err.name !== "AbortError") setError(err.message);
    }
  }, [auth]);

  useEffect(() => { load(); return () => abortRef.current?.abort(); }, [load]);

  const months = data?.months ?? [];
  // The latest month that isn't in the future (the summary already drops an
  // empty future month; this keeps the headline honest if one has losses).
  const headline = months.find((m) => !data?.currentMonth || m.month <= data.currentMonth) ?? months[0] ?? null;
  const isCurrent = headline && headline.month === data?.currentMonth;
  // Unknown is null, never 0: a month with no approvals has no average payout.
  const avgPayout = headline?.approvedCount > 0
    ? `${fmt(headline.totalPaid / headline.approvedCount)} ISK` : "—";
  const decided = (headline?.approvedCount ?? 0) + (headline?.rejectedCount ?? 0);
  const approvalRate = decided > 0 ? `${Math.round((headline.approvedCount / decided) * 100)}% approved` : null;
  const pilots = data?.pilots ?? [];
  const shownPilots = showAllPilots ? pilots : pilots.slice(0, PILOT_PREVIEW_COUNT);
  const deciders = data?.deciders ?? [];

  return (
    <div className={styles.stack}>
      {error && <div className={styles.error}>⚠ {error}</div>}

      {!error && data === null && <SkeletonRows rows={6} label="Loading monthly roundup" />}

      {!error && data !== null && months.length === 0 && (
        <div className={styles.empty}>No SRP activity yet.</div>
      )}

      {headline && (
        <section className={styles.panel} aria-labelledby="srp-roundup-headline">
          <div className={styles.panelHead}>
            <h3 className={styles.panelTitle} id="srp-roundup-headline">{fmtMonth(headline.month)}</h3>
            {isCurrent && <span className={styles.panelSub}>so far this month</span>}
          </div>
          <div className={`${styles.statsRow} ${styles.statsRow5}`}>
            <StatCard
              label="Losses"
              value={headline.lossCount}
              sub={headline.pendingCount > 0 ? `${headline.pendingCount} pending` : `${headline.fleetCount} ${headline.fleetCount === 1 ? "fleet" : "fleets"}`}
            />
            <StatCard label="Approved" value={headline.approvedCount} sub={approvalRate} accent="success" />
            <StatCard label="Ship Value Lost" value={`${fmt(headline.totalRequested)} ISK`} />
            <StatCard label="ISK Paid Back" value={`${fmt(headline.totalPaid)} ISK`} accent="success" />
            <StatCard label="Avg Payout" value={avgPayout} sub={`${headline.pilotCount} ${headline.pilotCount === 1 ? "pilot" : "pilots"}`} />
          </div>
          <RoundupChart months={months} currentMonth={data.currentMonth} />
        </section>
      )}

      {months.length > 0 && (
        <section className={styles.panel} aria-labelledby="srp-roundup-months">
          <div className={styles.panelHead}>
            <h3 className={styles.panelTitle} id="srp-roundup-months">Month by month</h3>
          </div>
          <div className={styles.tableWrap}>
            <table className={`uiTable ${styles.table} ${styles.tableStatic}`}>
              <thead>
                <tr>
                  <th>Month</th>
                  <th className={styles.num}>Fleets</th>
                  <th className={styles.num}>Losses</th>
                  <th className={styles.num}>Approved</th>
                  <th className={styles.num}>Rejected</th>
                  <th className={styles.num}>Pending</th>
                  <th className={styles.num}>Ship Value</th>
                  <th className={styles.num}>ISK Paid</th>
                  <th className={styles.num}>Pilots</th>
                </tr>
              </thead>
              <tbody>
                {months.map((m) => (
                  <tr key={m.month} className={m.month === data.currentMonth ? styles.rowCurrentMonth : ""}>
                    <td className={styles.nowrap}>{fmtMonth(m.month)}</td>
                    <td className={`${styles.num} ${styles.dim}`}>{m.fleetCount}</td>
                    <td className={styles.num}>{m.lossCount}</td>
                    <td className={styles.num}>{m.approvedCount}</td>
                    <td className={`${styles.num} ${styles.dim}`}>{m.rejectedCount}</td>
                    <td className={`${styles.num} ${styles.dim}`}>{m.pendingCount}</td>
                    <td className={styles.num}>{fmt(m.totalRequested)} ISK</td>
                    <td className={styles.num}><span className={styles.paymentAmt}>{fmt(m.totalPaid)} ISK</span></td>
                    <td className={`${styles.num} ${styles.dim}`}>{m.pilotCount}</td>
                  </tr>
                ))}
                {data?.allTime && months.length > 1 && (
                  <tr className={`${styles.dim} ${styles.rowAllTime}`}>
                    <td>All time</td>
                    <td className={styles.num}>{data.allTime.fleetCount}</td>
                    <td className={styles.num}>{data.allTime.lossCount}</td>
                    <td className={styles.num}>{data.allTime.approvedCount}</td>
                    <td className={styles.num}>{data.allTime.rejectedCount}</td>
                    <td className={styles.num}>{data.allTime.pendingCount}</td>
                    <td className={styles.num}>{fmt(data.allTime.totalRequested)} ISK</td>
                    <td className={styles.num}>{fmt(data.allTime.totalPaid)} ISK</td>
                    <td className={styles.num}>{data.allTime.pilotCount}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {pilots.length > 0 && (
        <section className={styles.panel} aria-labelledby="srp-roundup-pilots">
          <div className={styles.panelHead}>
            <h3 className={styles.panelTitle} id="srp-roundup-pilots">
              {showAllPilots ? `All pilots · ${pilots.length}` : "Top pilots"}
            </h3>
            <span className={styles.panelSub}>all time, by ship value lost · alts folded into their main</span>
          </div>
          <div className={styles.tableWrap}>
            <table className={`${styles.table} ${styles.tableStatic} dataTable`}>
              <thead>
                <tr>
                  <th className={styles.num}>#</th>
                  <th>Pilot</th>
                  <th className={styles.num}>Losses</th>
                  <th className={styles.num}>Approved</th>
                  <th className={styles.num}>Rejected</th>
                  <th className={styles.num}>Approval</th>
                  <th className={styles.num}>Ship Value</th>
                  <th className={styles.num}>ISK Paid</th>
                </tr>
              </thead>
              <tbody>
                {shownPilots.map((p, i) => (
                  <tr key={p.name}>
                    <td className={`${styles.num} ${styles.dim}`}>{i + 1}</td>
                    <td className={styles.nowrap}>
                      {p.name}
                      {p.altCount > 0 && (
                        <span
                          className={styles.altCount}
                          title={p.altNames?.length ? `Includes alts: ${p.altNames.join(", ")}` : `Includes ${p.altCount} alt${p.altCount === 1 ? "" : "s"}`}
                        >
                          +{p.altCount}
                        </span>
                      )}
                    </td>
                    <td className={styles.num}>{p.losses}</td>
                    <td className={styles.num}>{p.approved}</td>
                    <td className={`${styles.num} ${styles.dim}`}>{p.rejected}</td>
                    <td className={`${styles.num} ${styles.dim}`}>{p.approvalRate != null ? `${Math.round(p.approvalRate * 100)}%` : "—"}</td>
                    <td className={styles.num}>{fmt(p.totalRequested)} ISK</td>
                    <td className={styles.num}><span className={styles.paymentAmt}>{fmt(p.totalPaid)} ISK</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pilots.length > PILOT_PREVIEW_COUNT && (
            <button
              type="button"
              className={`${styles.btnGhost} ${styles.showAllBtn}`}
              onClick={() => setShowAllPilots((v) => !v)}
            >
              {showAllPilots ? `Show top ${PILOT_PREVIEW_COUNT}` : `Show all ${pilots.length} pilots`}
            </button>
          )}
          {deciders.length > 0 && (
            <div className={styles.panelFoot}>
              Decisions by: {deciders.map((d) => `${d.name} (${d.decisions})`).join(" · ")}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
