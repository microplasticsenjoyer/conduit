import { describe, it, expect } from "vitest";
import { mergeRecent, pendingSet } from "./pvpNearby.js";

const summary = (isk) => ({
  recentKills: 2, iskDestroyed: isk, soloKills: 1, gangKills: 1,
  capKills: 0, superKills: 0, composition: null,
});

const phaseOne = () => ({
  home: { id: 1 },
  systems: [
    { id: 1, name: "A", recent: null },
    { id: 2, name: "B", recent: null },
    { id: 3, name: "C", recent: summary(5) }, // already fresh in cache
  ],
  partial: false,
  enrichIds: [1, 2],
  generatedAt: "2026-08-23T10:00:00.000Z",
});

describe("mergeRecent", () => {
  it("folds phase two's summaries into the matching rows", () => {
    const merged = mergeRecent(phaseOne(), {
      recent: { 1: summary(100), 2: summary(200) },
      partial: false,
      generatedAt: "2026-08-23T10:00:09.000Z",
    });
    expect(merged.systems.map((s) => s.recent?.iskDestroyed)).toEqual([100, 200, 5]);
    expect(merged.generatedAt).toBe("2026-08-23T10:00:09.000Z");
  });

  it("keeps a row phase two didn't report on", () => {
    // System 3 came from cache in phase one; phase two never fetches it, so
    // overwriting it with null would blank data we already had.
    const merged = mergeRecent(phaseOne(), { recent: { 1: summary(100) }, partial: false });
    expect(merged.systems[2].recent).toEqual(summary(5));
    expect(merged.systems[1].recent).toBeNull();
  });

  it("returns a new top-level object but reuses untouched rows", () => {
    const prev = phaseOne();
    const merged = mergeRecent(prev, { recent: { 1: summary(100) }, partial: false });
    expect(merged).not.toBe(prev);
    expect(merged.systems[0]).not.toBe(prev.systems[0]); // changed
    expect(merged.systems[2]).toBe(prev.systems[2]);     // untouched
  });

  it("carries phase two's partial flag through", () => {
    const merged = mergeRecent(phaseOne(), { recent: {}, partial: true });
    expect(merged.partial).toBe(true);
  });

  it("clears a stale partial flag when phase two comes back complete", () => {
    const prev = { ...phaseOne(), partial: true };
    expect(mergeRecent(prev, { recent: { 1: summary(1) }, partial: false }).partial).toBe(false);
  });

  it("keeps phase one's timestamp when the response carries none", () => {
    const merged = mergeRecent(phaseOne(), { recent: {} });
    expect(merged.generatedAt).toBe("2026-08-23T10:00:00.000Z");
  });

  it("survives a missing or malformed response rather than dropping the table", () => {
    expect(mergeRecent(phaseOne(), {}).systems).toHaveLength(3);
    expect(mergeRecent(phaseOne(), null).systems).toHaveLength(3);
  });

  it("passes through when there is no previous scan", () => {
    expect(mergeRecent(null, { recent: {} })).toBeNull();
    expect(mergeRecent({}, { recent: {} })).toEqual({});
  });
});

describe("pendingSet", () => {
  it("is the enrich set while phase two is in flight", () => {
    expect([...pendingSet(phaseOne(), true)]).toEqual([1, 2]);
  });

  it("is empty once the scan settles, so a real dash never looks like loading", () => {
    expect(pendingSet(phaseOne(), false).size).toBe(0);
  });

  it("is empty before any scan", () => {
    expect(pendingSet(null, true).size).toBe(0);
    expect(pendingSet({}, true).size).toBe(0);
  });
});
