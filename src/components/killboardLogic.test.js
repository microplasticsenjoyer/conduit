import { describe, it, expect } from "vitest";
import {
  KB_VIEWS, KB_WINDOWS, KB_DEFAULT_WINDOW, KB_ALL_WINDOW, clampKbWindow, windowLong, periodDelta, iskEfficiency, efficiencyReading,
  sortPilots, iskTier, dayLabel, monthLabel, groupFeedByDay, feedQuery,
} from "./killboardLogic.js";
import { CORPSTATS_WINDOWS, CORPSTATS_DEFAULT_WINDOW, CORPSTATS_ALL_WINDOW } from "../../functions/api/pvp/_corpstats.js";

describe("window set (mirror of the server's)", () => {
  // The server clamps a window it doesn't know back to 7 days, so a client
  // option missing from CORPSTATS_WINDOWS would show 7-day data under its label.
  it("matches CORPSTATS_WINDOWS exactly", () => {
    expect(KB_WINDOWS.map((w) => w.v)).toEqual(CORPSTATS_WINDOWS);
    expect(KB_DEFAULT_WINDOW).toBe(CORPSTATS_DEFAULT_WINDOW);
    expect(KB_ALL_WINDOW).toBe(CORPSTATS_ALL_WINDOW);
  });
  it("clamps anything else to the default", () => {
    expect(clampKbWindow(2592000)).toBe(2592000);
    expect(clampKbWindow("7776000")).toBe(7776000);
    expect(clampKbWindow(undefined)).toBe(KB_DEFAULT_WINDOW);
    expect(clampKbWindow(123)).toBe(KB_DEFAULT_WINDOW);
  });
  it("names a window for the 'vs previous …' caption", () => {
    expect(windowLong(2592000)).toBe("30 days");
    expect(windowLong(1)).toBe("");
  });
});

describe("periodDelta", () => {
  it("grades a rise by what the figure means", () => {
    expect(periodDelta(90, 60)).toEqual({ diff: 30, pct: 50, dir: "up", tone: "good" });
    expect(periodDelta(90, 60, { goodWhenUp: false })).toMatchObject({ dir: "up", tone: "bad" });
    expect(periodDelta(40, 80, { goodWhenUp: false })).toMatchObject({ dir: "down", tone: "good", pct: -50 });
  });
  it("has no percentage against a zero base", () => {
    expect(periodDelta(5, 0)).toEqual({ diff: 5, pct: null, dir: "up", tone: "good" });
  });
  it("is flat, not good or bad, when nothing changed", () => {
    expect(periodDelta(7, 7)).toMatchObject({ dir: "flat", tone: "flat" });
  });
  it("is null when either side is unknown — never a +0", () => {
    expect(periodDelta(5, null)).toBeNull();
    expect(periodDelta(5, undefined)).toBeNull();
    expect(periodDelta(null, 5)).toBeNull();
  });
});

describe("iskEfficiency", () => {
  it("is destroyed over the total", () => {
    expect(iskEfficiency(300, 100)).toBe(75);
    expect(iskEfficiency(0, 100)).toBe(0);
  });
  it("is null with nothing on either side", () => {
    expect(iskEfficiency(0, 0)).toBeNull();
    expect(iskEfficiency(null, undefined)).toBeNull();
  });
});

describe("sortPilots", () => {
  const rows = [
    { characterName: "Bravo", kills: 5, losses: 1, iskDestroyed: 100, iskLost: 100 },
    { characterName: "Alpha", kills: 9, losses: 0, iskDestroyed: 0, iskLost: 0 },
    { characterName: "Charlie", kills: 5, losses: 4, iskDestroyed: 300, iskLost: 100 },
  ];
  const names = (key, dir) => sortPilots(rows, key, dir).map((r) => r.characterName);
  it("sorts a numeric column both ways", () => {
    expect(names("kills", "desc")).toEqual(["Alpha", "Bravo", "Charlie"]);
    expect(names("losses", "asc")).toEqual(["Alpha", "Bravo", "Charlie"]);
  });
  it("sorts names alphabetically", () => {
    expect(names("characterName", "asc")).toEqual(["Alpha", "Bravo", "Charlie"]);
    expect(names("characterName", "desc")).toEqual(["Charlie", "Bravo", "Alpha"]);
  });
  it("puts an unknown efficiency last in BOTH directions", () => {
    expect(names("efficiency", "desc")).toEqual(["Charlie", "Bravo", "Alpha"]);
    expect(names("efficiency", "asc")).toEqual(["Bravo", "Charlie", "Alpha"]);
  });
  it("does not mutate its input and tolerates none", () => {
    names("kills", "asc");
    expect(rows[0].characterName).toBe("Bravo");
    expect(sortPilots(null, "kills")).toEqual([]);
  });
});

describe("iskTier", () => {
  it("steps at a quarter billion and a billion", () => {
    expect(iskTier(1e6)).toBe("base");
    expect(iskTier(2.5e8)).toBe("mid");
    expect(iskTier(999999999)).toBe("mid");
    expect(iskTier(1e9)).toBe("big");
    expect(iskTier(null)).toBe("base");
  });
});

describe("labels", () => {
  const now = Date.parse("2026-11-15T00:00:00Z");
  it("names a day, adding the year only when it isn't this one", () => {
    expect(dayLabel("2026-11-14", now)).toBe("Sat 14 Nov");
    expect(dayLabel("2025-08-08", now)).toBe("Fri 8 Aug 2025");
    expect(dayLabel("unknown", now)).toBe("unknown");
  });
  it("names a month", () => {
    expect(monthLabel("2026-03")).toBe("Mar 2026");
  });
});

describe("groupFeedByDay", () => {
  const rows = [
    { killmailId: 1, time: "2026-11-14T22:00:00Z", isLoss: false, totalValue: 100 },
    { killmailId: 2, time: "2026-11-14T03:00:00Z", isLoss: true, totalValue: 40 },
    { killmailId: 3, time: "2026-11-13T23:59:00Z", isLoss: false, totalValue: 7 },
  ];
  it("groups by UTC day with a per-day tally", () => {
    const g = groupFeedByDay(rows);
    expect(g.map((x) => x.day)).toEqual(["2026-11-14", "2026-11-13"]);
    expect(g[0]).toMatchObject({ kills: 1, losses: 1, iskDestroyed: 100, iskLost: 40, partial: false });
    expect(g[1].rows).toHaveLength(1);
  });
  it("marks only the last day partial while more pages remain", () => {
    const g = groupFeedByDay(rows, true);
    expect(g.map((x) => x.partial)).toEqual([false, true]);
  });
  it("returns nothing for nothing", () => {
    expect(groupFeedByDay([], true)).toEqual([]);
    expect(groupFeedByDay(null)).toEqual([]);
  });
});

describe("feedQuery", () => {
  it("builds every filter into one query string", () => {
    const q = new URLSearchParams(feedQuery({
      filter: "kills", shipClass: "Cruiser", solo: true,
      system: { id: 30000142 }, ship: { id: 587 }, pilot: { id: 42 },
    }, 3));
    expect(Object.fromEntries(q)).toEqual({ filter: "kills", page: "3", shipClass: "Cruiser", solo: "1", system: "30000142", ship: "587", pilot: "42" });
  });
  // The bug this replaced: "Load more" passed (filter, class, page) to a
  // (filter, class, solo, page) function — page 2 became solo=1&page=undefined.
  it("keeps the page and the solo flag in their own parameters", () => {
    const q = new URLSearchParams(feedQuery({ filter: "all", solo: false }, 2));
    expect(q.get("page")).toBe("2");
    expect(q.has("solo")).toBe(false);
  });
  it("defaults to the unfiltered first page", () => {
    expect(feedQuery(undefined)).toBe("filter=all&page=0");
  });
});

describe("KB_VIEWS", () => {
  it("orders the bar Overview, Lookup, Feed, Records", () => {
    expect(KB_VIEWS.map((v) => v.label)).toEqual(["Overview", "Lookup", "Feed", "Records"]);
  });
});

describe("efficiencyReading", () => {
  it("is green at or above break-even and red below it", () => {
    expect(efficiencyReading({ kills: 5, losses: 1, efficiency: 78.4 })).toMatchObject({ color: "var(--sell)", sub: "above break-even", fraction: 0.784 });
    expect(efficiencyReading({ kills: 5, losses: 5, efficiency: 50 }).color).toBe("var(--sell)");
    expect(efficiencyReading({ kills: 1, losses: 5, efficiency: 31 })).toMatchObject({ color: "var(--danger)", sub: "below break-even" });
  });
  it("is gray, never green, when there is no reading", () => {
    expect(efficiencyReading({ kills: 0, losses: 0, efficiency: null })).toMatchObject({ color: "var(--text-faint)", sub: "no engagements", fraction: 0 });
    expect(efficiencyReading({ kills: 2, losses: 0, efficiency: null })).toMatchObject({ color: "var(--text-faint)", sub: "no ISK either way" });
    expect(efficiencyReading(null).color).toBe("var(--text-faint)");
  });
});
