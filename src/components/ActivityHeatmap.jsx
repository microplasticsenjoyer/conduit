import React, { useState, useEffect } from "react";
import styles from "./ActivityHeatmap.module.css";
import { heatIntensity, shiftHeatmap, heatPeak } from "./chartGeom.js";

// "When do we fight" heatmap: weekday × hour-of-day, colored by how many
// killmails were involved (kills + losses) in that slot. Sequential single-hue
// ramp (the brand accent blended into the panel surface), so it's inherently
// color-blind-safe. Fed a 7×24 array (index 0 = Sunday) in EVE time (UTC).
//
// An EVE / Local toggle re-expresses the same grid in the viewer's timezone
// (shiftHeatmap) — "we fight at 04:00 EVE" means little until it's translated
// to an evening. Local time is the default everywhere (0.155.0, leadership's
// call); EVE time is one click away, and the caption under the grid states the peak outright so the
// answer doesn't have to be read off the darkest square.

const DAYS = [["Mon", 1], ["Tue", 2], ["Wed", 3], ["Thu", 4], ["Fri", 5], ["Sat", 6], ["Sun", 0]];
const DAY_NAME = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const HOURS = [...Array(24).keys()];
const hh = (h) => `${String(h).padStart(2, "0")}:00`;

// `compact` (Home) draws the cells twice as wide as they are tall on a wide
// screen, so the grid spans the panel at about a third of the height.
export default function ActivityHeatmap({ data, title = "When we fight", compact = false }) {
  const [local, setLocal] = useState(true);
  // Read after mount: the server render (and its test) has no viewer timezone.
  const [offset, setOffset] = useState(0);
  useEffect(() => { setOffset(Math.round(-new Date().getTimezoneOffset() / 60)); }, []);

  if (!Array.isArray(data) || data.length !== 7) return null;
  const total = data.flat().reduce((a, b) => a + b, 0);
  if (total === 0) return null;

  const grid = local ? shiftHeatmap(data, offset) : data;
  const max = Math.max(1, ...grid.flat());
  const peak = heatPeak(grid);
  const zone = local ? `local time (UTC${offset >= 0 ? "+" : ""}${offset})` : "EVE time (UTC)";

  return (
    <div className={styles.wrap} data-compact={compact ? "1" : undefined}>
      <div className={styles.head}>
        <span className={styles.label}>{title} <span className={styles.dim}>· {zone}</span></span>
        <span className={styles.headRight}>
          <span className={styles.legend}>
            less
            <span className={styles.ramp} />
            more
          </span>
          <span className={styles.modes} role="group" aria-label="Heatmap timezone">
            <button type="button" className={!local ? styles.modeOn : styles.mode} aria-pressed={!local} onClick={() => setLocal(false)}>EVE</button>
            <button type="button" className={local ? styles.modeOn : styles.mode} aria-pressed={local} onClick={() => setLocal(true)}>Local</button>
          </span>
        </span>
      </div>
      <div className={styles.scroll}>
        <div className={styles.grid} data-orient="wide">
          <span />
          {HOURS.map((h) => (
            <span key={h} className={styles.hourLabel}>{h % 3 === 0 ? String(h).padStart(2, "0") : ""}</span>
          ))}
          {DAYS.map(([name, idx]) => (
            <React.Fragment key={idx}>
              <span className={styles.dayLabel}>{name}</span>
              {HOURS.map((h) => {
                const count = grid[idx][h] || 0;
                const pct = Math.round(heatIntensity(count, max) * 100);
                const isPeak = peak && peak.day === idx && peak.hour === h;
                return (
                  <span
                    key={h}
                    className={isPeak ? `${styles.cell} ${styles.cellPeak}` : styles.cell}
                    style={{ background: `color-mix(in srgb, var(--accent) ${pct}%, var(--bg-input))` }}
                    title={`${count} killmail${count === 1 ? "" : "s"} · ${name} ${hh(h)}`}
                  />
                );
              })}
            </React.Fragment>
          ))}
        </div>
        {/* Phones (0.161.0): the same grid turned on its side — days across,
            hours down — so all 24 hours fit without scrolling sideways. The
            wide grid above was cut off at about 18:00, right where the corp's
            evenings start. CSS shows one or the other by width. */}
        <div className={styles.gridTall} data-orient="tall">
          <span />
          {DAYS.map(([name, idx]) => <span key={idx} className={styles.dayHead}>{name.slice(0, 2)}</span>)}
          {HOURS.map((h) => (
            <React.Fragment key={h}>
              <span className={styles.hourSide}>{h % 3 === 0 ? String(h).padStart(2, "0") : ""}</span>
              {DAYS.map(([name, idx]) => {
                const count = grid[idx][h] || 0;
                const pct = Math.round(heatIntensity(count, max) * 100);
                const isPeak = peak && peak.day === idx && peak.hour === h;
                return (
                  <span
                    key={idx}
                    className={isPeak ? `${styles.cellTall} ${styles.cellPeak}` : styles.cellTall}
                    style={{ background: `color-mix(in srgb, var(--accent) ${pct}%, var(--bg-input))` }}
                    title={`${count} killmail${count === 1 ? "" : "s"} · ${name} ${hh(h)}`}
                  />
                );
              })}
            </React.Fragment>
          ))}
        </div>
      </div>
      {peak && (
        <p className={styles.caption}>
          Busiest hour: <b>{DAY_NAME[peak.day]} {hh(peak.hour)}</b> · {peak.count} killmail{peak.count === 1 ? "" : "s"} of {total}
        </p>
      )}
    </div>
  );
}
