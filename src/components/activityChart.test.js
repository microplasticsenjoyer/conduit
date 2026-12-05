import { describe, it, expect } from "vitest";
import { projectSeries, pointsAttr, tickIndices, bucketLabel, inferBucketMs, bucketNoun, bandLayout, efficiencySeries, gapPath } from "./activityChart.js";

describe("projectSeries", () => {
  it("returns [] for empty / invalid input", () => {
    expect(projectSeries([], { width: 100, height: 20, min: 0, max: 1 })).toEqual([]);
    expect(projectSeries(undefined, { width: 100, height: 20, min: 0, max: 1 })).toEqual([]);
  });

  it("spreads points evenly across the width", () => {
    const pts = projectSeries([0, 1, 2], { width: 100, height: 20, min: 0, max: 2, pad: 0 });
    expect(pts.map((p) => p.x)).toEqual([0, 50, 100]);
  });

  it("flips y so the max value sits highest (smallest y) and min lowest", () => {
    const pts = projectSeries([0, 2], { width: 100, height: 20, min: 0, max: 2, pad: 0 });
    // value 0 → bottom (y=height), value 2 → top (y=0)
    expect(pts[0].y).toBeCloseTo(20);
    expect(pts[1].y).toBeCloseTo(0);
  });

  it("shares the y-domain — the same value maps to the same y across series", () => {
    const opts = { width: 100, height: 20, min: 0, max: 10, pad: 0 };
    const kills = projectSeries([5, 5], opts);
    const losses = projectSeries([9, 5], opts);
    expect(kills[0].y).toBeCloseTo(losses[1].y); // both value 5
  });

  it("centers a single-point series", () => {
    const pts = projectSeries([3], { width: 80, height: 20, min: 0, max: 5, pad: 0 });
    expect(pts).toHaveLength(1);
    expect(pts[0].x).toBe(40);
  });

  it("keeps points inside the padded box", () => {
    const pts = projectSeries([0, 10], { width: 100, height: 20, min: 0, max: 10, pad: 2 });
    expect(pts[0].y).toBeCloseTo(18); // min, padded off the bottom edge
    expect(pts[1].y).toBeCloseTo(2);  // max, padded off the top edge
  });
});

describe("pointsAttr", () => {
  it("formats points as an SVG polyline string", () => {
    expect(pointsAttr([{ x: 0, y: 18 }, { x: 50, y: 2 }])).toBe("0.0,18.0 50.0,2.0");
  });
});

describe("tickIndices", () => {
  it("always includes the first and last point", () => {
    for (const n of [2, 3, 7, 30, 288]) {
      const t = tickIndices(n, 6);
      expect(t[0]).toBe(0);
      expect(t[t.length - 1]).toBe(n - 1);
    }
  });
  it("never returns more ticks than asked for", () => {
    expect(tickIndices(30, 6).length).toBeLessThanOrEqual(6);
    expect(tickIndices(288, 3).length).toBeLessThanOrEqual(3);
  });
  it("returns strictly increasing indices with no duplicates", () => {
    const t = tickIndices(4, 6);
    expect(t).toEqual([...new Set(t)]);
    for (let i = 1; i < t.length; i++) expect(t[i]).toBeGreaterThan(t[i - 1]);
  });
  it("degrades safely", () => {
    expect(tickIndices(1)).toEqual([0]);
    expect(tickIndices(0)).toEqual([]);
    expect(tickIndices(NaN)).toEqual([]);
  });
});

describe("bucketLabel", () => {
  it("shows a clock time for sub-day buckets and a date for day buckets", () => {
    expect(bucketLabel("2026-07-20T18:00:00Z", 3600000)).toBe("18:00");
    expect(bucketLabel("2026-07-20T05:30:00Z", 300000)).toBe("05:30");
    expect(bucketLabel("2026-07-20T00:00:00Z", 86400000)).toBe("20 Jul");
  });
  it("returns an empty string for an unparseable stamp", () => {
    expect(bucketLabel("nonsense", 3600000)).toBe("");
    expect(bucketLabel(undefined, 3600000)).toBe("");
  });
});

describe("inferBucketMs", () => {
  it("derives the bucket width from the first two stamps", () => {
    expect(inferBucketMs([{ t: "2026-07-20T00:00:00Z" }, { t: "2026-07-21T00:00:00Z" }])).toBe(86400000);
    expect(inferBucketMs([{ t: "2026-07-20T00:00:00Z" }, { t: "2026-07-20T01:00:00Z" }])).toBe(3600000);
  });
  it("returns 0 when it cannot tell", () => {
    expect(inferBucketMs([{ t: "2026-07-20T00:00:00Z" }])).toBe(0);
    expect(inferBucketMs([])).toBe(0);
    expect(inferBucketMs(null)).toBe(0);
  });
});

describe("bars + efficiency helpers", () => {
  const DAY = 86400000;
  it("names what a bucket spans", () => {
    expect(bucketNoun(5 * 60000)).toBe("5 min");
    expect(bucketNoun(3600000)).toBe("hour");
    expect(bucketNoun(DAY)).toBe("day");
    expect(bucketNoun(7 * DAY)).toBe("week");
    expect(bucketNoun(31 * DAY)).toBe("month");
    expect(bucketNoun(0)).toBe("bucket");
  });
  it("labels a monthly bucket by month and year", () => {
    expect(bucketLabel("2026-03-01T00:00:00.000Z", 31 * DAY)).toBe("Mar 26");
    expect(bucketLabel("2026-03-09T00:00:00.000Z", 7 * DAY)).toBe("9 Mar");
  });
  it("centers one band per bucket with a gap between bars", () => {
    const { step, bar, centers } = bandLayout(4, 400);
    expect(step).toBe(100);
    expect(bar).toBe(28);                 // capped — four buckets aren't four slabs
    expect(centers).toEqual([50, 150, 250, 350]);
    expect(bandLayout(200, 400).bar).toBe(1); // never thinner than a pixel
    expect(bandLayout(0, 400).centers).toEqual([]);
  });
  it("gives a bucket with no ISK no efficiency at all", () => {
    expect(efficiencySeries([
      { iskDestroyed: 300, iskLost: 100 },
      { iskDestroyed: 0, iskLost: 0 },
      { iskDestroyed: 0, iskLost: 50 },
    ])).toEqual([75, null, 0]);
  });
  it("lifts the pen across a gap instead of interpolating", () => {
    expect(gapPath([{ x: 0, y: 1 }, { x: 10, y: 2 }, null, { x: 30, y: 3 }])).toBe("M0.0,1.0L10.0,2.0M30.0,3.0");
    expect(gapPath([])).toBe("");
  });
});
