import { describe, it, expect } from "vitest";
import {
  facKey,
  factionName,
  summarizeHoldings,
  empireAdvantage,
  FACTION_KEY,
} from "./warzoneFactions.js";

describe("facKey", () => {
  it("maps every militia faction to its own CSS suffix", () => {
    expect(facKey(500001)).toBe("cal");
    expect(facKey(500002)).toBe("min");
    expect(facKey(500003)).toBe("ama");
    expect(facKey(500004)).toBe("gal");
  });

  it("gives every militia faction a distinct key", () => {
    const keys = Object.values(FACTION_KEY);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("falls back to neutral for pirates, nulls and junk", () => {
    for (const id of [500010, 500011, null, undefined, 0, "nope", {}]) {
      expect(facKey(id)).toBe("neutral");
    }
  });

  it("tolerates a stringified faction id (plain object lookup)", () => {
    expect(facKey("500002")).toBe("min");
  });
});

describe("factionName", () => {
  it("names the known factions", () => {
    expect(factionName(500004)).toBe("Gallente");
    expect(factionName(500010)).toBe("Guristas");
  });

  it("labels an unknown id and dashes an absent one", () => {
    expect(factionName(500099)).toBe("Faction 500099");
    expect(factionName(null)).toBe("—");
    expect(factionName(0)).toBe("—");
  });
});

describe("summarizeHoldings", () => {
  const CAL = 500001;
  const GAL = 500004;

  it("counts systems held per faction, in the pair's order", () => {
    const systems = [
      { live: { occupierFactionId: CAL, contested: "Uncontested" } },
      { live: { occupierFactionId: CAL, contested: "Contested" } },
      { live: { occupierFactionId: GAL, contested: "Contested" } },
    ];
    expect(summarizeHoldings(systems, [CAL, GAL])).toEqual({
      held: [{ factionId: CAL, count: 2 }, { factionId: GAL, count: 1 }],
      contested: 2,
    });
  });

  it("respects the given faction order", () => {
    const systems = [{ live: { occupierFactionId: GAL, contested: "Uncontested" } }];
    expect(summarizeHoldings(systems, [GAL, CAL]).held[0].factionId).toBe(GAL);
  });

  it("ignores systems with no live data and occupiers outside the pair", () => {
    const systems = [
      { live: null },
      {},
      { live: { occupierFactionId: 500003, contested: "Contested" } }, // other warzone
    ];
    // The stray Amarr row still counts as contested — the contested tally is
    // about the map, not about who holds it.
    expect(summarizeHoldings(systems, [CAL, GAL])).toEqual({
      held: [{ factionId: CAL, count: 0 }, { factionId: GAL, count: 0 }],
      contested: 1,
    });
  });

  it("returns null for bad input", () => {
    expect(summarizeHoldings(null, [CAL, GAL])).toBeNull();
    expect(summarizeHoldings([], null)).toBeNull();
  });
});

describe("empireAdvantage", () => {
  it("keeps only the zone's two empires", () => {
    const advantage = [
      { factionID: 500001, totalAmount: 3 },
      { factionID: 500004, totalAmount: 1 },
      { factionID: 500010, totalAmount: 0 }, // Guristas — the feed carries these
    ];
    expect(empireAdvantage(advantage, [500001, 500004])).toEqual([
      { factionID: 500001, totalAmount: 3 },
      { factionID: 500004, totalAmount: 1 },
    ]);
  });

  it("returns an empty array for missing or malformed input", () => {
    expect(empireAdvantage(null, [500001, 500004])).toEqual([]);
    expect(empireAdvantage([{}, null], [500001, 500004])).toEqual([]);
    expect(empireAdvantage([{ factionID: 500001 }], null)).toEqual([]);
  });
});
