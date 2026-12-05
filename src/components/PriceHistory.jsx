import React, { useEffect, useMemo, useState } from "react";
import styles from "./PriceHistory.module.css";
import InfoTip from "./InfoTip.jsx";
import { fmtIsk } from "../lib/format.js";
import {
  RANGES, DEFAULT_RANGE, MA_DAYS, normalizeHistory, movingAverage, historyStats, historyChart,
  pointIndexAt, dayLabel, fmtUnits,
} from "./priceHistoryLogic.js";

// Jita daily price and volume for the Build Calculator's product (0.154.0).
// The browser reads ESI's history straight from ESI — as it already does for
// adjusted prices and cost indices — so it costs the Worker nothing. One read
// per type per page load, kept an hour; a failure isn't kept.
const ESI = "https://esi.evetech.net/latest";
const THE_FORGE = 10000002;
const TTL_MS = 60 * 60 * 1000;
const reads = {};

function readHistory(typeId) {
  const hit = reads[typeId];
  if (hit && Date.now() - hit.at < TTL_MS) return hit.promise;
  const promise = fetch(`${ESI}/markets/${THE_FORGE}/history/?datasource=tranquility&type_id=${typeId}`)
    .then((r) => {
      if (r.status === 404) return []; // no market for this type
      return r.ok ? r.json() : Promise.reject(new Error(`ESI ${r.status}`));
    })
    .then((rows) => normalizeHistory(rows))
    .catch(() => { delete reads[typeId]; return null; });
  reads[typeId] = { at: Date.now(), promise };
  return promise;
}

const RANGE_KEY = "conduit:build:historyRange";
function savedRange() {
  try {
    const v = Number(localStorage.getItem(RANGE_KEY));
    return RANGES.some((r) => r.days === v) ? v : DEFAULT_RANGE;
  } catch { return DEFAULT_RANGE; }
}

const signedPct = (v) => (v === null ? "—" : `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(1)}%`);

export default function PriceHistory({ typeId, name, initialDays = null, now = null }) {
  // `initialDays` lets the render test mount it with data; in the app the
  // history is read in the effect below.
  const [days, setDays] = useState(initialDays);
  const [failed, setFailed] = useState(false);
  const [range, setRange] = useState(savedRange);
  const [hoverIdx, setHoverIdx] = useState(null);

  useEffect(() => {
    if (!typeId || initialDays) return undefined;
    let live = true;
    setDays(null);
    setFailed(false);
    readHistory(typeId).then((d) => {
      if (!live) return;
      if (d === null) setFailed(true);
      else setDays(d);
    });
    return () => { live = false; };
  }, [typeId, initialDays]);

  const ma = useMemo(() => movingAverage(days ?? [], MA_DAYS), [days]);
  // Windows end yesterday (UTC), not on the newest trade — see windowEnd.
  const at = now ?? Math.floor(Date.now() / 86_400_000) * 86_400_000; // stable within a day, so the memos hold
  const stats = useMemo(() => historyStats(days ?? [], range, at), [days, range, at]);
  const chart = useMemo(() => historyChart(days ?? [], ma, range, { now: at }), [days, ma, range, at]);

  function pickRange(d) {
    setRange(d);
    setHoverIdx(null);
    try { localStorage.setItem(RANGE_KEY, String(d)); } catch { /* private window */ }
  }

  let body;
  if (failed) {
    body = <div className={styles.empty}>Jita&apos;s price history couldn&apos;t be read from ESI. Try again in a minute.</div>;
  } else if (days === null) {
    body = <div className={styles.empty} aria-busy="true">Loading Jita history…</div>;
  } else if (!chart && days.length > 0) {
    body = (
      <div className={styles.empty}>
        Fewer than two days traded in Jita in this range. The last trade was {dayLabel(days[days.length - 1].t)} — try a longer range.
      </div>
    );
  } else if (!chart) {
    body = <div className={styles.empty}>No Jita trading on record for this item.</div>;
  } else {
    const pts = chart.points;
    const idx = hoverIdx !== null && hoverIdx < pts.length ? hoverIdx : pts.length - 1;
    const shown = pts[idx];
    const onMove = (e) => {
      const rect = e.currentTarget.getBoundingClientRect();
      if (!rect.width) return;
      setHoverIdx(pointIndexAt(chart, ((e.clientX - rect.left) / rect.width) * chart.width));
    };
    const onKey = (e) => {
      if (e.key === "ArrowLeft" && idx > 0) { setHoverIdx(idx - 1); e.preventDefault(); }
      if (e.key === "ArrowRight" && idx < pts.length - 1) { setHoverIdx(idx + 1); e.preventDefault(); }
    };
    const pointer = {
      onPointerMove: onMove,
      onPointerLeave: () => setHoverIdx(null),
      onKeyDown: onKey,
      onBlur: () => setHoverIdx(null),
    };
    const bar = chart.bars[idx];

    body = (
      <>
        <div className={styles.stats}>
          <div><span className={styles.statLabel}>Latest average</span><span className={styles.statValue}>{fmtIsk(stats.latest.avg)}</span></div>
          <div>
            <span className={styles.statLabel}>Change ({RANGES.find((r) => r.days === range)?.label})</span>
            <span className={styles.statValue} data-tone={stats.changePct === null ? undefined : stats.changePct >= 0 ? "gain" : "loss"}>
              {signedPct(stats.changePct)}
            </span>
          </div>
          <div><span className={styles.statLabel}>Range</span><span className={styles.statValue}>{fmtIsk(stats.low)} – {fmtIsk(stats.high)}</span></div>
          <div>
            <span className={styles.statLabel}>
              Position in range
              <InfoTip label="About position in range">
                Where the latest daily average sits among this window&apos;s daily averages: 0% is the cheapest day,
                100% the dearest.
              </InfoTip>
            </span>
            <span className={styles.statValue}>{stats.percentile === null ? "—" : `${Math.round(stats.percentile)}%`}</span>
          </div>
          <div><span className={styles.statLabel}>Avg daily volume</span><span className={styles.statValue}>{fmtUnits(stats.avgDailyVolume)}</span></div>
        </div>

        <div className={styles.readout} aria-live="polite">
          <strong>{dayLabel(shown.t)}</strong>
          <span className={styles.dim}> avg </span>{fmtIsk(shown.avg)}
          <span className={styles.dim}> · {MA_DAYS}d </span>{shown.ma === null ? "—" : fmtIsk(shown.ma)}
          <span className={styles.dim}> · vol </span>{fmtUnits(shown.volume)}
        </div>

        <div className={styles.legend}>
          <span><i className={styles.keyAvg} aria-hidden="true" />Daily average</span>
          <span><i className={styles.keyMa} aria-hidden="true" />{MA_DAYS}-day average</span>
        </div>
        <div className={styles.plot}>
          <svg
            className={styles.svg}
            viewBox={`0 0 ${chart.width} ${chart.priceHeight}`}
            preserveAspectRatio="none"
            role="img"
            aria-label={`Jita daily average price of ${name ?? "this item"}, ${dayLabel(pts[0].t)} to ${dayLabel(shown.t)}. Arrow keys step through days.`}
            tabIndex={0}
            {...pointer}
          >
            {chart.gridlines.map((g) => (
              <line key={g.y} x1="0" x2={chart.width} y1={g.y} y2={g.y} className={styles.grid} vectorEffect="non-scaling-stroke" />
            ))}
            <path d={chart.maLine} className={styles.maLine} vectorEffect="non-scaling-stroke" />
            <path d={chart.line} className={styles.avgLine} vectorEffect="non-scaling-stroke" />
            <line x1={shown.x} x2={shown.x} y1="0" y2={chart.priceHeight} className={styles.crosshair} vectorEffect="non-scaling-stroke" />
          </svg>
          <span className={styles.dot} style={{ left: `${(shown.x / chart.width) * 100}%`, top: `${(shown.y / chart.priceHeight) * 100}%` }} aria-hidden="true" />
          {chart.gridlines.map((g) => (
            <span key={g.y} className={styles.gridLabel} style={{ top: `${(g.y / chart.priceHeight) * 100}%` }}>{fmtIsk(g.value)}</span>
          ))}
        </div>

        <div className={styles.subTitle}>Units traded per day</div>
        <div className={styles.volPlot}>
          <svg
            className={styles.svg}
            viewBox={`0 0 ${chart.width} ${chart.volumeHeight}`}
            preserveAspectRatio="none"
            role="img"
            aria-label={`Jita units traded per day of ${name ?? "this item"}, up to ${fmtUnits(chart.volTop)} a day.`}
            {...pointer}
          >
            <line x1="0" x2={chart.width} y1="0.5" y2="0.5" className={styles.grid} vectorEffect="non-scaling-stroke" />
            {chart.bars.map((b, i) => (
              b.h > 0 ? <rect key={b.t} x={b.x} y={b.y} width={b.w} height={b.h} className={i === idx ? styles.barOn : styles.bar} /> : null
            ))}
            {bar && <line x1={pts[idx].x} x2={pts[idx].x} y1="0" y2={chart.volumeHeight} className={styles.crosshair} vectorEffect="non-scaling-stroke" />}
          </svg>
          <span className={styles.gridLabel} style={{ top: 0, transform: "none" }}>{fmtUnits(chart.volTop)}</span>
        </div>
        <div className={styles.endAxis} aria-hidden="true">
          <span>{dayLabel(chart.start)}</span>
          <span>{dayLabel(chart.end)}</span>
        </div>
      </>
    );
  }

  return (
    <section className={styles.card}>
      <div className={styles.head}>
        <h3 className={styles.title}>
          Jita price history
          <InfoTip label="About the price history">
            ESI&apos;s daily history for The Forge (Jita): each day&apos;s average traded price and units traded, about a
            year back. A day nobody traded has no point; the line joins the days either side. The {MA_DAYS}-day line is volume-weighted and starts once there is a
            full {MA_DAYS} days of history. The past doesn&apos;t forecast the price you&apos;ll get.
          </InfoTip>
        </h3>
        <div className="segNav" role="group" aria-label="History range">
          {RANGES.map((r) => (
            <button
              key={r.days}
              type="button"
              className={`segBtn${range === r.days ? " segOn" : ""}`}
              aria-pressed={range === r.days}
              onClick={() => pickRange(r.days)}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>
      {body}
    </section>
  );
}
