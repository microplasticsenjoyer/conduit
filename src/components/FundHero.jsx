import React, { useState, useId } from "react";
import styles from "./FundHero.module.css";
import { fmtIsk } from "../lib/format.js";
import {
  growthChart, nearestPoint, growthDelta, topRatePct, monthsRunning, monthLabel, shortIsk,
} from "./fundLogic.js";

// The top of the Trust Fund tab: the fund's size as the headline, how it has
// grown, the best rate it pays and what it has paid out, over an area chart of
// the fund's size month by month. Everything comes from `summary` — nothing
// here is a client-side copy of a rule.

const CHART = { width: 640, height: 170, padX: 10, padTop: 18, padBottom: 2 };

// `schedule` is the tiered schedule in force; `upcomingSchedule` one that
// starts later. A schedule that hasn't started is labelled with its start
// month, so the chip never reads as this month's rate.
export default function FundHero({ principal, investorCount, growth, firstActivityMonth, currentMonth, schedule, upcomingSchedule }) {
  const chart = growthChart(growth, CHART);
  const delta = growthDelta(growth, 3);
  const rates = schedule ?? upcomingSchedule ?? null;
  const startsLater = !schedule && upcomingSchedule ? upcomingSchedule.since : null;
  const top = topRatePct(rates);
  // A fund with nothing in it and nothing paid hasn't started running.
  const started = (growth ?? []).some((g) => Number(g.principal) > 0 || Number(g.interestPaid) > 0);
  const running = started ? monthsRunning(firstActivityMonth, currentMonth) : null;
  const paidOut = growth?.length ? growth[growth.length - 1].interestPaid : null;

  return (
    <section className={styles.hero} aria-label="Trust fund at a glance">
      <div className={styles.glow} aria-hidden="true" />
      <div className={styles.copy}>
        <span className={styles.eyebrow}>
          <span className={styles.liveDot} aria-hidden="true" />
          {running ? `Paying interest for ${running} month${running === 1 ? "" : "s"}` : "Pooled investment fund"}
        </span>
        <span className={styles.heroLabel}>In the fund</span>
        <span className={styles.heroValue}>
          {fmtIsk(principal)}<span className={styles.heroUnit}> ISK</span>
        </span>
        {delta && delta.change !== 0 && (
          <span className={delta.change > 0 ? styles.deltaUp : styles.deltaDown}>
            {delta.change > 0 ? "▲" : "▼"} {delta.change > 0 ? "+" : "−"}{fmtIsk(Math.abs(delta.change))} ISK
            {delta.pct != null && ` (${delta.change > 0 ? "+" : "−"}${Math.abs(delta.pct).toFixed(1)}%)`}
            <span className={styles.deltaSince}> since {monthLabel(delta.fromMonth)}</span>
          </span>
        )}
        <div className={styles.chips}>
          {top != null && (
            <span className={styles.chip}>
              <span className={styles.chipValue}>Up to {top}%</span>
              <span className={styles.chipLabel}>
                a month{rates?.brackets?.[0] ? ` on the first ${shortIsk(rates.brackets[0].upTo)}` : ""}
                {startsLater ? `, from ${monthLabel(startsLater)}` : ""}
              </span>
            </span>
          )}
          {paidOut != null && (
            <span className={styles.chip}>
              <span className={styles.chipValue}>{fmtIsk(paidOut)} ISK</span>
              <span className={styles.chipLabel}>interest paid out</span>
            </span>
          )}
          <span className={styles.chip}>
            <span className={styles.chipValue}>{investorCount}</span>
            <span className={styles.chipLabel}>investor{investorCount === 1 ? "" : "s"}</span>
          </span>
        </div>
      </div>
      {chart && <GrowthChart chart={chart} />}
    </section>
  );
}

export function GrowthChart({ chart }) {
  // The hovered month's index, not its point object: the points are rebuilt
  // on every render, so a stored object would go stale after a reload.
  const [hoverIdx, setHoverIdx] = useState(null);
  const gradId = useId().replace(/:/g, "");
  const first = chart.points[0];
  const last = chart.points[chart.points.length - 1];
  const idx = hoverIdx != null && hoverIdx < chart.points.length ? hoverIdx : chart.points.length - 1;
  const shown = chart.points[idx];

  function onMove(e) {
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width) return;
    const x = ((e.clientX - rect.left) / rect.width) * chart.width;
    const p = nearestPoint(chart.points, x);
    setHoverIdx(p ? chart.points.indexOf(p) : null);
  }
  function onKey(e) {
    if (e.key === "ArrowLeft" && idx > 0) { setHoverIdx(idx - 1); e.preventDefault(); }
    if (e.key === "ArrowRight" && idx < chart.points.length - 1) { setHoverIdx(idx + 1); e.preventDefault(); }
  }

  return (
    <div className={styles.chartBox}>
      <div className={styles.chartHead}>
        <span className={styles.chartTitle}>Fund size</span>
        <span className={styles.readout} aria-live="polite">
          <strong>{monthLabel(shown.month)}</strong> · {fmtIsk(shown.principal)} ISK
          <span className={styles.readoutDim}> · {fmtIsk(shown.interestPaid)} paid out to date</span>
        </span>
      </div>
      <div className={styles.plotRow}>
      {/* The scale sits in its own gutter, left of the plot, so a label never
          lands on the line or the shaded area. */}
      <div className={styles.scale} aria-hidden="true">
        {chart.gridlines.map((g) => (
          <span key={g.y} className={styles.scaleLabel} style={{ top: `${(g.y / chart.height) * 100}%` }}>
            {shortIsk(g.value)}
          </span>
        ))}
        {chart.gridlines.length > 0 && (
          <span className={styles.scaleLabel} style={{ top: `${(chart.base / chart.height) * 100}%` }}>0</span>
        )}
      </div>
      <div className={styles.plot}>
        <svg
          className={styles.svg}
          viewBox={`0 0 ${chart.width} ${chart.height}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={`Fund size from ${monthLabel(first.month)} (${fmtIsk(first.principal)} ISK) to ${monthLabel(last.month)} (${fmtIsk(last.principal)} ISK). Arrow keys step through months.`}
          tabIndex={0}
          onPointerMove={onMove}
          onPointerLeave={() => setHoverIdx(null)}
          onKeyDown={onKey}
          onBlur={() => setHoverIdx(null)}
        >
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" className={styles.gradTop} />
              <stop offset="100%" className={styles.gradBottom} />
            </linearGradient>
          </defs>
          {chart.gridlines.map((g) => (
            <line key={g.y} x1="0" x2={chart.width} y1={g.y} y2={g.y} className={styles.grid} />
          ))}
          <line x1="0" x2={chart.width} y1={chart.base} y2={chart.base} className={styles.baseline} />
          <path d={chart.area} fill={`url(#${gradId})`} className={styles.area} />
          <path d={chart.line} className={styles.line} vectorEffect="non-scaling-stroke" />
          <line x1={shown.x} x2={shown.x} y1={chart.base} y2={shown.y} className={styles.crosshair} vectorEffect="non-scaling-stroke" />
        </svg>
        {/* The dot is HTML so it stays round when the SVG stretches. */}
        <span
          className={styles.dot}
          style={{ left: `${(shown.x / chart.width) * 100}%`, top: `${(shown.y / chart.height) * 100}%` }}
          aria-hidden="true"
        />
      </div>
      </div>
      <div className={styles.axis}>
        <span>{monthLabel(first.month)}</span>
        <span>{monthLabel(last.month)}</span>
      </div>
    </div>
  );
}
