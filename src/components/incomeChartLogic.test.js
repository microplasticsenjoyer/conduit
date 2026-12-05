import { describe, it, expect } from "vitest";
import { barsChart, barIndexAt, balanceChart, tsMonthLabel, barMonthShort } from "./incomeChartLogic.js";

const months = [
  { month: "2026-09", inflow: 4e9, outflow: 1e9, net: 3e9 },
  { month: "2026-10", inflow: 2e9, outflow: 5e9, net: -3e9 },
  { month: "2026-11", inflow: 0, outflow: 0, net: 0 },
];

describe("barsChart", () => {
  it("is null with nothing to draw", () => {
    expect(barsChart([])).toBeNull();
    expect(barsChart(null)).toBeNull();
  });

  it("gives every month an equal band across the full width", () => {
    const c = barsChart(months, { width: 600 });
    expect(c.band).toBe(200);
    expect(c.bars.map((b) => b.cx)).toEqual([100, 300, 500]);
    // The bars fill the panel: the last band ends at the right edge.
    expect(c.bars[2].x + c.bars[2].w).toBeLessThan(600);
    expect(c.bars[2].x).toBeGreaterThan(400);
  });

  it("scales inflow and outflow on one shared, rounded-up scale", () => {
    const c = barsChart(months, { width: 600, height: 170, padTop: 10, padBottom: 10 });
    expect(c.yMax).toBeGreaterThanOrEqual(5e9 * 1.05);
    // 5B out is taller than 4B in, and both share the zero line.
    expect(c.bars[1].outH).toBeGreaterThan(c.bars[0].inH);
    expect(c.bars[0].inY + c.bars[0].inH).toBeCloseTo(c.zeroY);
    expect(c.bars[1].outY).toBe(c.zeroY);
    // A negative net sits below the zero line, a positive one above.
    expect(c.bars[0].netY).toBeLessThan(c.zeroY);
    expect(c.bars[1].netY).toBeGreaterThan(c.zeroY);
  });

  it("draws an empty month as zero-height bars, not missing ones", () => {
    const c = barsChart(months);
    expect(c.bars[2].inH).toBe(0);
    expect(c.bars[2].outH).toBe(0);
  });

  it("labels the scale both ways, and drops it for an all-zero window", () => {
    expect(barsChart(months).gridlines.map((g) => Math.sign(g.value))).toEqual([1, -1]);
    expect(barsChart([{ month: "2026-11", inflow: 0, outflow: 0, net: 0 }]).gridlines).toEqual([]);
  });
});

describe("barIndexAt", () => {
  it("maps a pointer to its band, clamped to the ends", () => {
    const c = barsChart(months, { width: 600 });
    expect(barIndexAt(c, 0)).toBe(0);
    expect(barIndexAt(c, 250)).toBe(1);
    expect(barIndexAt(c, 599)).toBe(2);
    expect(barIndexAt(c, 900)).toBe(2);
    expect(barIndexAt(c, -5)).toBe(0);
    expect(barIndexAt(null, 5)).toBeNull();
  });
});

describe("balanceChart", () => {
  const ts = (m) => Date.UTC(2026, m, 1);

  it("is null under two points", () => {
    expect(balanceChart([{ ts: ts(0), balance: 5 }])).toBeNull();
    expect(balanceChart([])).toBeNull();
  });

  it("starts the scale at zero for an all-positive balance", () => {
    const c = balanceChart([{ ts: ts(0), balance: 2e9 }, { ts: ts(1), balance: 6e9 }], { height: 170, padBottom: 6 });
    expect(c.bottom).toBe(0);
    expect(c.zeroY).toBeCloseTo(170 - 6);
    expect(c.gridlines).toHaveLength(1);
  });

  it("reaches below zero when the balance did, and fills to the zero line", () => {
    const c = balanceChart([{ ts: ts(0), balance: -3e9 }, { ts: ts(1), balance: 6e9 }]);
    expect(c.bottom).toBeLessThan(0);
    expect(c.points[0].y).toBeGreaterThan(c.zeroY);
    expect(c.points[1].y).toBeLessThan(c.zeroY);
    expect(c.area).toContain(`L${c.points[0].x.toFixed(1)},${c.zeroY.toFixed(1)} Z`);
    expect(c.gridlines.map((g) => Math.sign(g.value))).toEqual([1, -1]);
  });

  it("spreads points by time, edge to edge", () => {
    const c = balanceChart([{ ts: ts(0), balance: 1 }, { ts: ts(1), balance: 2 }, { ts: ts(3), balance: 3 }], { width: 600, padX: 0 });
    expect(c.points[0].x).toBe(0);
    expect(c.points[2].x).toBe(600);
  });
});

describe("labels", () => {
  it("names months in UTC", () => {
    expect(tsMonthLabel(Date.UTC(2026, 10, 1))).toBe("Nov 2026");
    expect(tsMonthLabel("junk")).toBe("");
    expect(barMonthShort("2026-01")).toBe("Jan");
    expect(barMonthShort("—")).toBe("—");
  });
});
