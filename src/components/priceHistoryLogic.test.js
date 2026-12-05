import { describe, it, expect } from "vitest";
import {
  dayMs, normalizeHistory, movingAverage, windowDays, windowEnd, historyStats, historyChart, pointIndexAt, dayLabel, fmtUnits,
} from "./priceHistoryLogic.js";

const DAY = 86_400_000;
const day = (i) => new Date(Date.UTC(2026, 0, 1) + i * DAY).toISOString().slice(0, 10);
const row = (i, average, volume = 10) => ({ date: day(i), average, highest: average * 1.1, lowest: average * 0.9, volume, order_count: 3 });

describe("normalizeHistory", () => {
  it("sorts, dedupes by date and drops rows without a real average", () => {
    const d = normalizeHistory([row(2, 30), row(0, 10), row(1, 0), { date: "bad", average: 5 }, row(0, 11)]);
    expect(d.map((x) => x.date)).toEqual([day(0), day(2)]);
    expect(d[0].avg).toBe(11);
  });
  it("handles a non-array answer", () => {
    expect(normalizeHistory(null)).toEqual([]);
    expect(normalizeHistory({ error: "x" })).toEqual([]);
  });
  it("parses dates as UTC midnight", () => {
    expect(dayMs("2026-01-02")).toBe(Date.UTC(2026, 0, 2));
    expect(dayMs("nope")).toBeNull();
  });
});

describe("movingAverage", () => {
  it("is null until a whole window of history exists", () => {
    const d = normalizeHistory([0, 1, 2, 3, 4].map((i) => row(i, 100)));
    const ma = movingAverage(d, 3);
    expect(ma[d[0].t]).toBeNull();
    expect(ma[d[1].t]).toBeNull();
    expect(ma[d[2].t]).toBe(100);
  });
  it("windows calendar days, not rows, and weights by volume", () => {
    // Day 0 and day 10 trade; with a 5-day window day 10 sees only itself.
    const d = normalizeHistory([row(0, 100, 1), row(8, 200, 1), row(10, 400, 3)]);
    const ma = movingAverage(d, 5);
    expect(ma[d[2].t]).toBe((200 * 1 + 400 * 3) / 4);
  });
  it("falls back to a plain mean when the window traded 0 units", () => {
    const d = normalizeHistory([row(0, 100, 0), row(1, 300, 0)]);
    expect(movingAverage(d, 2)[d[1].t]).toBe(200);
  });
});

// "Now" is the day after the newest row, so windows end on that row.
const nowAfter = (i) => Date.UTC(2026, 0, 1) + (i + 1) * DAY + 3_600_000;

describe("historyStats", () => {
  const d = normalizeHistory(Array.from({ length: 40 }, (_, i) => row(i, 100 + i, i % 2 ? 0 : 20)));
  const now = nowAfter(39);
  it("anchors the window on the newest day", () => {
    expect(windowDays(d, 10, now).map((x) => x.date)[0]).toBe(day(30));
  });
  it("reports change, range, percentile and calendar-day volume", () => {
    const s = historyStats(d, 10, now);
    expect(s.latest.avg).toBe(139);
    expect(s.changePct).toBeCloseTo(((139 - 130) / 130) * 100);
    expect(s.low).toBe(130);
    expect(s.high).toBe(139);
    expect(s.percentile).toBe(100);
    expect(s.avgDailyVolume).toBe(100 / 10);
  });
  it("divides volume by the history's span when it is shorter than the range", () => {
    const short = normalizeHistory([row(0, 10, 30), row(2, 10, 30)]);
    expect(historyStats(short, 90, nowAfter(2)).avgDailyVolume).toBe(20);
  });
  it("leaves change and percentile null with too few days", () => {
    const one = historyStats(normalizeHistory([row(0, 50)]), 30, nowAfter(0));
    expect(one.changePct).toBeNull();
    expect(one.percentile).toBeNull();
    expect(historyStats([], 30)).toBeNull();
  });
  it("puts a flat price mid-range", () => {
    const flat = normalizeHistory([0, 1, 2, 3].map((i) => row(i, 7)));
    expect(historyStats(flat, 30, nowAfter(3)).percentile).toBe(50);
  });
  it("ends windows yesterday, not on the last trade, so a stalled item shows nothing current", () => {
    // Traded Jan 1–30, then nothing; it is now Jun 1.
    const stalled = normalizeHistory(Array.from({ length: 30 }, (_, i) => row(i, 100 + i, 500)));
    const june = Date.UTC(2026, 5, 1, 12);
    expect(windowEnd(stalled, june)).toBe(Date.UTC(2026, 4, 31));
    expect(historyStats(stalled, 30, june)).toBeNull();
    expect(historyChart(stalled, {}, 30, { now: june })).toBeNull();
    // A year back still reaches it, with volume spread over the real calendar span.
    const y = historyStats(stalled, 365, june);
    expect(y.tradedDays).toBe(30);
    expect(y.avgDailyVolume).toBeCloseTo((30 * 500) / 151);
  });
  it("never ends a window before the newest row", () => {
    expect(windowEnd(normalizeHistory([row(5, 1)]), Date.UTC(2026, 0, 2))).toBe(Date.UTC(2026, 0, 6));
  });
});

describe("historyChart", () => {
  it("needs two days", () => {
    expect(historyChart(normalizeHistory([row(0, 1)]), {}, 30, { now: nowAfter(0) })).toBeNull();
  });
  it("places points on calendar time and breaks the average line where it's unknown", () => {
    const d = normalizeHistory([row(0, 100), row(1, 100), row(29, 200)]);
    const c = historyChart(d, movingAverage(d, 30), 30, { now: nowAfter(29) });
    expect(c.points[0].x).toBeCloseTo(6);
    expect(c.points[2].x).toBeCloseTo(594);
    expect(c.points[1].x).toBeCloseTo(6 + (588 / 29));
    expect(c.maLine).toMatch(/^M/);
    expect(c.maLine.match(/M/g)).toHaveLength(1);
    expect(c.line.match(/L/g)).toHaveLength(2);
    expect(c.bars).toHaveLength(3);
    expect(c.volTop).toBeGreaterThanOrEqual(10);
    expect(pointIndexAt(c, 590)).toBe(2);
  });
  it("keeps a flat series off the edges", () => {
    const d = normalizeHistory([row(0, 100), row(1, 100)]);
    const c = historyChart(d, {}, 30, { now: nowAfter(1) });
    expect(c.points[0].y).toBeGreaterThan(0);
    expect(c.points[0].y).toBeLessThan(c.priceHeight);
  });
});

describe("labels", () => {
  it("formats days and units", () => {
    expect(dayLabel(Date.UTC(2026, 10, 17))).toBe("Nov 17, 2026");
    expect(fmtUnits(1234)).toBe("1,234");
    expect(fmtUnits(12_345)).toBe("12.3k");
    expect(fmtUnits(4_560_000)).toBe("4.56M");
    expect(fmtUnits(null)).toBe("—");
    expect(fmtUnits(0.03)).toBe("<1");
    expect(fmtUnits(0)).toBe("0");
  });
});
