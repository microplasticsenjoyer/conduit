import React, { useRef, useState, useLayoutEffect, useMemo } from "react";
import styles from "./NetWorthChart.module.css";
import { projectSeries, pointsAttr, tickIndices } from "./activityChart.js";
import { chartDomain, networthDelta } from "./industryLogic.js";
import { fmtIsk } from "../lib/format.js";

// Net worth over time.
//
// DELIBERATELY NOT IncomeCharts' CumulativeBalanceLine. That one is
// zero-centred because an income series legitimately crosses zero; a net-worth
// series is always-positive and usually clustered, so anchoring at zero spends
// most of the canvas below the data and draws a 10% move as a flat line.
//
// The price of lifting the floor is that the chart HAS TO SAY SO, which is what
// `zeroBased` and the caption below are for — an axis silently starting at
// 900 B makes a 2% wobble look like a collapse.
//
// Gaps are carried forward server-side (see characters/networth.js), never
// zero-filled: a day a poll failed is not a day the member was broke. A carried
// point is drawn hollow so "no new reading" and "unchanged" do not read alike.

const H = 130;
const PAD = 10;

export default function NetWorthChart({ series }) {
  const plotRef = useRef(null);
  const [w, setW] = useState(600);
  const [hover, setHover] = useState(null);

  useLayoutEffect(() => {
    const el = plotRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const cw = entries[0]?.contentRect?.width;
      if (cw) setW(Math.max(120, Math.round(cw)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const totals = useMemo(() => (series ?? []).map((p) => Number(p.total) || 0), [series]);
  const domain = useMemo(() => chartDomain(totals), [totals]);
  const delta = useMemo(() => networthDelta(series), [series]);
  const points = useMemo(
    () => projectSeries(totals, { width: w, height: H, min: domain.min, max: domain.max, pad: PAD }),
    [totals, w, domain]
  );

  if (!Array.isArray(series) || series.length < 2) {
    return (
      <div className={styles.empty}>
        Two days of readings are needed before a trend means anything.
      </div>
    );
  }

  const ticks = tickIndices(series.length, 6);
  const hovered = hover != null ? series[hover] : null;

  return (
    <div className={styles.wrap}>
      <div className={styles.head}>
        <div>
          <div className={styles.total}>{fmtIsk(delta.to)} ISK</div>
          <div className={styles.deltaRow}>
            <span className={delta.abs >= 0 ? styles.up : styles.down}>
              {delta.abs >= 0 ? "▲" : "▼"} {fmtIsk(Math.abs(delta.abs))}
            </span>
            {/* null when the series starts at zero — a percentage change from
                nothing is undefined, not infinite, and "+∞%" on someone's first
                week makes the whole page look unserious. */}
            {delta.pct !== null && (
              <span className={styles.pct}>
                {delta.abs >= 0 ? "+" : ""}{(delta.pct * 100).toFixed(1)}%
              </span>
            )}
            <span className={styles.range}>over {series.length} days</span>
          </div>
        </div>
      </div>

      <div className={styles.plot} ref={plotRef}>
        <svg width="100%" height={H} viewBox={`0 0 ${w} ${H}`} preserveAspectRatio="none" role="img"
             aria-label={`Net worth over ${series.length} days`}>
          <polyline className={styles.line} points={pointsAttr(points)} />
          {points.map((p, i) => (
            <circle
              key={i} cx={p.x} cy={p.y} r={hover === i ? 4 : 2.5}
              className={series[i].carried ? styles.dotCarried : styles.dot}
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
            />
          ))}
        </svg>
      </div>

      <div className={styles.axis}>
        {ticks.map((i) => (
          <span key={i} className={styles.tick} style={{ left: `${(i / (series.length - 1)) * 100}%` }}>
            {series[i]?.date?.slice(5)}
          </span>
        ))}
      </div>

      {hovered && (
        <div className={styles.tip}>
          <strong>{hovered.date}</strong> · {fmtIsk(hovered.total)} ISK
          {hovered.carried && <em className={styles.carriedNote}> · carried forward, no new reading</em>}
        </div>
      )}

      {/* Load-bearing, not a footnote. See the header. */}
      {!domain.zeroBased && (
        <p className={styles.caption}>
          The vertical axis does not start at zero — it is scaled to the range shown,
          so small changes look larger than they are.
        </p>
      )}
    </div>
  );
}
