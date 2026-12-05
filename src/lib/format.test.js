import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fmtIsk, timeAgo, fmtDate } from "./format.js";

describe("fmtIsk", () => {
  it("compacts magnitudes into k/M/B/T", () => {
    expect(fmtIsk(4_500)).toBe("4.5k");
    expect(fmtIsk(2_500_000)).toBe("2.50M");
    expect(fmtIsk(1_230_000_000)).toBe("1.23B");
    expect(fmtIsk(3_400_000_000_000)).toBe("3.40T");
  });

  it("keeps the sign for negatives", () => {
    expect(fmtIsk(-1_230_000_000)).toBe("-1.23B");
  });

  it("renders null / non-finite as a dash", () => {
    expect(fmtIsk(null)).toBe("—");
    expect(fmtIsk(undefined)).toBe("—");
    expect(fmtIsk(Infinity)).toBe("—");
  });

  it("honors zeroDash for exactly zero", () => {
    expect(fmtIsk(0)).toBe("0");
    expect(fmtIsk(0, { zeroDash: true })).toBe("—");
  });

  it("applies maxFractionDigits to sub-1000 values", () => {
    expect(fmtIsk(12.345, { maxFractionDigits: 2 })).toBe("12.35");
  });
});

describe("timeAgo", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-19T12:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("returns null for falsy input", () => {
    expect(timeAgo(null)).toBeNull();
  });

  it("buckets into just now / minutes / hours / days", () => {
    expect(timeAgo("2026-06-19T11:59:30Z")).toBe("just now");
    expect(timeAgo("2026-06-19T11:45:00Z")).toBe("15m ago");
    expect(timeAgo("2026-06-19T09:00:00Z")).toBe("3h ago");
    expect(timeAgo("2026-06-17T12:00:00Z")).toBe("2d ago");
  });
});

describe("fmtDate", () => {
  it("returns a dash for falsy input", () => {
    expect(fmtDate(null)).toBe("—");
  });

  it("formats a timestamp to a non-empty string", () => {
    expect(typeof fmtDate("2026-06-11T14:32:00Z")).toBe("string");
    expect(fmtDate("2026-06-11T14:32:00Z").length).toBeGreaterThan(0);
  });
});
