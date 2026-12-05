import { describe, it, expect } from "vitest";
import { ringDash, heatIntensity, gangCompare, shiftHeatmap, heatPeak, butterflyRows, bubbleRadius, regionViewBox, killShare } from "./chartGeom.js";

describe("ringDash", () => {
  const r = 10;
  const c = 2 * Math.PI * r;

  it("fills nothing at fraction 0", () => {
    const { dash, circumference } = ringDash(0, r);
    expect(circumference).toBeCloseTo(c);
    expect(dash).toBe(`0.00 ${c.toFixed(2)}`);
  });

  it("fills the whole ring at fraction 1", () => {
    expect(ringDash(1, r).dash).toBe(`${c.toFixed(2)} 0.00`);
  });

  it("fills half at fraction 0.5", () => {
    const half = (c / 2).toFixed(2);
    expect(ringDash(0.5, r).dash).toBe(`${half} ${half}`);
  });

  it("clamps out-of-range and non-finite fractions", () => {
    expect(ringDash(2, r).dash).toBe(`${c.toFixed(2)} 0.00`);
    expect(ringDash(-1, r).dash).toBe(`0.00 ${c.toFixed(2)}`);
    expect(ringDash(NaN, r).dash).toBe(`0.00 ${c.toFixed(2)}`);
    expect(ringDash(undefined, r).dash).toBe(`0.00 ${c.toFixed(2)}`);
  });
});

describe("heatIntensity", () => {
  it("is 0 for empty cells or a zero/absent max", () => {
    expect(heatIntensity(0, 10)).toBe(0);
    expect(heatIntensity(5, 0)).toBe(0);
    expect(heatIntensity(5, undefined)).toBe(0);
  });
  it("scales linearly against the max and caps at 1", () => {
    expect(heatIntensity(5, 10)).toBe(0.5);
    expect(heatIntensity(10, 10)).toBe(1);
    expect(heatIntensity(20, 10)).toBe(1);
  });
});

describe("gangCompare", () => {
  it("scales both bars against the bigger side", () => {
    const { oursPct, theirsPct } = gangCompare(1.7, 4.4);
    expect(theirsPct).toBe(100);
    expect(oursPct).toBeCloseTo((1.7 / 4.4) * 100);
  });

  it("names which side is outnumbered", () => {
    expect(gangCompare(1.7, 4.4).note).toBe("outnumbered 2.6:1");
    expect(gangCompare(6, 2).note).toBe("we outnumber them 3.0:1");
  });

  it("calls a near-tie even rather than claiming an edge", () => {
    expect(gangCompare(3, 3).note).toBe("even numbers");
    expect(gangCompare(3.02, 3).note).toBe("even numbers");
  });

  it("distinguishes an empty window from a one-sided one", () => {
    expect(gangCompare(null, null).note).toBe("no engagements");
    expect(gangCompare(2.5, null).note).toBe("no losses in this window");
    expect(gangCompare(null, 2.5).note).toBe("no kills in this window");
  });

  it("treats zero and non-finite averages as absent, never dividing by them", () => {
    expect(gangCompare(0, 4).note).toBe("no kills in this window");
    expect(gangCompare(NaN, 4).oursPct).toBe(0);
    expect(gangCompare(undefined, undefined).theirsPct).toBe(0);
  });
});

describe("shiftHeatmap", () => {
  const grid = () => Array.from({ length: 7 }, () => new Array(24).fill(0));
  it("moves a cell later and carries past midnight into the next weekday", () => {
    const d = grid();
    d[2][23] = 4; // Tue 23:00 UTC
    const out = shiftHeatmap(d, 2);
    expect(out[3][1]).toBe(4); // Wed 01:00
    expect(out[2][23]).toBe(0);
  });
  it("wraps backwards across the week boundary", () => {
    const d = grid();
    d[0][1] = 3; // Sun 01:00 UTC
    expect(shiftHeatmap(d, -5)[6][20]).toBe(3); // Sat 20:00
  });
  it("preserves the total and leaves UTC untouched at zero offset", () => {
    const d = grid();
    d[1][0] = 2; d[6][23] = 5; d[3][12] = 1;
    const sum = (g) => g.flat().reduce((a, b) => a + b, 0);
    expect(sum(shiftHeatmap(d, 11))).toBe(8);
    expect(shiftHeatmap(d, 0)).toEqual(d);
  });
  it("rounds a half-hour zone and returns an empty grid for bad input", () => {
    const d = grid();
    d[1][10] = 1;
    expect(shiftHeatmap(d, 5.5)[1][16]).toBe(1);
    expect(shiftHeatmap(null, 3).flat().every((v) => v === 0)).toBe(true);
  });
});

describe("heatPeak", () => {
  it("finds the busiest cell", () => {
    const d = Array.from({ length: 7 }, () => new Array(24).fill(0));
    d[2][4] = 9; d[5][5] = 3;
    expect(heatPeak(d)).toEqual({ day: 2, hour: 4, count: 9 });
  });
  it("is null for an empty or malformed grid", () => {
    expect(heatPeak(Array.from({ length: 7 }, () => new Array(24).fill(0)))).toBeNull();
    expect(heatPeak([])).toBeNull();
  });
});

describe("butterflyRows", () => {
  it("pairs both sides on one scale and sorts by combined size", () => {
    const rows = butterflyRows(
      [{ className: "Frigate", count: 10 }, { className: "Capsule", count: 40 }],
      [{ className: "Frigate", count: 20 }, { className: "Cruiser", count: 5 }],
    );
    expect(rows.map((r) => r.className)).toEqual(["Capsule", "Frigate", "Cruiser"]);
    // One shared maximum (40): equal-length bars mean equal counts.
    expect(rows[0]).toMatchObject({ left: 40, right: 0, leftPct: 100, rightPct: 0 });
    expect(rows[1]).toMatchObject({ leftPct: 25, rightPct: 50 });
  });
  it("drops a class with nothing on either side and tolerates no input", () => {
    expect(butterflyRows([{ className: "Shuttle", count: 0 }], [])).toEqual([]);
    expect(butterflyRows(null, undefined)).toEqual([]);
  });
});

describe("region map geometry", () => {
  it("sizes a bubble by area between its bounds", () => {
    expect(bubbleRadius(0, 10)).toBe(0);
    expect(bubbleRadius(10, 10)).toBe(26);
    expect(bubbleRadius(2.5, 10)).toBeCloseTo(7 + 0.5 * 19);
  });
  it("frames the regions fought in, at the panel's aspect, never too tight", () => {
    const one = regionViewBox([{ x: 500, y: 500 }]);
    expect(one.w).toBeGreaterThanOrEqual(360);
    expect(one.w / one.h).toBeCloseTo(1.6);
    expect(one.x + one.w / 2).toBeCloseTo(500);
    const wide = regionViewBox([{ x: 100, y: 500 }, { x: 900, y: 520 }]);
    expect(wide.x).toBeLessThanOrEqual(100 - 90);
    expect(wide.x + wide.w).toBeGreaterThanOrEqual(900 + 90);
    expect(wide.w / wide.h).toBeCloseTo(1.6);
  });
  it("frames the whole box when nothing is placed", () => {
    expect(regionViewBox([{ x: null, y: null }])).toMatchObject({ x: 0, y: 0, w: 1000 });
  });
  it("places a region between all-losses and all-kills, or nowhere", () => {
    expect(killShare(3, 1)).toBe(0.75);
    expect(killShare(0, 4)).toBe(0);
    expect(killShare(0, 0)).toBeNull();
  });
});
