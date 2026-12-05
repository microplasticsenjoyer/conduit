import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import Thera from "./Thera.jsx";
import {
  filterSignatures, sortSignatures, summarize, ruleSummary, fmtHoursLeft, emptyDraft,
  CLASS_CHOICES,
} from "./theraLogic.js";

// Render smoke test in the shape of inventoryRender.test.js: react-dom/server
// runs in plain Node, so this keeps the no-jsdom rule while catching what
// helper tests structurally cannot — a hook-ordering slip or a component that
// throws on first paint. It asserts almost nothing about the markup on purpose.

const auth = {
  characterId: 1,
  characterName: "Test Pilot",
  corporationId: 98000001,
  getAccessToken: async () => null,
};

describe("Thera tab renders", () => {
  it("mounts without throwing", () => {
    const html = renderToString(React.createElement(Thera, { auth }));
    expect(html).toContain("Thera");
    expect(html.length).toBeGreaterThan(50);
  });
});

// --- pure logic ----------------------------------------------------------

const sig = (over = {}) => ({
  id: "1", hub: "thera", systemName: "J112709", regionName: "C-R00015",
  classKey: "c3", className: "Class 3", effect: null, statics: ["K346"],
  staticClasses: ["ns"], shattered: false, kspace: false, shipSize: "large",
  hubSignature: "ABC-123", signature: "XYZ-987", whType: "U210", hoursLeft: 4,
  ...over,
});

describe("filterSignatures", () => {
  const rows = [
    sig(),
    sig({ id: "2", hub: "turnur", systemName: "Jita", regionName: "The Forge", classKey: "hs", kspace: true, statics: [], staticClasses: [] }),
    sig({ id: "3", systemName: "J152820", classKey: "c5", effect: "Pulsar", staticClasses: ["c5"] }),
  ];

  it("returns everything with no filter", () => {
    expect(filterSignatures(rows)).toHaveLength(3);
  });

  it("filters by hub", () => {
    expect(filterSignatures(rows, { hub: "turnur" }).map((r) => r.id)).toEqual(["2"]);
  });

  it("searches across every visible column", () => {
    expect(filterSignatures(rows, { q: "pulsar" }).map((r) => r.id)).toEqual(["3"]);
    expect(filterSignatures(rows, { q: "The Forge" }).map((r) => r.id)).toEqual(["2"]);
    expect(filterSignatures(rows, { q: "J11" }).map((r) => r.id)).toEqual(["1"]);
    expect(filterSignatures(rows, { q: "ABC" }).map((r) => r.id)).toHaveLength(3);
  });

  it("is case-insensitive and ignores surrounding space", () => {
    expect(filterSignatures(rows, { q: "  JITA " }).map((r) => r.id)).toEqual(["2"]);
  });

  it("combines hub and search", () => {
    expect(filterSignatures(rows, { hub: "thera", q: "J1" }).map((r) => r.id)).toEqual(["1", "3"]);
  });
});

describe("sortSignatures", () => {
  const rows = [
    sig({ id: "a", hoursLeft: 10, classKey: "hs", shipSize: "medium" }),
    sig({ id: "b", hoursLeft: 2, classKey: "c5", shipSize: "xlarge" }),
    sig({ id: "c", hoursLeft: null, classKey: "c1", shipSize: null }),
  ];

  it("sorts by lifetime ascending, nulls last", () => {
    expect(sortSignatures(rows, { col: "hoursLeft", dir: "asc" }).map((r) => r.id)).toEqual(["b", "a", "c"]);
  });

  it("keeps nulls last when reversed — an unknown row is never the headline", () => {
    expect(sortSignatures(rows, { col: "hoursLeft", dir: "desc" }).map((r) => r.id)).toEqual(["a", "b", "c"]);
  });

  it("sorts class by depth into wormhole space, not alphabetically", () => {
    // C1 before C5 before HS — alphabetically HS would land between them.
    expect(sortSignatures(rows, { col: "classKey", dir: "asc" }).map((r) => r.id)).toEqual(["c", "b", "a"]);
  });

  it("sorts ship size by the ladder, not the word", () => {
    expect(sortSignatures(rows, { col: "shipSize", dir: "asc" }).map((r) => r.id)).toEqual(["a", "b", "c"]);
  });

  it("does not mutate its input", () => {
    const before = rows.map((r) => r.id);
    sortSignatures(rows, { col: "hoursLeft" });
    expect(rows.map((r) => r.id)).toEqual(before);
  });
});

describe("summarize", () => {
  it("counts hubs and space types", () => {
    expect(summarize([
      sig(),
      sig({ hub: "turnur" }),
      sig({ hub: "turnur", kspace: true }),
    ])).toEqual({ total: 3, thera: 1, turnur: 2, jspace: 2, kspace: 1 });
  });

  it("handles an empty list", () => {
    expect(summarize([])).toEqual({ total: 0, thera: 0, turnur: 0, jspace: 0, kspace: 0 });
  });
});

describe("fmtHoursLeft", () => {
  it("uses minutes under an hour so 'soon' isn't rendered as zero", () => {
    expect(fmtHoursLeft(0.5)).toBe("30m");
    expect(fmtHoursLeft(0.05)).toBe("3m");
  });

  it("shows one decimal under ten hours and whole hours above", () => {
    expect(fmtHoursLeft(4.25)).toBe("4.3h");
    expect(fmtHoursLeft(16.4)).toBe("16h");
  });

  it("distinguishes expired from unknown", () => {
    expect(fmtHoursLeft(0)).toBe("expired");
    expect(fmtHoursLeft(null)).toBe("—");
  });
});

describe("ruleSummary", () => {
  it("describes an empty rule honestly", () => {
    expect(ruleSummary(emptyDraft())).toBe("any new connection");
  });

  it("reads OR within a field and AND across fields", () => {
    expect(ruleSummary({
      hub: "thera", classes: ["c5", "c6"], effects: ["Pulsar"], minShipSize: "xlarge",
    })).toBe("from Thera · C5 or C6 · Pulsar · xlarge+");
  });

  it("names systems and statics", () => {
    expect(ruleSummary({ systems: ["J112709"], statics: ["c5"] }))
      .toBe("J112709 · static to C5");
  });
});

describe("CLASS_CHOICES", () => {
  it("offers wormhole classes plus the three k-space bands", () => {
    const values = CLASS_CHOICES.map((c) => c.value);
    expect(values).toContain("c5");
    expect(values).toContain("c13");
    expect(values).toContain("hs");
    // Drifter systems and Pochven have no EVE-Scout connections, so offering
    // them as filters would be noise.
    expect(values).not.toContain("sentinel");
    expect(values).not.toContain("pochven");
  });
});
