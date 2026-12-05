// Geometry for the Income Statement's two charts (IncomeCharts.jsx), in the
// Trust Fund chart's pattern: an SVG stretched to its box in chart units, with
// labels, dots and the readout drawn in HTML over it so text never stretches.
// React-free so it is tested in Node.

import { niceCeil } from "./fundLogic.js";

// Monthly inflow (up) / outflow (down) bars around a zero line, one band per
// month across the full width. data = [{ month, inflow, outflow, net }],
// oldest → newest. Null with nothing to draw.
export function barsChart(data, { width = 600, height = 170, padTop = 8, padBottom = 8, barFrac = 0.62 } = {}) {
  const rows = (data ?? []).filter((d) => d && typeof d.month === "string");
  if (rows.length === 0) return null;
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const peak = Math.max(0, ...rows.map((d) => Math.max(num(d.inflow), num(d.outflow))));
  // Both halves share one scale, so an inflow bar and an outflow bar of the
  // same ISK are the same height.
  const yMax = niceCeil(peak * 1.05);
  const half = (height - padTop - padBottom) / 2;
  const zeroY = padTop + half;
  const band = width / rows.length;
  const w = band * barFrac;
  const bars = rows.map((d, i) => {
    const inH = (num(d.inflow) / yMax) * half;
    const outH = (num(d.outflow) / yMax) * half;
    const net = num(d.net);
    return {
      month: d.month,
      inflow: num(d.inflow),
      outflow: num(d.outflow),
      net,
      x: i * band + (band - w) / 2,
      cx: i * band + band / 2,
      w,
      inY: zeroY - inH,
      inH,
      outY: zeroY,
      outH,
      netY: zeroY - (Math.max(-yMax, Math.min(yMax, net)) / yMax) * half,
    };
  });
  // No scale on an all-zero window: "1" over empty bars says nothing.
  const gridlines = peak > 0
    ? [{ value: yMax, y: zeroY - half }, { value: -yMax, y: zeroY + half }]
    : [];
  return { width, height, zeroY, yMax, band, bars, gridlines };
}

// The bar under a pointer at `x` (chart units): its band's index, clamped.
export function barIndexAt(chart, x) {
  if (!chart?.bars?.length) return null;
  const i = Math.floor(x / chart.band);
  return Math.max(0, Math.min(chart.bars.length - 1, i));
}

// A running balance as an area chart. Unlike the fund-size chart the balance
// can go below zero, so the scale spans [min(0, low), max(0, high)] and the
// area fills to the zero line. data = [{ ts, balance }], ascending. Null with
// fewer than two points (a single point is not a trend).
export function balanceChart(data, { width = 600, height = 170, padX = 6, padTop = 12, padBottom = 6 } = {}) {
  const rows = (data ?? []).filter((d) => Number.isFinite(Number(d?.balance)) && Number.isFinite(Number(d?.ts)));
  if (rows.length < 2) return null;
  const vals = rows.map((d) => Number(d.balance));
  const hi = Math.max(0, ...vals);
  const lo = Math.min(0, ...vals);
  const top = hi > 0 ? niceCeil(hi * 1.05) : 0;
  const bottom = lo < 0 ? -niceCeil(-lo * 1.05) : 0;
  const span = top - bottom || 1;
  const innerW = width - padX * 2;
  const innerH = height - padTop - padBottom;
  const tMin = Number(rows[0].ts);
  const tRange = Number(rows[rows.length - 1].ts) - tMin || 1;
  const yOf = (v) => padTop + ((top - v) / span) * innerH;
  const zeroY = yOf(0);
  const points = rows.map((d) => ({
    ts: Number(d.ts),
    balance: Number(d.balance),
    x: padX + ((Number(d.ts) - tMin) / tRange) * innerW,
    y: yOf(Number(d.balance)),
  }));
  const line = points.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const area = `${line} L${points[points.length - 1].x.toFixed(1)},${zeroY.toFixed(1)} L${points[0].x.toFixed(1)},${zeroY.toFixed(1)} Z`;
  const gridlines = [];
  if (top > 0) gridlines.push({ value: top, y: yOf(top) });
  if (bottom < 0) gridlines.push({ value: bottom, y: yOf(bottom) });
  return { width, height, zeroY, top, bottom, points, line, area, gridlines };
}

// "Nov 26" for an epoch-ms month start (UTC — EVE time).
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function tsMonthLabel(ts) {
  const d = new Date(Number(ts));
  if (Number.isNaN(d.getTime())) return "";
  return `${SHORT_MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

// "2026-11" → "Nov" for a bar's axis label, "Nov 2026" for its readout.
export function barMonthShort(month) {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(String(month ?? ""));
  return m ? SHORT_MONTHS[Number(m[2]) - 1] : String(month ?? "");
}
