import React, { useRef, useState, useLayoutEffect, useMemo } from "react";
import styles from "./ActivityChart.module.css";
import { tickIndices, bucketLabel, inferBucketMs, bucketNoun, bandLayout, efficiencySeries, gapPath } from "./activityChart.js";
import { fmtIsk } from "../lib/format.js";

// Kills and losses over the window, one band per bucket: kills rise from the
// center line (green), losses hang below it (red), on one shared scale so the
// two are directly comparable. Fed a contiguous, zero-filled series
// ([{ t, kills, losses, iskDestroyed, iskLost }]) — the corp's from
// /api/pvp/corpstats, a pilot's from /api/killboard/pilot — so a band's
// x-position genuinely means time.
//
// Bars, not the two thin lines this used to be: the series is mostly zeros with
// the odd spike, and a line joins those into slopes that never happened and
// lets one color bury the other where they cross.
//
// Three views, one scale each (never two y-axes on one plot):
//   Count      — killmails per bucket
//   ISK        — ISK destroyed / lost per bucket
//   Efficiency — ISK efficiency per bucket as a line against the 50% mark,
//                with gaps where a bucket had no ISK either way

const H = 176;       // plot height (px)
const PAD = 12;      // vertical inset so bars + markers don't touch the frame
const MID_GAP = 1;   // half the surface gap between the kills and losses bars

const MODES = [
  { key: "count", label: "Count" },
  { key: "isk", label: "ISK" },
  { key: "eff", label: "Efficiency" },
];

export default function ActivityChart({ data, title = "Activity" }) {
  const plotRef = useRef(null);
  const [w, setW] = useState(600);
  const [mode, setMode] = useState("count");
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

  const bucketMs = useMemo(() => inferBucketMs(data), [data]);
  const eff = useMemo(() => efficiencySeries(data), [data]);

  if (!Array.isArray(data) || data.length < 2) return null;

  const n = data.length;
  const isIsk = mode === "isk";
  const isEff = mode === "eff";
  const up = data.map((a) => (isIsk ? a.iskDestroyed || 0 : a.kills || 0));
  const down = data.map((a) => (isIsk ? a.iskLost || 0 : a.losses || 0));
  const max = Math.max(1, ...up, ...down);
  const fmtV = (v) => (isIsk ? fmtIsk(v) : String(v));
  const noun = bucketNoun(bucketMs);

  const { step, bar, centers } = bandLayout(n, w);
  const mid = H / 2;
  const half = mid - PAD;
  const ticks = tickIndices(n, w < 360 ? 3 : 6);

  const totalKills = data.reduce((a, b) => a + (b.kills || 0), 0);
  const totalLosses = data.reduce((a, b) => a + (b.losses || 0), 0);
  const first = bucketLabel(data[0].t, bucketMs);
  const last = bucketLabel(data[n - 1].t, bucketMs);

  // Efficiency view: 0–100% on the full plot height.
  const effY = (v) => H - PAD - (v / 100) * (H - PAD * 2);
  const effPts = eff.map((v, i) => (v == null ? null : { x: centers[i], y: effY(v) }));

  const onMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width) return;
    const i = Math.floor(((e.clientX - rect.left) / rect.width) * n);
    setHover(Math.max(0, Math.min(n - 1, i)));
  };

  const h = hover != null ? data[hover] : null;
  const hEff = hover != null ? eff[hover] : null;

  return (
    <div className={styles.chart}>
      <div className={styles.header}>
        <span className={styles.label}>{title} <span className={styles.dim}>· per {noun}</span></span>
        <span className={styles.headRight}>
          <span className={styles.legend}>
            {isEff ? (
              <span className={styles.legItem}><span className={`${styles.swatch} ${styles.swEff}`} />ISK efficiency</span>
            ) : (
              <>
                <span className={styles.legItem}><span className={`${styles.swatch} ${styles.swKills}`} />{isIsk ? "destroyed" : "kills"}</span>
                <span className={styles.legItem}><span className={`${styles.swatch} ${styles.swLosses}`} />{isIsk ? "lost" : "losses"}</span>
              </>
            )}
          </span>
          <span className={styles.modes} role="group" aria-label="Activity metric">
            {MODES.map((m) => (
              <button
                key={m.key}
                type="button"
                className={mode === m.key ? styles.modeOn : styles.mode}
                aria-pressed={mode === m.key}
                onClick={() => setMode(m.key)}
              >
                {m.label}
              </button>
            ))}
          </span>
        </span>
      </div>

      <div
        className={styles.plot}
        ref={plotRef}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      >
        {isEff ? (
          <>
            <span className={`${styles.yLabel} ${styles.yTop}`}>100%</span>
            <span className={`${styles.yLabel} ${styles.yMid}`}>50%</span>
            <span className={`${styles.yLabel} ${styles.yBottom}`}>0%</span>
          </>
        ) : (
          <>
            <span className={`${styles.yLabel} ${styles.yTop}`}>{fmtV(max)}</span>
            <span className={`${styles.yLabel} ${styles.yBottom}`}>{fmtV(max)}</span>
          </>
        )}
        <svg
          width="100%"
          height={H}
          viewBox={`0 0 ${w} ${H}`}
          role="img"
          aria-label={`${title} from ${first} to ${last}: ${totalKills} kills, ${totalLosses} losses. ${isEff ? "ISK efficiency" : `Peak ${fmtV(max)}`} per ${noun}.`}
        >
          {/* Recessive grid: the frame of the scale, then the center line. */}
          <line className={styles.grid} x1="0" y1={PAD} x2={w} y2={PAD} />
          <line className={styles.grid} x1="0" y1={H - PAD} x2={w} y2={H - PAD} />
          {!isEff && <line className={styles.grid} x1="0" y1={mid - half / 2} x2={w} y2={mid - half / 2} />}
          {!isEff && <line className={styles.grid} x1="0" y1={mid + half / 2} x2={w} y2={mid + half / 2} />}
          <line className={isEff ? styles.refLine : styles.baseline} x1="0" y1={mid} x2={w} y2={mid} />

          {hover != null && (
            <rect className={styles.band} x={centers[hover] - step / 2} y="0" width={step} height={H} />
          )}

          {!isEff && centers.map((cx, i) => {
            const hu = (up[i] / max) * half;
            const hd = (down[i] / max) * half;
            return (
              <g key={i}>
                {up[i] > 0 && (
                  <rect className={styles.barKills} x={cx - bar / 2} y={mid - MID_GAP - Math.max(2, hu)} width={bar} height={Math.max(2, hu)} rx={Math.min(2, bar / 2)} />
                )}
                {down[i] > 0 && (
                  <rect className={styles.barLosses} x={cx - bar / 2} y={mid + MID_GAP} width={bar} height={Math.max(2, hd)} rx={Math.min(2, bar / 2)} />
                )}
              </g>
            );
          })}

          {isEff && (
            <>
              <path className={styles.effLine} fill="none" d={gapPath(effPts)} />
              {effPts.map((p, i) => p && (
                <circle key={i} className={styles.effDot} cx={p.x} cy={p.y} r={hover === i ? 4.5 : n > 40 ? 2 : 3} />
              ))}
            </>
          )}
        </svg>

        <div className={styles.axis} aria-hidden="true">
          {ticks.map((i) => (
            <span key={i} className={styles.tick} style={{ left: `${centers[i]}px` }}>
              {bucketLabel(data[i].t, bucketMs)}
            </span>
          ))}
        </div>

        {h && (
          <div
            className={styles.tip}
            style={{ left: `${Math.min(Math.max(centers[hover], 70), Math.max(70, w - 70))}px` }}
            aria-hidden="true"
          >
            <span className={styles.tipTime}>{noun === "week" ? "week of " : ""}{bucketLabel(h.t, bucketMs)}</span>
            <span className={styles.tipRow}><span className={`${styles.swatch} ${styles.swKills}`} />{h.kills} kill{h.kills === 1 ? "" : "s"} · {fmtIsk(h.iskDestroyed || 0)}</span>
            <span className={styles.tipRow}><span className={`${styles.swatch} ${styles.swLosses}`} />{h.losses} loss{h.losses === 1 ? "" : "es"} · {fmtIsk(h.iskLost || 0)}</span>
            <span className={styles.tipRow}>{hEff == null ? "no ISK either way" : `${hEff.toFixed(0)}% efficiency`}</span>
          </div>
        )}
      </div>
    </div>
  );
}
