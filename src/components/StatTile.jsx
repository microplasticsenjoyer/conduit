import React from "react";
import styles from "./StatTile.module.css";

// The one stat tile: a small label over one figure, with an optional sub-line.
//
// It replaced eight near-identical local `Tile` / `Stat` components (About,
// Killboard, Industry, Thera, CorpPvpStats and three Admin panels), each with
// its own padding, label size and tone names. The parent still owns the grid
// the tiles sit in — this is only the tile.
//
//   tone     "sell" | "buy" | "loss" | "warn" — colors the VALUE only, with
//            the app's data-semantic colors. "kill" is an alias for "sell".
//            A value nobody could read is passed as "—" with no tone: unknown
//            is never drawn in the loss or profit color.
//            Since 0.145.0 the tone also colors the tile's top rule and a faint
//            wash behind it — the Trust Fund tiles' family colors — so a row
//            of tiles reads by color at a glance; a toneless tile stays neutral.
//   big      the headline tile of a row (accent rule, larger accent value)
//   children an optional graphic (ring, sparkline) drawn under the value
//
// JumpPlanner's `Tile` and FleetComp's `Kpi` are deliberately NOT this: their
// family colors and fixed line heights were validated as a set.
export const STAT_TONES = ["sell", "buy", "loss", "warn"];

export function statTone(tone) {
  if (tone === "kill") return "sell";
  return STAT_TONES.includes(tone) ? tone : undefined;
}

export default function StatTile({ label, value, sub, tone, big = false, title, children }) {
  return (
    <div className={styles.tile} data-big={big ? "1" : undefined} data-tone={statTone(tone)} title={title}>
      <span className={styles.label}>{label}</span>
      <span className={styles.value} data-tone={statTone(tone)}>{value}</span>
      {children}
      {sub ? <span className={styles.sub}>{sub}</span> : null}
    </div>
  );
}
