import React from "react";
import styles from "./RingGauge.module.css";
import { ringDash } from "./chartGeom.js";

// A donut/ring gauge: a background track ring + a `fraction`-filled arc, with a
// value in the middle and a label below. `color`/`track` accept any CSS color
// (pass `var(--sell)` etc.). Used for the Overview's ISK-efficiency and
// solo/gang gauges. Decorative — the value + label carry the meaning, so the
// SVG is aria-hidden.
// `onClick` makes the whole tile a button (the Overview's Solo gauge opens the
// Feed filtered to solo kills, matching the clickable ship-class rows). Without
// one it stays a plain div — a button that does nothing is worse than no button.
//
// `marker` (0..1) draws a tick across the ring at that fraction — the reference
// a reading is judged against (the 50% break-even on ISK efficiency). Without
// one, 37% and 63% are the same shape drawn to different lengths.
export default function RingGauge({ fraction, value, label, sub, color, track = "var(--bg-input)", size = 104, stroke = 10, onClick, actionLabel, marker, markerLabel }) {
  const r = (size - stroke) / 2;
  const c = size / 2;
  const hasMarker = Number.isFinite(marker);
  const ma = hasMarker ? marker * 2 * Math.PI - Math.PI / 2 : 0;
  const mx = (rad) => c + Math.cos(ma) * rad;
  const my = (rad) => c + Math.sin(ma) * rad;
  const { dash } = ringDash(fraction, r);
  const Tag = onClick ? "button" : "div";
  const extra = onClick
    ? { type: "button", onClick, className: `${styles.gauge} ${styles.clickable}`, title: actionLabel }
    : { className: styles.gauge };
  return (
    <Tag {...extra}>
      <div className={styles.ringWrap}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
          <circle cx={c} cy={c} r={r} fill="none" stroke={track} strokeWidth={stroke} />
          <circle
            cx={c}
            cy={c}
            r={r}
            fill="none"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={dash}
            transform={`rotate(-90 ${c} ${c})`}
          />
          {hasMarker && (
            <line
              className={styles.marker}
              x1={mx(r - stroke / 2 - 3)} y1={my(r - stroke / 2 - 3)}
              x2={mx(r + stroke / 2 + 1)} y2={my(r + stroke / 2 + 1)}
            >
              {markerLabel && <title>{markerLabel}</title>}
            </line>
          )}
        </svg>
        <span className={styles.value}>{value}</span>
      </div>
      <span className={styles.label}>{label}</span>
      {sub && <span className={styles.sub}>{sub}</span>}
    </Tag>
  );
}
