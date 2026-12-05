import React, { useId, useState } from "react";
import styles from "./IncomeCharts.module.css";
import { fmtIsk } from "../lib/format.js";
import { shortIsk, monthLabel } from "./fundLogic.js";
import { barsChart, barIndexAt, balanceChart, tsMonthLabel, barMonthShort } from "./incomeChartLogic.js";

// Stacked inflow/outflow bars per month. data = [{ month, inflow, outflow, net }]
// oldest → newest, left → right. Since 0.145.0 the bars fill the panel's width
// (they used to sit at a fixed 32px in the middle of it), the scale is labeled,
// and pointing at a month — or arrowing through them — puts its figures in the
// readout above, the Trust Fund chart's pattern.
const fmtSigned = (v) => `${v >= 0 ? "+" : "−"}${fmtIsk(Math.abs(v))}`;

export function MonthlyStackedBars({ data }) {
  const [hoverIdx, setHoverIdx] = useState(null);
  const chart = barsChart(data);
  if (!chart) return <div className={styles.empty}>No data</div>;
  const idx = hoverIdx != null && hoverIdx < chart.bars.length ? hoverIdx : chart.bars.length - 1;
  const shown = chart.bars[idx];

  function onMove(e) {
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width) return;
    setHoverIdx(barIndexAt(chart, ((e.clientX - rect.left) / rect.width) * chart.width));
  }
  function onKey(e) {
    if (e.key === "ArrowLeft" && idx > 0) { setHoverIdx(idx - 1); e.preventDefault(); }
    if (e.key === "ArrowRight" && idx < chart.bars.length - 1) { setHoverIdx(idx + 1); e.preventDefault(); }
  }

  return (
    <div className={styles.chartBox}>
      <div className={styles.readout} aria-live="polite">
        <strong>{monthLabel(shown.month)}</strong>
        <span className={styles.inflowText}> +{fmtIsk(shown.inflow)}</span>
        <span className={styles.readoutDim}> in · </span>
        <span className={styles.outflowText}>−{fmtIsk(shown.outflow)}</span>
        <span className={styles.readoutDim}> out · net </span>
        <span className={shown.net >= 0 ? styles.inflowText : styles.outflowText}>{fmtSigned(shown.net)}</span>
      </div>
      <div className={styles.plot}>
        <svg
          className={styles.svg}
          viewBox={`0 0 ${chart.width} ${chart.height}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={`Monthly inflow and outflow, ${monthLabel(chart.bars[0].month)} to ${monthLabel(chart.bars[chart.bars.length - 1].month)}. Arrow keys step through months.`}
          tabIndex={0}
          onPointerMove={onMove}
          onPointerLeave={() => setHoverIdx(null)}
          onKeyDown={onKey}
          onBlur={() => setHoverIdx(null)}
        >
          {chart.gridlines.map((g) => (
            <line key={g.value} x1="0" x2={chart.width} y1={g.y} y2={g.y} className={styles.grid} vectorEffect="non-scaling-stroke" />
          ))}
          <rect x={idx * chart.band} y="0" width={chart.band} height={chart.height} className={styles.bandHi} />
          {chart.bars.map((b, i) => (
            <g key={b.month} className={i === idx ? styles.barOn : undefined}>
              {b.inH > 0 && <rect x={b.x} y={b.inY} width={b.w} height={b.inH} className={styles.barInflow} />}
              {b.outH > 0 && <rect x={b.x} y={b.outY} width={b.w} height={b.outH} className={styles.barOutflow} />}
            </g>
          ))}
          <line x1="0" x2={chart.width} y1={chart.zeroY} y2={chart.zeroY} className={styles.baseline} vectorEffect="non-scaling-stroke" />
        </svg>
        {/* Net markers are HTML so they stay round when the SVG stretches. */}
        {chart.bars.map((b) => (
          <span
            key={b.month}
            className={b.net >= 0 ? styles.netDotPos : styles.netDotNeg}
            style={{ left: `${(b.cx / chart.width) * 100}%`, top: `${(b.netY / chart.height) * 100}%` }}
            aria-hidden="true"
          />
        ))}
        {chart.gridlines.map((g) => (
          <span key={g.value} className={g.value > 0 ? styles.gridLabel : styles.gridLabelBelow} style={{ top: `${(g.y / chart.height) * 100}%` }}>
            {g.value > 0 ? "+" : "−"}{shortIsk(Math.abs(g.value))}
          </span>
        ))}
      </div>
      <div className={styles.monthAxis} aria-hidden="true">
        {chart.bars.map((b, i) => (
          <span key={b.month} className={i === idx ? styles.monthOn : undefined}>{barMonthShort(b.month)}</span>
        ))}
      </div>
    </div>
  );
}

// Cumulative balance as an area chart. data = [{ ts, balance }] sorted
// ascending. The scale reaches below zero when the balance ever did.
export function CumulativeBalanceLine({ data }) {
  const [hoverIdx, setHoverIdx] = useState(null);
  const gradId = useId().replace(/:/g, "");
  const chart = balanceChart(data);
  if (!chart) return <div className={styles.empty}>Need at least two entries</div>;
  const pts = chart.points;
  const idx = hoverIdx != null && hoverIdx < pts.length ? hoverIdx : pts.length - 1;
  const shown = pts[idx];
  const last = pts[pts.length - 1];
  const up = last.balance >= 0;

  function onMove(e) {
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width) return;
    const x = ((e.clientX - rect.left) / rect.width) * chart.width;
    let best = 0;
    for (let i = 1; i < pts.length; i++) if (Math.abs(pts[i].x - x) < Math.abs(pts[best].x - x)) best = i;
    setHoverIdx(best);
  }
  function onKey(e) {
    if (e.key === "ArrowLeft" && idx > 0) { setHoverIdx(idx - 1); e.preventDefault(); }
    if (e.key === "ArrowRight" && idx < pts.length - 1) { setHoverIdx(idx + 1); e.preventDefault(); }
  }

  return (
    <div className={`${styles.chartBox} ${up ? styles.trendUp : styles.trendDown}`}>
      <div className={styles.readout} aria-live="polite">
        <strong>{tsMonthLabel(shown.ts)}</strong>
        <span className={styles.readoutDim}> · balance </span>
        <span className={shown.balance >= 0 ? styles.inflowText : styles.outflowText}>{fmtSigned(shown.balance)}</span>
      </div>
      <div className={styles.plot}>
        <svg
          className={styles.svg}
          viewBox={`0 0 ${chart.width} ${chart.height}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={`Cumulative balance from ${tsMonthLabel(pts[0].ts)} to ${tsMonthLabel(last.ts)}, now ${fmtSigned(last.balance)}. Arrow keys step through months.`}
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
            <line key={g.value} x1="0" x2={chart.width} y1={g.y} y2={g.y} className={styles.grid} vectorEffect="non-scaling-stroke" />
          ))}
          <line x1="0" x2={chart.width} y1={chart.zeroY} y2={chart.zeroY} className={styles.baseline} vectorEffect="non-scaling-stroke" />
          <path d={chart.area} fill={`url(#${gradId})`} />
          <path d={chart.line} className={styles.trendLine} vectorEffect="non-scaling-stroke" />
          <line x1={shown.x} x2={shown.x} y1={chart.zeroY} y2={shown.y} className={styles.crosshair} vectorEffect="non-scaling-stroke" />
        </svg>
        <span
          className={styles.dot}
          style={{ left: `${(shown.x / chart.width) * 100}%`, top: `${(shown.y / chart.height) * 100}%` }}
          aria-hidden="true"
        />
        {chart.gridlines.map((g) => (
          <span key={g.value} className={g.value > 0 ? styles.gridLabel : styles.gridLabelBelow} style={{ top: `${(g.y / chart.height) * 100}%` }}>
            {g.value > 0 ? "+" : "−"}{shortIsk(Math.abs(g.value))}
          </span>
        ))}
      </div>
      <div className={styles.endAxis} aria-hidden="true">
        <span>{tsMonthLabel(pts[0].ts)}</span>
        <span>{tsMonthLabel(last.ts)}</span>
      </div>
    </div>
  );
}


// Two donuts side-by-side: inflows by category and outflows by category.
// slices = { inflow: [{category, amount}], outflow: [{category, amount}] }
export function CategoryDonut({ slices, size = 160 }) {
  if (!slices || (slices.inflow.length === 0 && slices.outflow.length === 0)) {
    return <div className={styles.empty}>No data for this month</div>;
  }

  return (
    <div className={styles.donutRow}>
      <DonutSingle
        title="Inflow"
        items={slices.inflow}
        palette={INFLOW_PALETTE}
        size={size}
        sign="+"
      />
      <DonutSingle
        title="Outflow"
        items={slices.outflow}
        palette={OUTFLOW_PALETTE}
        size={size}
        sign="−"
      />
    </div>
  );
}

// Lightness ramps around the theme's --sell / --danger values, so the donuts
// speak the same green/red as every other inflow/outflow cue in the app.
const INFLOW_PALETTE  = ["#5fd38a", "#3a9c63", "#8ce4ae", "#2d7a4e", "#b1f0ca", "#4fb877"];
const OUTFLOW_PALETTE = ["#f2776b", "#c4544a", "#f8a49b", "#93382f", "#fcd0cb", "#e0625a"];

function DonutSingle({ title, items, palette, size, sign }) {
  if (items.length === 0) {
    return (
      <div className={styles.donutWrap}>
        <div className={styles.donutTitle}>{title}</div>
        <div className={styles.empty} style={{ width: size, height: size }}>—</div>
      </div>
    );
  }
  const total = items.reduce((a, b) => a + b.amount, 0);
  const cx = size / 2;
  const cy = size / 2;
  const r = size / 2 - 4;
  const innerR = r * 0.6;

  let acc = 0;
  const slices = items.map((it, i) => {
    const startA = (acc / total) * Math.PI * 2 - Math.PI / 2;
    acc += it.amount;
    const endA = (acc / total) * Math.PI * 2 - Math.PI / 2;
    const path = donutSlicePath(cx, cy, r, innerR, startA, endA);
    return { path, color: palette[i % palette.length], item: it };
  });

  return (
    <div className={styles.donutWrap}>
      <div className={styles.donutTitle}>{title}</div>
      <div className={styles.donutBody}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
          {slices.map((s, i) => (
            <path key={i} d={s.path} fill={s.color}>
              <title>{`${s.item.category}: ${sign}${fmtIsk(s.item.amount)} (${((s.item.amount/total)*100).toFixed(1)}%)`}</title>
            </path>
          ))}
          <text x={cx} y={cy - 4} className={styles.donutCenter} textAnchor="middle">
            {sign}{fmtIsk(total)}
          </text>
          <text x={cx} y={cy + 12} className={styles.donutCenterSub} textAnchor="middle">
            {items.length} {items.length === 1 ? "category" : "categories"}
          </text>
        </svg>
        <ul className={styles.legend}>
          {slices.map((s, i) => (
            <li key={i}>
              <span className={styles.swatch} style={{ background: s.color }} />
              <span className={styles.legendCat}>{s.item.category}</span>
              <span className={styles.legendAmt}>{sign}{fmtIsk(s.item.amount)}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function donutSlicePath(cx, cy, rOut, rIn, startA, endA) {
  const x1 = cx + rOut * Math.cos(startA);
  const y1 = cy + rOut * Math.sin(startA);
  const x2 = cx + rOut * Math.cos(endA);
  const y2 = cy + rOut * Math.sin(endA);
  const x3 = cx + rIn * Math.cos(endA);
  const y3 = cy + rIn * Math.sin(endA);
  const x4 = cx + rIn * Math.cos(startA);
  const y4 = cy + rIn * Math.sin(startA);
  const largeArc = endA - startA > Math.PI ? 1 : 0;
  // Handle full-circle (single slice covers 100%): split into two halves.
  if (Math.abs(endA - startA - Math.PI * 2) < 1e-6) {
    const midA = startA + Math.PI;
    return [
      donutSlicePath(cx, cy, rOut, rIn, startA, midA),
      donutSlicePath(cx, cy, rOut, rIn, midA, endA),
    ].join(" ");
  }
  return [
    `M ${x1.toFixed(2)} ${y1.toFixed(2)}`,
    `A ${rOut} ${rOut} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`,
    `L ${x3.toFixed(2)} ${y3.toFixed(2)}`,
    `A ${rIn} ${rIn} 0 ${largeArc} 0 ${x4.toFixed(2)} ${y4.toFixed(2)}`,
    "Z",
  ].join(" ");
}
