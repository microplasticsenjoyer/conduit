import { describe, it, expect } from "vitest";
import { reviewQueue, lossOffFleet, claimSteps, shiftMonth, roundupSeries, niceMax } from "./srpStatus.js";

describe("reviewQueue", () => {
  it("sums pending across open fleets and points at the busiest", () => {
    const q = reviewQueue([
      { id: 1, status: "open", pendingCount: 2 },
      { id: 2, status: "open", pendingCount: 5 },
      { id: 3, status: "closed", pendingCount: 9 },
      { id: 4, status: "open", pendingCount: 0 },
    ]);
    expect(q.pending).toBe(7);
    expect(q.fleetCount).toBe(2);
    expect(q.topFleet.id).toBe(2);
  });
  it("is empty with nothing waiting", () => {
    expect(reviewQueue([])).toEqual({ pending: 0, fleetCount: 0, topFleet: null });
    expect(reviewQueue(null).pending).toBe(0);
  });
});

describe("lossOffFleet", () => {
  const octMonth = { fleetDate: "2026-10-01T00:00:00Z", coversMonth: true };
  it("judges a loss against its fleet's month, not today", () => {
    // The 0.127.0 fix: October's fleet opened in November flagged everything.
    expect(lossOffFleet("2026-10-23T01:31:00Z", octMonth)).toBeNull();
    expect(lossOffFleet("2026-11-02T01:31:00Z", octMonth)).toBe("off-month");
    expect(lossOffFleet("2026-09-30T23:59:00Z", octMonth)).toBe("off-month");
  });
  it("tags an op fleet's stray kill as off-date", () => {
    const op = { fleetDate: "2026-10-31T20:00:00Z", coversMonth: false };
    expect(lossOffFleet("2026-10-03T20:00:00Z", op)).toBeNull(); // same month
    expect(lossOffFleet("2026-11-01T22:00:00Z", op)).toBeNull(); // within 48h
    expect(lossOffFleet("2026-11-05T20:00:00Z", op)).toBe("off-date");
  });
  it("says nothing without a kill time or a fleet date", () => {
    expect(lossOffFleet(null, octMonth)).toBeNull();
    expect(lossOffFleet("2026-11-02T00:00:00Z", {})).toBeNull();
  });
});

describe("claimSteps", () => {
  it("waits on review while pending", () => {
    const s = claimSteps({ status: "pending", createdAt: "2026-11-01" });
    expect(s.map((x) => x.state)).toEqual(["done", "current", "todo"]);
    expect(s[0].at).toBe("2026-11-01");
  });
  it("waits on payout once approved, done once paid", () => {
    expect(claimSteps({ status: "approved", decidedAt: "d" }).map((x) => x.state)).toEqual(["done", "done", "current"]);
    const paid = claimSteps({ status: "approved", decidedAt: "d", paidAt: "p" });
    expect(paid.map((x) => x.state)).toEqual(["done", "done", "done"]);
    expect(paid[2].at).toBe("p");
  });
  it("fails at the decision when rejected and skips payment", () => {
    const s = claimSteps({ status: "rejected", decidedAt: "d" });
    expect(s.map((x) => x.state)).toEqual(["done", "failed", "skipped"]);
    expect(s[1].label).toBe("Rejected");
  });
  it("leaves an unrecorded decision time null, never guessed", () => {
    expect(claimSteps({ status: "approved" })[1].at).toBeNull();
  });
});

describe("roundupSeries", () => {
  it("covers the last N calendar months oldest first, zero-filling quiet ones", () => {
    const out = roundupSeries([
      { month: "2026-11", totalRequested: 5, totalPaid: 3, lossCount: 2 },
      { month: "2026-09", totalRequested: 7, totalPaid: 1, lossCount: 1 },
    ], "2026-11", 4);
    expect(out.map((m) => m.month)).toEqual(["2026-08", "2026-09", "2026-10", "2026-11"]);
    expect(out[2]).toEqual({ month: "2026-10", requested: 0, paid: 0, losses: 0 });
    expect(out[3]).toMatchObject({ requested: 5, paid: 3, losses: 2 });
  });
  it("crosses a year boundary", () => {
    expect(roundupSeries([], "2026-02", 3).map((m) => m.month)).toEqual(["2025-12", "2026-01", "2026-02"]);
  });
  it("is empty without a current month", () => {
    expect(roundupSeries([], null)).toEqual([]);
  });
});

describe("shiftMonth / niceMax", () => {
  it("shifts months both ways", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
  });
  it("rounds an axis up to 1/2/2.5/5 × 10^n", () => {
    expect(niceMax(0)).toBe(1);
    expect(niceMax(4.2e9)).toBe(5e9);
    expect(niceMax(2.1e9)).toBe(2.5e9);
    expect(niceMax(1e9)).toBe(1e9);
    expect(niceMax(130)).toBe(200);
  });
});

describe("opEfficiencyParts", () => {
  it("splits the bar and rounds the percentage", async () => {
    const { opEfficiencyParts } = await import("./srpStatus.js");
    expect(opEfficiencyParts({ iskKilled: 300, iskLost: 100 })).toEqual({ pct: 75, killedShare: 0.75, lostShare: 0.25 });
  });
  it("has no efficiency for a quiet or unknown op", async () => {
    const { opEfficiencyParts } = await import("./srpStatus.js");
    expect(opEfficiencyParts(null).pct).toBeNull();
    expect(opEfficiencyParts({ iskKilled: 0, iskLost: 0 })).toEqual({ pct: null, killedShare: 0, lostShare: 0 });
  });
});
