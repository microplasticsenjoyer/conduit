// Status helpers for the SRP views (0.127.0): the review queue on the Fleets
// page, a claim's Filed → Decided → Paid progress, the off-period flag on a
// loss, and the Roundup chart's month axis. React-free, Node-tested.

import { killOffFleet } from "./srpPicker.js";

// How far a killmail can sit from an OP fleet's date before it is flagged as
// outside the fleet. A kill anywhere in the fleet's calendar month never is
// (the corp files SRP into one entry per month); outside it, 48h comfortably
// clears a specialized one-night op while catching stale/misfiled kills. A
// month fleet needs no such fuzz — its period has a real boundary.
export const KILL_FLEET_GAP_MS = 48 * 60 * 60 * 1000;

// Claims waiting on leadership across the open fleets, and the fleet with the
// most of them (where "Review" takes you).
export function reviewQueue(fleets) {
  const open = (fleets ?? []).filter((f) => f.status === "open" && Number(f.pendingCount) > 0);
  const pending = open.reduce((s, f) => s + Number(f.pendingCount), 0);
  const top = open.reduce((best, f) => (!best || Number(f.pendingCount) > Number(best.pendingCount) ? f : best), null);
  return { pending, fleetCount: open.length, topFleet: top };
}

// Whether a filed loss sits outside its fleet's period — judged against the
// FLEET, not today. (Before 0.127.0 the table compared each kill with the
// current month, so opening last month's closed fleet flagged every loss.)
// Returns null, or the tag to show: "off-month" for a month fleet, "off-date"
// for an op.
export function lossOffFleet(killTime, fleet) {
  if (!killTime || !fleet?.fleetDate) return null;
  const off = killOffFleet(killTime, fleet.fleetDate, {
    gapMs: KILL_FLEET_GAP_MS, coversMonth: !!fleet.coversMonth,
  });
  if (!off) return null;
  return fleet.coversMonth ? "off-month" : "off-date";
}

// A claim's three steps for My SRP's progress tracker. Each step:
//   { key, label, state, at }   state ∈ done | current | failed | todo | skipped
// "current" is the step the claim is waiting on. A rejected claim fails at
// the decision and its payout is skipped. `at` is null when the moment was
// never recorded (rows decided before decided_at existed) — never a guess.
export function claimSteps(loss) {
  const status = loss?.status;
  const filed = { key: "filed", label: "Filed", state: "done", at: loss?.createdAt ?? null };
  let decided;
  let paid;
  if (status === "approved") {
    decided = { key: "decided", label: "Approved", state: "done", at: loss.decidedAt ?? null };
    paid = loss.paidAt
      ? { key: "paid", label: "Paid", state: "done", at: loss.paidAt }
      : { key: "paid", label: "Payout", state: "current", at: null };
  } else if (status === "rejected") {
    decided = { key: "decided", label: "Rejected", state: "failed", at: loss.decidedAt ?? null };
    paid = { key: "paid", label: "Paid", state: "skipped", at: null };
  } else {
    decided = { key: "decided", label: "Review", state: "current", at: null };
    paid = { key: "paid", label: "Paid", state: "todo", at: null };
  }
  return [filed, decided, paid];
}

// "YYYY-MM" n months before `yyyymm` (n may be negative).
export function shiftMonth(yyyymm, n) {
  const [y, m] = String(yyyymm).split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

// The Roundup chart's series: the `count` calendar months ending at
// `currentMonth`, oldest first. A month with no SRP activity is a real zero
// (nothing was requested or paid), so the axis is zero-filled rather than
// compressed — a quiet month must show as a gap, not vanish.
export function roundupSeries(months, currentMonth, count = 12) {
  if (!currentMonth) return [];
  const byMonth = new Map((months ?? []).map((m) => [m.month, m]));
  const out = [];
  for (let i = count - 1; i >= 0; i--) {
    const key = shiftMonth(currentMonth, -i);
    const m = byMonth.get(key);
    out.push({
      month: key,
      requested: Number(m?.totalRequested ?? 0) || 0,
      paid: Number(m?.totalPaid ?? 0) || 0,
      losses: Number(m?.lossCount ?? 0) || 0,
    });
  }
  return out;
}

// A "nice" axis maximum (1, 2, 2.5, 5 × 10^n) at or above `v`, for the chart's
// gridlines. 0 or less → 1, so an empty chart still has a scale.
export function niceMax(v) {
  if (!(v > 0)) return 1;
  const exp = Math.pow(10, Math.floor(Math.log10(v)));
  for (const step of [1, 2, 2.5, 5, 10]) {
    if (step * exp >= v) return step * exp;
  }
  return 10 * exp;
}

// The efficiency bar's parts for an op tally (0.128.0): a rounded percentage
// and each side's share of the bar. With nothing killed or lost there is no
// efficiency (null, shown as "—") and an empty bar — never a 0% that reads as
// "we lost everything".
export function opEfficiencyParts(tally) {
  const killed = Number(tally?.iskKilled) || 0;
  const lost = Number(tally?.iskLost) || 0;
  const total = killed + lost;
  if (!tally || !(total > 0)) return { pct: null, killedShare: 0, lostShare: 0 };
  return {
    pct: Math.round((killed / total) * 100),
    killedShare: killed / total,
    lostShare: lost / total,
  };
}
