import { describe, it, expect } from "vitest";
import { computePayout, expectedPayout, groupReadyToPay, SRP_DEFAULT_PCT, SRP_PAYOUT_CAP } from "./srpPayout.js";

describe("computePayout", () => {
  it("pays the percentage under the cap", () => {
    expect(computePayout(100_000_000, 0.7, 200_000_000)).toBe(70_000_000);
  });
  it("caps per loss", () => {
    expect(computePayout(500_000_000, 0.7, 200_000_000)).toBe(200_000_000);
  });
  it("clamps silly inputs", () => {
    expect(computePayout(-5, 0.7, 1e9)).toBe(0);
    expect(computePayout(100, 2, null)).toBe(100);
    expect(computePayout("abc", 0.7, 1e9)).toBe(0);
  });
});

describe("expectedPayout", () => {
  it("estimates under the default policy", () => {
    expect(SRP_DEFAULT_PCT).toBe(0.7);
    expect(SRP_PAYOUT_CAP).toBe(200_000_000);
    expect(expectedPayout(88_000_000)).toEqual({ amount: 61_600_000, capped: false });
  });
  it("flags a capped estimate", () => {
    expect(expectedPayout(400_000_000)).toEqual({ amount: 200_000_000, capped: true });
  });
  it("has no estimate for an unknown value — null, never 0", () => {
    expect(expectedPayout(null)).toBeNull();
    expect(expectedPayout(undefined)).toBeNull();
    expect(expectedPayout("")).toBeNull();
    expect(expectedPayout("nope")).toBeNull();
  });
  it("still estimates a real zero-value loss", () => {
    expect(expectedPayout(0)).toEqual({ amount: 0, capped: false });
  });
});

describe("groupReadyToPay", () => {
  const L = (o) => ({ status: "approved", paymentAmount: 10, createdAt: "2026-11-01", ...o });

  it("groups approved, positive payouts by pilot and skips the rest", () => {
    const out = groupReadyToPay([
      L({ id: 1, characterName: "A" }),
      L({ id: 2, characterName: "A", paymentAmount: 5 }),
      L({ id: 3, characterName: "B", status: "pending" }),
      L({ id: 4, characterName: "C", paymentAmount: 0 }),
    ]);
    expect(out.map((p) => p.name)).toEqual(["A"]);
    expect(out[0].total).toBe(15);
    expect(out[0].count).toBe(2);
  });

  it("splits paid from outstanding and sorts by what is still owed", () => {
    const out = groupReadyToPay([
      L({ id: 1, characterName: "A", paymentAmount: 50, paidAt: "2026-11-02T00:00:00Z", paidBy: "Dir" }),
      L({ id: 2, characterName: "A", paymentAmount: 5 }),
      L({ id: 3, characterName: "B", paymentAmount: 20 }),
      L({ id: 4, characterName: "C", paymentAmount: 99, paidAt: "2026-11-03T00:00:00Z" }),
    ]);
    expect(out.map((p) => p.name)).toEqual(["B", "A", "C"]);
    const a = out.find((p) => p.name === "A");
    expect(a).toMatchObject({ unpaidTotal: 5, paidTotal: 50, paid: false, paidBy: "Dir" });
    expect(out.find((p) => p.name === "C").paid).toBe(true);
    // Unpaid losses first within a pilot.
    expect(a.losses.map((l) => l.id)).toEqual([2, 1]);
  });

  it("carries the 'alt of' label and names an unnamed pilot", () => {
    const out = groupReadyToPay([L({ id: 1, characterName: null, mainCharacterName: "Main" })]);
    expect(out[0]).toMatchObject({ name: "Unknown", mainName: "Main" });
  });

  it("does not reorder the caller's loss array", () => {
    const losses = [
      L({ id: 1, characterName: "A", paidAt: "2026-11-02T00:00:00Z" }),
      L({ id: 2, characterName: "A" }),
    ];
    groupReadyToPay(losses);
    expect(losses.map((l) => l.id)).toEqual([1, 2]);
  });
});
