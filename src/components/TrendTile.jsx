import React from "react";
import StatTile from "./StatTile.jsx";
import styles from "./TrendTile.module.css";
import { fmtIsk } from "../lib/format.js";

// A headline tile: the figure, how it moved against the previous period, and
// its shape over the window. The delta carries an arrow as well as a color,
// and reads "good"/"bad" by what the figure means — more losses is not green.
//
// Shared by the Killboard Overview (CorpPvpStats) and Home's Corp PvP panel.
// Its own module so Home doesn't pull the whole Overview into its chunk.
const fmtNum = (n) => (n == null ? "—" : Number(n).toLocaleString("en-US"));

export default function TrendTile({ label, value, tone, delta, vs, series, isk = false }) {
  const mag = delta ? (isk ? fmtIsk(Math.abs(delta.diff)) : fmtNum(Math.abs(delta.diff))) : null;
  const sub = delta && vs ? (
    <span className={styles.delta}>
      <span className={styles[`delta_${delta.tone}`]}>
        {delta.dir === "up" ? "▲" : delta.dir === "down" ? "▼" : "■"} {delta.dir === "flat" ? "no change" : mag}
        {delta.pct != null && delta.dir !== "flat" ? ` (${delta.pct > 0 ? "+" : ""}${Math.round(delta.pct)}%)` : ""}
      </span>{" "}
      {vs}
    </span>
  ) : null;
  return (
    <StatTile label={label} value={value} tone={tone} big sub={sub}>
      <MiniBars values={series} tone={tone} />
    </StatTile>
  );
}

// The window's shape under a headline figure — one thin bar per bucket.
// Decorative (the activity chart below is the readable version), so aria-hidden.
function MiniBars({ values, tone }) {
  const v = (values || []).map((x) => Number(x) || 0);
  if (v.length < 2) return null;
  const max = Math.max(...v);
  if (max <= 0) return null;
  const W = 120, H = 22;
  const step = W / v.length;
  const bw = Math.max(1, step - 1);
  return (
    <svg className={`${styles.mini} ${tone === "loss" ? styles.miniLoss : styles.miniKill}`} viewBox={`0 0 ${W} ${H}`} width={W} height={H} preserveAspectRatio="none" aria-hidden="true">
      {v.map((x, i) => (x > 0
        ? <rect key={i} x={i * step} y={H - Math.max(1.5, (x / max) * H)} width={bw} height={Math.max(1.5, (x / max) * H)} rx="1" />
        : null))}
    </svg>
  );
}
