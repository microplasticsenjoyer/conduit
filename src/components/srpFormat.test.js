import { describe, it, expect } from "vitest";
import { fmtMonth, fmtMonthShort, fmtFleetWhen, fmtKillDate, fmtDay } from "./srpFormat.js";

describe("fmtMonth / fmtMonthShort", () => {
  it("names a YYYY-MM month in UTC", () => {
    expect(fmtMonth("2026-09")).toBe("September 2026");
    expect(fmtMonthShort("2026-09")).toBe("Sep");
    expect(fmtMonthShort("2026-01", { year: true })).toBe("Jan '26");
  });
  it("says — for no month", () => {
    expect(fmtMonth(null)).toBe("—");
    expect(fmtMonthShort("")).toBe("—");
  });
});

describe("fmtFleetWhen", () => {
  it("prints a month fleet as its month, not a midnight timestamp", () => {
    expect(fmtFleetWhen({ fleetDate: "2026-09-01T00:00:00Z", coversMonth: true })).toBe("September 2026");
  });
  it("prints an op fleet as a moment with a timezone", () => {
    expect(fmtFleetWhen({ fleetDate: "2026-09-15T20:00:00Z", coversMonth: false })).toMatch(/2026/);
  });
  it("says — with no date", () => {
    expect(fmtFleetWhen({})).toBe("—");
    expect(fmtFleetWhen(null)).toBe("—");
  });
});

describe("fmtKillDate / fmtDay", () => {
  it("formats a time compactly and a day alone", () => {
    expect(fmtKillDate("2026-05-14T14:32:00Z")).toMatch(/May 1[45]/);
    expect(fmtDay("2026-05-14T12:00:00Z")).toMatch(/^May 1[45]$/);
  });
  it("is — / null for a missing or broken time, never a fake date", () => {
    expect(fmtKillDate(null)).toBe("—");
    expect(fmtKillDate("nope")).toBe("—");
    expect(fmtDay(null)).toBeNull();
    expect(fmtDay("nope")).toBeNull();
  });
});
