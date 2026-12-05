// Date/period formatters shared by every SRP view. React-free so the views
// that split out of SrpTab.jsx (0.127.0) share one copy, and so Node tests can
// import them.

import { fmtDate as fmtDateBase } from "../lib/format.js";
import { monthInputValue } from "./srpPicker.js";

// Kill/decision/payout timestamps carry a timezone suffix so pilots in
// different zones read them unambiguously — the shared fmtDate's { tz } option.
export const fmtDate = (ts) => fmtDateBase(ts, { tz: true });

// "2026-09" → "September 2026".
export function fmtMonth(yyyymm) {
  if (!yyyymm) return "—";
  return new Date(`${yyyymm}-01T00:00:00Z`).toLocaleString("en-US", {
    month: "long", year: "numeric", timeZone: "UTC",
  });
}

// "2026-09" → "Sep" (the chart axis), "Sep '26" with { year: true }.
export function fmtMonthShort(yyyymm, { year = false } = {}) {
  if (!yyyymm) return "—";
  const d = new Date(`${yyyymm}-01T00:00:00Z`);
  const m = d.toLocaleString("en-US", { month: "short", timeZone: "UTC" });
  return year ? `${m} '${String(d.getUTCFullYear()).slice(2)}` : m;
}

// When a fleet happened. A month fleet's stored date is 00:00 UTC on the 1st
// and means the whole month, so printing it as a timestamp ("Sep 1, 2026 at
// 00:00 UTC") would state a precision the fleet does not have.
export function fmtFleetWhen(fleet) {
  if (!fleet?.fleetDate) return "—";
  return fleet.coversMonth ? fmtMonth(monthInputValue(fleet.fleetDate)) : fmtDate(fleet.fleetDate);
}

// Compact date for the loss tables' "Lost" column, e.g. "May 14, 14:32".
export function fmtKillDate(ts) {
  if (!ts) return "—";
  const d = new Date(ts);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-US", {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
  });
}

// Day only, for the claim-progress steps: "May 14".
export function fmtDay(ts) {
  if (!ts) return null;
  const d = new Date(ts);
  if (isNaN(d.getTime())) return null;
  return d.toLocaleString("en-US", { month: "short", day: "numeric" });
}
