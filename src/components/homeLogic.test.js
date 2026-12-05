import { describe, it, expect } from "vitest";
import {
  readDoctrineSnapshot, doctrineStockSummary, needsYou, warzoneSummary,
  latestKills, latestTopics, snapshotAgeHours, HOME_WARZONES, NEEDS_MAX, freshStock,
  topPilotsSummary, weekHighlights, HOME_TOP_PILOTS,
} from "./homeLogic.js";

function storageOf(obj) {
  return { getItem: (k) => (k in obj ? obj[k] : null) };
}

describe("readDoctrineSnapshot", () => {
  it("returns null contracts when Doctrines has never read them here", () => {
    expect(readDoctrineSnapshot(storageOf({}))).toEqual({ contracts: null, at: null });
  });

  it("reads the list and its timestamp", () => {
    const s = storageOf({ "conduit:inventory:contracts": JSON.stringify([{ title: "A - B" }]), "conduit:inventory:lastRefreshed": "1700000000000" });
    expect(readDoctrineSnapshot(s)).toEqual({ contracts: [{ title: "A - B" }], at: 1700000000000 });
  });

  it("treats a corrupt or throwing store as no snapshot, not as an empty one", () => {
    expect(readDoctrineSnapshot(storageOf({ "conduit:inventory:contracts": "{nope" })).contracts).toBeNull();
    expect(readDoctrineSnapshot(storageOf({ "conduit:inventory:contracts": "{}" })).contracts).toBeNull();
    expect(readDoctrineSnapshot({ getItem() { throw new Error("blocked"); } }).contracts).toBeNull();
    expect(readDoctrineSnapshot(null).contracts).toBeNull();
  });
});

describe("doctrineStockSummary", () => {
  const entries = [
    { id: 1, doctrine: "HAWKS", name: "Hawk", target: 4 },
    { id: 2, doctrine: "HAWKS", name: "Logi", target: 2 },
    { id: 3, doctrine: "HAWKS", name: "Scout", target: 1 },
    { id: 4, doctrine: "REF", name: "Reference only", target: 0 },
  ];
  const contracts = [
    { title: "HAWKS - Hawk" }, { title: "hawks -  hawk" },
    { title: "HAWKS - Logi" }, { title: "HAWKS - Logi" },
    { title: "Something else" },
  ];

  it("is null — not an all-clear — when either side is unknown", () => {
    expect(doctrineStockSummary(null, contracts)).toBeNull();
    expect(doctrineStockSummary(entries, null)).toBeNull();
  });

  it("counts by normalized title and leaves reference fits out", () => {
    const s = doctrineStockSummary(entries, contracts);
    expect(s).toMatchObject({ tracked: 3, inStock: 1, low: 1, needed: 1 });
  });

  it("lists what is short, biggest gap first", () => {
    const s = doctrineStockSummary(entries, contracts);
    expect(s.short.map((r) => [r.name, r.have, r.target])).toEqual([["Hawk", 2, 4], ["Scout", 0, 1]]);
  });

  it("reads an empty contract list as nothing in stock (a real reading)", () => {
    expect(doctrineStockSummary(entries, [])).toMatchObject({ tracked: 3, inStock: 0, needed: 3 });
  });
});

describe("needsYou", () => {
  it("says nothing is known when no source answered", () => {
    expect(needsYou({})).toMatchObject({ items: [], known: false, more: 0 });
    expect(needsYou()).toMatchObject({ items: [], known: false, more: 0 });
  });

  it("is a known all-clear when sources answered with nothing waiting", () => {
    expect(needsYou({ mine: { pending: 0, totalOutstanding: 0 }, fleets: [] })).toEqual({ items: [], known: true, more: 0, unread: [] });
  });

  it("lists the member's own claims and payout", () => {
    const { items } = needsYou({ mine: { pending: 2, totalOutstanding: 150e6 } });
    expect(items.map((i) => i.key)).toEqual(["srp-pending", "srp-payout"]);
    expect(items[0].text).toBe("2 of your claims are in review");
    expect(items[1].amount).toBe(150e6);
    expect(items[0].params).toEqual({ view: "mine" });
  });

  it("points a reviewer at the fleet with the most waiting", () => {
    const fleets = [
      { id: "a", slug: "op-a", fleetName: "Op A", status: "open", pendingCount: 1 },
      { id: "b", slug: "op-b", fleetName: "Op B", status: "open", pendingCount: 3 },
      { id: "c", fleetName: "Closed", status: "closed", pendingCount: 9 },
    ];
    const { items } = needsYou({ fleets });
    expect(items).toHaveLength(1);
    expect(items[0].text).toBe("4 claims awaiting a decision across 2 fleets");
    expect(items[0].params).toEqual({ fleet: "op-b" });
  });

  it("flags fits with nothing on contract, and only when stock is known", () => {
    expect(needsYou({ stock: { needed: 1 } }).items[0].text).toBe("1 fit has nothing on contract");
    expect(needsYou({ stock: { needed: 0 } }).items).toEqual([]);
    expect(needsYou({ stock: null }).known).toBe(false);
  });
});

describe("needsYou stays small", () => {
  const everything = {
    mine: { pending: 2, totalOutstanding: 5e6 },
    fleets: [{ id: "a", fleetName: "Op", status: "open", pendingCount: 1 }],
    stock: { needed: 37 },
  };

  it("gives one line per source, however many items are behind it", () => {
    const { items } = needsYou({ stock: { needed: 37 } });
    expect(items).toHaveLength(1);
    expect(items[0].text).toBe("37 fits have nothing on contract");
  });

  it("never returns more than the cap", () => {
    expect(needsYou(everything).items.length).toBeLessThanOrEqual(NEEDS_MAX);
    expect(needsYou(everything).more).toBe(0);
  });

  it("drops corp-wide lines first when capped, and counts what it dropped", () => {
    const r = needsYou(everything, 2);
    expect(r.items.map((i) => i.key)).toEqual(["srp-pending", "srp-payout"]);
    expect(r.more).toBe(2);
    expect(r.known).toBe(true);
    expect(needsYou(everything, 3).items.map((i) => i.key)).not.toContain("stock");
  });
});

describe("HOME_WARZONES", () => {
  it("lists both warzones, Amarr / Minmatar first", () => {
    expect(HOME_WARZONES.map((z) => z.key)).toEqual(["amarr-minmatar", "caldari-gallente"]);
  });
});

describe("warzoneSummary", () => {
  it("names the sides of the Caldari / Gallente zone", () => {
    const s = warzoneSummary({
      warzone: "caldari-gallente", warzoneLabel: "Caldari / Gallente", factions: [500001, 500004],
      systems: [{ live: { occupierFactionId: 500004, contested: "Uncontested" } }, { live: { occupierFactionId: 500001, contested: "Contested" } }],
    });
    expect(s.held.map((h) => h.name)).toEqual(["Caldari", "Gallente"]);
    expect(s.label).toBe("Caldari / Gallente");
  });

  const map = {
    warzone: "amarr-minmatar",
    warzoneLabel: "Amarr / Minmatar",
    factions: [500003, 500002],
    systems: [
      { live: { occupierFactionId: 500003, contested: "Contested", insurgency: null } },
      { live: { occupierFactionId: 500002, contested: "Uncontested", insurgency: { campaignId: 1 } } },
      { live: { occupierFactionId: 500002, contested: "Contested", insurgency: null } },
      { live: null },
    ],
  };

  it("counts holdings, contested systems and insurgencies", () => {
    const s = warzoneSummary(map);
    expect(s.held.map((h) => [h.name, h.count])).toEqual([["Amarr", 1], ["Minmatar", 2]]);
    expect(s.contested).toBe(2);
    expect(s.insurgency).toBe(1);
    expect(s.held[1].share).toBeCloseTo(2 / 3);
  });

  it("tags each side with its faction key, for the faction-colored bar", () => {
    expect(warzoneSummary(map).held.map((h) => h.fac)).toEqual(["ama", "min"]);
  });

  it("is null when there is no payload or no live reading at all", () => {
    expect(warzoneSummary(null)).toBeNull();
    expect(warzoneSummary({ factions: [1, 2], systems: [{ live: null }] })).toBeNull();
  });
});

describe("list slicers", () => {
  it("return null for an unread payload and a slice otherwise", () => {
    expect(latestKills(null)).toBeNull();
    expect(latestKills({ kills: [1, 2, 3, 4, 5, 6] })).toEqual([1, 2, 3, 4, 5]);
    expect(latestTopics(undefined)).toBeNull();
    expect(latestTopics({ topics: [1, 2, 3, 4] })).toEqual([1, 2, 3]);
    expect(latestTopics({ topics: [] })).toEqual([]);
  });
});

describe("snapshotAgeHours", () => {
  it("is null without a timestamp and hours otherwise", () => {
    expect(snapshotAgeHours(null)).toBeNull();
    expect(snapshotAgeHours(1000, 1000 + 2 * 3_600_000)).toBe(2);
  });
});

// Mirror: Home names the warzones by the server's own `?wz=` keys.
import { WARZONES } from "../../functions/api/warzone/_warzones.js";
describe("HOME_WARZONES mirrors the server's warzones", () => {
  it("uses exactly the server's keys and labels", () => {
    expect(HOME_WARZONES.map((z) => z.key).sort()).toEqual(Object.keys(WARZONES).sort());
    for (const z of HOME_WARZONES) expect(z.label).toBe(WARZONES[z.key].label);
  });
});

describe("needsYou never turns a failed read into an all-clear", () => {
  it("names the personal source that didn't answer", () => {
    // The review queue answered empty; the member's own claims could not be read.
    const r = needsYou({ mine: undefined, fleets: [], stock: null });
    expect(r.items).toEqual([]);
    expect(r.unread).toEqual(["your SRP claims"]);
    expect(needsYou({ mine: { pending: 0 }, fleets: undefined }).unread).toEqual(["the SRP review queue"]);
    expect(needsYou({ stock: { needed: 0 } }).unread).toHaveLength(2);
  });

  it("does not hold the all-clear hostage to a missing doctrine snapshot", () => {
    expect(needsYou({ mine: { pending: 0, totalOutstanding: 0 }, fleets: [], stock: null }).unread).toEqual([]);
  });

  it("still lists what it has alongside what it couldn't read", () => {
    const r = needsYou({ mine: undefined, fleets: [{ id: "a", fleetName: "Op", status: "open", pendingCount: 2 }] });
    expect(r.items).toHaveLength(1);
    expect(r.unread).toEqual(["your SRP claims"]);
  });
});

describe("freshStock", () => {
  it("lets a recent snapshot speak and silences an old or undated one", () => {
    const stock = { needed: 3 };
    expect(freshStock(stock, 2)).toBe(stock);
    expect(freshStock(stock, 24)).toBe(stock);
    expect(freshStock(stock, 34 * 24)).toBeNull();
    expect(freshStock(stock, null)).toBeNull();
    expect(freshStock(null, 1)).toBeNull();
  });
});

describe("topPilotsSummary", () => {
  it("is null when the stats were not read", () => {
    expect(topPilotsSummary(undefined)).toBeNull();
    expect(topPilotsSummary({})).toBeNull();
  });
  it("keeps the server's order, caps the list and drops pilots with no kills", () => {
    const topPilots = Array.from({ length: 8 }, (_, i) => ({ characterId: i + 1, characterName: `P${i}`, kills: 8 - i }));
    topPilots.push({ characterId: 99, characterName: "Zero", kills: 0 });
    const out = topPilotsSummary({ topPilots });
    expect(out).toHaveLength(HOME_TOP_PILOTS);
    expect(out[0].characterId).toBe(1);
    expect(topPilotsSummary({ topPilots: [{ characterId: 1, kills: 0 }] })).toEqual([]);
  });
});

describe("weekHighlights", () => {
  it("is null when unread", () => {
    expect(weekHighlights(undefined)).toBeNull();
  });
  it("picks the top kill and worst loss, each on its own", () => {
    expect(weekHighlights({ topKills: [{ killId: 1, iskValue: 9 }], topLosses: [] })).toEqual({ kill: { killId: 1, iskValue: 9 }, loss: null });
    expect(weekHighlights({ topKills: [], topLosses: [{ killId: 2 }] })).toEqual({ kill: null, loss: { killId: 2 } });
  });
  it("falls back to the old single topLoss and skips cards with no kill id", () => {
    expect(weekHighlights({ topKills: [{ killId: null }], topLoss: { killId: 3 } })).toEqual({ kill: null, loss: { killId: 3 } });
  });
});

// ── 0.161.0: status strip + warzone change ─────────────────────────────────
import { occupationChange, greetingFor, msUntilDowntime, fmtCountdown, fmtPlayers, sparkline } from "./homeLogic.js";

describe("occupationChange", () => {
  const F = [500003, 500002]; // Amarr, Minmatar
  const sys = (now, was) => ({ live: { occupierFactionId: now }, occupier24h: was });
  it("is unknown without a baseline — not 'nothing changed'", () => {
    expect(occupationChange([sys(500003, 500003)], F, false)).toEqual({ known: false });
  });
  it("credits the side that took systems, net of what it lost", () => {
    const c = occupationChange([sys(500002, 500003), sys(500002, 500003), sys(500002, 500003), sys(500003, 500002), sys(500003, 500003)], F, true);
    expect(c).toEqual({ known: true, flips: 4, gainer: 500002, net: 2 });
  });
  it("an even trade names no gainer", () => {
    expect(occupationChange([sys(500002, 500003), sys(500003, 500002)], F, true)).toEqual({ known: true, flips: 2, gainer: null, net: 0 });
  });
  it("a system with no reading either side is not a flip", () => {
    expect(occupationChange([sys(500002, undefined), sys(null, 500003)], F, true)).toEqual({ known: true, flips: 0, gainer: null, net: 0 });
  });
});

describe("status strip helpers", () => {
  it("greets by local hour", () => {
    expect(greetingFor(8)).toBe("Good morning");
    expect(greetingFor(13)).toBe("Good afternoon");
    expect(greetingFor(19)).toBe("Good evening");
    expect(greetingFor(2)).toBe("Up late");
    expect(greetingFor(NaN)).toBe("Welcome back");
  });
  it("counts down to 11:00 UTC, rolling to tomorrow after it", () => {
    expect(msUntilDowntime(Date.parse("2026-11-23T10:30:00Z"))).toBe(30 * 60_000);
    expect(msUntilDowntime(Date.parse("2026-11-23T11:00:00Z"))).toBe(24 * 3_600_000);
    expect(msUntilDowntime(Date.parse("2026-11-23T19:45:00Z"))).toBe((15 * 60 + 15) * 60_000);
  });
  it("formats countdowns and counts", () => {
    expect(fmtCountdown((15 * 60 + 15) * 60_000)).toBe("15h 15m");
    expect(fmtCountdown(42 * 60_000)).toBe("42m");
    expect(fmtCountdown(null)).toBe("—");
    expect(fmtPlayers(24318)).toBe("24.3k");
    expect(fmtPlayers(9500)).toBe("9,500");
    expect(fmtPlayers(undefined)).toBe("—");
  });
  it("breaks the sparkline at unread hours and marks peak and low", () => {
    const points = [
      { hour: "h0", peak: 10, low: 8 }, { hour: "h1", peak: 20, low: 15 },
      { hour: "h2", peak: null, low: null },
      { hour: "h3", peak: 30, low: 25 }, { hour: "h4", peak: 12, low: 5 },
    ];
    const s = sparkline(points, { players: 30, at: "h3" }, { players: 5, at: "h4" }, 100, 20, 0);
    expect(s.segments).toHaveLength(2);
    expect(s.peak).toEqual({ x: 75, y: 0 });
    expect(s.low).toEqual({ x: 100, y: 20 });
  });
  it("draws nothing from fewer than two readings", () => {
    expect(sparkline([{ hour: "h0", peak: 10, low: 9 }], null, null).segments).toEqual([]);
  });
});

import { historySpanLabel, needsCount } from "./homeLogic.js";

describe("historySpanLabel", () => {
  const pts = (n, firstKnown) => Array.from({ length: n }, (_, i) => ({ peak: i >= firstKnown ? 100 : null }));
  it("labels by the hours the readings actually cover", () => {
    expect(historySpanLabel(pts(168, 0))).toBe("7d");
    expect(historySpanLabel(pts(168, 166))).toBe("2h");
    expect(historySpanLabel(pts(168, 168 - 50))).toBe("2d");
  });
  it("is null with no reading", () => {
    expect(historySpanLabel(pts(168, 999))).toBeNull();
    expect(historySpanLabel([])).toBeNull();
    expect(historySpanLabel(null)).toBeNull();
  });
});

describe("needsCount", () => {
  it("gives no all-clear when a personal source failed and nothing was found", () => {
    expect(needsCount({ items: [], unread: ["your SRP claims"] })).toBeNull();
  });
  it("counts what was found, failures or not", () => {
    expect(needsCount({ items: [1, 2], unread: ["x"], more: 3 })).toBe(5);
    expect(needsCount({ items: [], unread: [] })).toBe(0);
  });
});
