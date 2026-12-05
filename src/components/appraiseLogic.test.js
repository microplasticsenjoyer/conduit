import { describe, it, expect } from "vitest";
import { valueShares, fmtShare } from "./appraiseLogic.js";

const item = (name, sellTotal) => ({ name, sellTotal });

describe("valueShares", () => {
  it("ranks by sell total and folds the tail into other", () => {
    const s = valueShares([item("a", 10), item("b", 50), item("c", 30), item("d", 5), item("e", 5)], { top: 2 });
    expect(s.segments.map((x) => x.name)).toEqual(["b", "c"]);
    expect(s.other).toMatchObject({ count: 3, value: 20 });
    expect(s.total).toBe(100);
    expect(s.segments[0].share).toBeCloseTo(0.5);
    const sum = s.segments.reduce((t, x) => t + x.share, 0) + s.other.share;
    expect(sum).toBeCloseTo(1);
  });

  it("has no other when everything fits", () => {
    expect(valueShares([item("a", 1), item("b", 3)]).other).toBeNull();
  });

  it("counts unpriced lines instead of drawing them as zero", () => {
    const s = valueShares([item("a", 60), item("b", 40), item("no orders", 0), item("unknown", null), { name: "nan", sellTotal: "x" }]);
    expect(s.unpriced).toBe(3);
    expect(s.total).toBe(100);
    expect(s.segments.map((x) => x.name)).toEqual(["a", "b"]);
  });

  it("is null when there is nothing to compare", () => {
    expect(valueShares(null)).toBeNull();
    expect(valueShares([])).toBeNull();
    expect(valueShares([item("only", 5)])).toBeNull();
    expect(valueShares([item("only", 5), item("no orders", 0)])).toBeNull();
  });

  it("breaks ties by name so the order is stable", () => {
    expect(valueShares([item("zeta", 5), item("alpha", 5)]).segments.map((x) => x.name)).toEqual(["alpha", "zeta"]);
  });
});

describe("fmtShare", () => {
  it("rounds, and never shows a present item as 0%", () => {
    expect(fmtShare(0.424)).toBe("42%");
    expect(fmtShare(0.004)).toBe("<1%");
    expect(fmtShare(0)).toBe("0%");
    expect(fmtShare(null)).toBe("—");
  });
});
