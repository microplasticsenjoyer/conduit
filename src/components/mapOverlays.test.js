import { describe, it, expect } from "vitest";
import {
  OVERLAYS,
  overlayValue,
  rampStep,
  sovColorIndex,
  RAMP_STEPS,
  SOV_COLORS,
  isCategorical,
  categoryBreakdown,
  windowSec, windowKey, isWindowed, ageMinutes, fmtAge, freshness, placeLabels,
  barPct, nodeSeries, seriesDelta, fmtDelta,
} from "./mapOverlays.js";

describe("OVERLAYS", () => {
  it("has unique keys and a label for each", () => {
    const keys = OVERLAYS.map((o) => o.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const o of OVERLAYS) {
      expect(typeof o.label).toBe("string");
      expect(o.label.length).toBeGreaterThan(0);
      expect(typeof o.value).toBe("function");
    }
  });
});

describe("overlayValue", () => {
  const regionRow = { shipKills: 12, jumps: 400, sovSystems: 30, fwSystems: 5 };
  const systemRow = { shipKills: 3, jumps: 90, sov: { allianceId: 99 }, fw: { contested: "Contested" } };

  it("reads the same metric off a region row and a system row", () => {
    expect(overlayValue(regionRow, "kills")).toBe(12);
    expect(overlayValue(systemRow, "kills")).toBe(3);
    expect(overlayValue(regionRow, "traffic")).toBe(400);
    expect(overlayValue(systemRow, "traffic")).toBe(90);
  });

  it("counts sov/fw per region but flags presence per system", () => {
    expect(overlayValue(regionRow, "sov")).toBe(30);
    expect(overlayValue(systemRow, "sov")).toBe(1);
    expect(overlayValue(regionRow, "fw")).toBe(5);
    expect(overlayValue(systemRow, "fw")).toBe(1);
    expect(overlayValue({ sov: null, fw: null }, "sov")).toBe(0);
    expect(overlayValue({ sov: null, fw: null }, "fw")).toBe(0);
  });

  it("is zero for the plain overlay and for junk input", () => {
    expect(overlayValue(regionRow, "none")).toBe(0);
    expect(overlayValue(regionRow, "nope")).toBe(0);
    expect(overlayValue(null, "kills")).toBe(0);
    expect(overlayValue({}, "kills")).toBe(0);
  });
});

describe("rampStep", () => {
  it("returns 0 for nothing to show", () => {
    expect(rampStep(0, 100)).toBe(0);
    expect(rampStep(5, 0)).toBe(0);
    expect(rampStep(null, 100)).toBe(0);
    expect(rampStep(undefined, undefined)).toBe(0);
  });

  it("puts the maximum at the top step", () => {
    expect(rampStep(100, 100)).toBe(RAMP_STEPS);
  });

  it("never collapses a non-zero value to step 0", () => {
    // The whole point of the sqrt scaling: one 5000-kill hub must not flatten
    // a system with a single kill down to 'nothing'.
    expect(rampStep(1, 5000)).toBe(1);
  });

  it("stays within range and increases monotonically", () => {
    let prev = 0;
    for (const v of [1, 5, 20, 60, 150, 400, 1000]) {
      const s = rampStep(v, 1000);
      expect(s).toBeGreaterThanOrEqual(1);
      expect(s).toBeLessThanOrEqual(RAMP_STEPS);
      expect(s).toBeGreaterThanOrEqual(prev);
      prev = s;
    }
  });

  it("clamps a value above the max rather than overflowing the ramp", () => {
    expect(rampStep(9999, 100)).toBe(RAMP_STEPS);
  });
});

describe("sovColorIndex", () => {
  it("stays inside the palette", () => {
    for (const id of [1, 99003581, 98599770, 2147483647, 500001]) {
      const i = sovColorIndex(id);
      expect(Number.isInteger(i)).toBe(true);
      expect(i).toBeGreaterThanOrEqual(0);
      expect(i).toBeLessThan(SOV_COLORS);
    }
  });

  it("is stable for the same holder", () => {
    expect(sovColorIndex(99003581)).toBe(sovColorIndex(99003581));
  });

  it("spreads sequential IDs across buckets rather than clustering them", () => {
    // Alliance IDs are near-sequential; using them raw would give neighbours
    // the same bucket and make blocs indistinguishable.
    const buckets = new Set(
      Array.from({ length: 16 }, (_, i) => sovColorIndex(99000000 + i))
    );
    expect(buckets.size).toBeGreaterThan(SOV_COLORS / 2);
  });

  it("returns 0 for a missing holder", () => {
    expect(sovColorIndex(null)).toBe(0);
    expect(sovColorIndex(0)).toBe(0);
    expect(sovColorIndex(undefined)).toBe(0);
  });
});

describe("isCategorical", () => {
  it("marks sov and fw as categorical, the rest as magnitudes", () => {
    expect(isCategorical("sov")).toBe(true);
    expect(isCategorical("fw")).toBe(true);
    expect(isCategorical("kills")).toBe(false);
    expect(isCategorical("traffic")).toBe(false);
    expect(isCategorical("none")).toBe(false);
    expect(isCategorical(undefined)).toBe(false);
  });
});

describe("categoryBreakdown", () => {
  const systems = [
    { sov: { allianceId: 99001, name: "Alpha" }, fw: null },
    { sov: { allianceId: 99001, name: "Alpha" }, fw: null },
    { sov: { allianceId: 99002, name: "Beta" }, fw: null },
    { sov: null, fw: { occupierFactionId: 500002 } },
    { sov: null, fw: { occupierFactionId: 500002 } },
    { sov: null, fw: { occupierFactionId: 500003 } },
    { sov: null, fw: null },
  ];

  it("groups sovereignty holders, biggest first", () => {
    expect(categoryBreakdown(systems, "sov")).toEqual([
      { key: 99001, label: "Alpha", count: 2 },
      { key: 99002, label: "Beta", count: 1 },
    ]);
  });

  it("groups FW occupiers and leaves naming to the caller", () => {
    const out = categoryBreakdown(systems, "fw");
    expect(out.map((g) => [g.key, g.count])).toEqual([[500002, 2], [500003, 1]]);
    expect(out[0].label).toBeNull();
  });

  it("falls back to the corporation when a system has no alliance", () => {
    const out = categoryBreakdown([{ sov: { allianceId: null, corporationId: 98001 } }], "sov");
    expect(out).toEqual([{ key: 98001, label: "Holder 98001", count: 1 }]);
  });

  it("is empty for magnitude overlays and bad input", () => {
    expect(categoryBreakdown(systems, "kills")).toEqual([]);
    expect(categoryBreakdown(systems, "none")).toEqual([]);
    expect(categoryBreakdown(null, "sov")).toEqual([]);
    expect(categoryBreakdown([], "sov")).toEqual([]);
  });
});

describe("window helpers", () => {
  it("round-trips a window key and its seconds", () => {
    expect(windowSec("24h")).toBe(86400);
    expect(windowKey(86400)).toBe("24h");
    expect(windowKey("3600")).toBe("1h");
  });

  it("falls back to the 1h snapshot for anything unknown", () => {
    expect(windowSec("7d")).toBe(3600);
    expect(windowKey(999)).toBe("1h");
  });

  it("knows which overlays a window applies to", () => {
    expect(isWindowed("kills")).toBe(true);
    expect(isWindowed("traffic")).toBe(true);
    // Sov and FW are current state, not an accumulation.
    expect(isWindowed("sov")).toBe(false);
    expect(isWindowed("fw")).toBe(false);
    expect(isWindowed("none")).toBe(false);
  });
});

describe("freshness", () => {
  const now = Date.parse("2026-07-29T17:00:00.000Z");
  const refreshedAt = {
    kills: "2026-07-29T16:48:00.000Z",   // 12m
    traffic: "2026-07-29T16:10:00.000Z", // 50m
    sov: "2026-07-29T16:55:00.000Z",     // 5m
  };

  it("ages a value in whole minutes", () => {
    expect(ageMinutes("2026-07-29T16:48:00.000Z", now)).toBe(12);
    expect(ageMinutes("2026-07-29T17:00:30.000Z", now)).toBe(0);
    expect(ageMinutes(null, now)).toBeNull();
    expect(ageMinutes("never", now)).toBeNull();
  });

  it("formats an age compactly", () => {
    expect(fmtAge(0)).toBe("just now");
    expect(fmtAge(12)).toBe("12m");
    expect(fmtAge(60)).toBe("1h");
    expect(fmtAge(64)).toBe("1h 4m");
    expect(fmtAge(null)).toBe("—");
  });

  it("reports the age of the overlay actually on screen", () => {
    expect(freshness(refreshedAt, { nowMs: now, overlay: "kills" }).oldestMins).toBe(12);
    expect(freshness(refreshedAt, { nowMs: now, overlay: "traffic" }).oldestMins).toBe(50);
  });

  it("falls back to the oldest source when no overlay is selected", () => {
    // The honest answer to "how old is this map" — fresh kills don't make
    // hour-old traffic current.
    expect(freshness(refreshedAt, { nowMs: now }).oldestMins).toBe(50);
  });

  it("counts down to the next hourly publish, never past due", () => {
    expect(freshness(refreshedAt, { nowMs: now, overlay: "kills" }).nextInMins).toBe(48);
    expect(freshness({ kills: "2026-07-29T15:00:00.000Z" }, { nowMs: now }).nextInMins).toBe(0);
  });

  it("keeps every source for the breakdown and survives a missing one", () => {
    const f = freshness({ kills: refreshedAt.kills, sov: null }, { nowMs: now });
    expect(f.sources.map((s) => s.key)).toEqual(["kills"]);
    expect(freshness(undefined, { nowMs: now })).toEqual({ oldestMins: null, sources: [], nextInMins: null });
  });
});

describe("placeLabels", () => {
  const node = (id, x, y, text, priority = 0) => ({ id, x, y, r: 5, text, priority });

  it("puts a lone name above its dot, clear of it", () => {
    const out = placeLabels([node(1, 100, 100, "Jita")], 10);
    const label = out.get(1);
    expect(label.anchor).toBe("middle");
    expect(label.x).toBe(100);
    // Baseline above the dot (r=5), with room for the halo — a label that
    // touches its own dot reads as a collision and bounces to another side.
    expect(label.y).toBeLessThan(100 - 5);
  });

  it("never lets two names overlap — the loser moves, not disappears, when there's room", () => {
    // Two dots almost on top of each other: one label goes above, one below.
    const out = placeLabels([node(1, 100, 100, "Aa", 10), node(2, 104, 100, "Bb", 5)], 10);
    expect(out.size).toBe(2);
    expect(out.get(1).y).toBeLessThan(100);
    expect(out.get(2).y).toBeGreaterThan(100);
  });

  it("drops the lowest-priority name when nothing fits", () => {
    // Five long names stacked on one spot: the four positions fill, the rest go.
    const nodes = [1, 2, 3, 4, 5, 6].map((i) => node(i, 100, 100, "A very long system name", 10 - i));
    const out = placeLabels(nodes, 10);
    expect(out.size).toBeLessThan(nodes.length);
    // Priority order decides who keeps a label: id 1 has the highest.
    expect(out.has(1)).toBe(true);
    expect(out.has(6)).toBe(false);
  });

  it("keeps placement deterministic when priorities tie", () => {
    const nodes = [node(2, 100, 100, "Aa"), node(1, 104, 100, "Bb")];
    const first = placeLabels(nodes, 10);
    const second = placeLabels([...nodes].reverse(), 10);
    expect([...first.entries()]).toEqual([...second.entries()].sort((a, b) => a[0] - b[0]));
  });

  it("never covers another node's dot", () => {
    // A dot sits exactly where node 1's label would go; the label moves.
    const out = placeLabels([node(1, 100, 100, "Jita", 10), node(2, 100, 91, "", 5)], 10);
    expect(out.get(1).y).toBeGreaterThan(100);
  });

  it("gives every name room once zoomed in (small labels)", () => {
    const nodes = [1, 2, 3, 4, 5].map((i) => node(i, 100 + i * 40, 100, "System"));
    expect(placeLabels(nodes, 2).size).toBe(5);
  });

  it("keeps a name inside the map box by flipping it to the node's other side", () => {
    // A system on the left edge: "above" would run off the box, so it goes right.
    const out = placeLabels([node(1, 5, 100, "Long System Name")], 10, { x: 0, y: 0, w: 1000, h: 1000 });
    expect(out.get(1).anchor).toBe("start");
    expect(out.get(1).x).toBeGreaterThan(5);
  });

  it("always labels a pinned node, even boxed in by its neighbours' dots", () => {
    // The selected system in a tight cluster: every position is blocked, but a
    // system you just clicked has to keep its name.
    const crowd = [2, 3, 4, 5].map((i) => ({ ...node(i, 100, 100, "Neighbour", 9), r: 30 }));
    const out = placeLabels([{ ...node(1, 100, 100, "Selected", 0), must: true }, ...crowd], 10);
    expect(out.has(1)).toBe(true);
  });

  it("tolerates empty and degenerate input", () => {
    expect(placeLabels([], 10).size).toBe(0);
    expect(placeLabels(null, 10).size).toBe(0);
    expect(placeLabels([node(1, 0, 0, "Jita")], 0).size).toBe(0);
    // A node with no name is still reserved as a dot, but never labelled.
    expect(placeLabels([node(1, 0, 0, "")], 10).size).toBe(0);
  });
});

describe("barPct", () => {
  it("scales linearly against the list maximum", () => {
    expect(barPct(100, 100)).toBe(100);
    expect(barPct(50, 100)).toBe(50);
    expect(barPct(25, 100)).toBe(25);
  });

  it("keeps a visible sliver for any non-zero value", () => {
    expect(barPct(1, 1000)).toBe(2);
  });

  it("is zero for nothing to show, and never divides by zero", () => {
    expect(barPct(0, 100)).toBe(0);
    expect(barPct(5, 0)).toBe(0);
    expect(barPct(undefined, undefined)).toBe(0);
  });

  it("clamps a value above the maximum rather than overflowing the row", () => {
    expect(barPct(150, 100)).toBe(100);
  });
});

describe("nodeSeries", () => {
  const history = {
    buckets: ["2026-07-30T00:00:00Z", "2026-07-30T01:00:00Z"],
    series: { 10000002: { kills: [1, 2], traffic: [30, 40] } },
  };

  it("reads the metric matching the overlay", () => {
    expect(nodeSeries(history, 10000002, "kills")).toEqual([1, 2]);
    expect(nodeSeries(history, 10000002, "traffic")).toEqual([30, 40]);
  });

  it("matches numeric ids against the payload's string keys", () => {
    expect(nodeSeries(history, "10000002", "kills")).toEqual([1, 2]);
  });

  it("has nothing for overlays with no time dimension", () => {
    expect(nodeSeries(history, 10000002, "sov")).toBeNull();
    expect(nodeSeries(history, 10000002, "fw")).toBeNull();
    expect(nodeSeries(history, 10000002, "none")).toBeNull();
  });

  it("degrades to null when history is missing or the node isn't in it", () => {
    expect(nodeSeries(null, 10000002, "kills")).toBeNull();
    expect(nodeSeries({}, 10000002, "kills")).toBeNull();
    expect(nodeSeries(history, 99, "kills")).toBeNull();
    expect(nodeSeries({ series: { 1: { kills: [] } } }, 1, "kills")).toBeNull();
  });
});

describe("seriesDelta", () => {
  it("compares the most recent half against the half before it", () => {
    const d = seriesDelta([1, 1, 3, 3]); // prior 2, recent 6
    expect(d).toMatchObject({ prior: 2, recent: 6, hours: 2, dir: "up" });
    expect(d.pct).toBeCloseTo(2);
  });

  it("marks a fall", () => {
    expect(seriesDelta([10, 10, 1, 1])).toMatchObject({ dir: "down" });
  });

  it("treats small movement as flat — hourly counts this size are noise", () => {
    expect(seriesDelta([10, 10, 10, 10])).toMatchObject({ dir: "flat", pct: 0 });
    expect(seriesDelta([10, 10, 10, 11])).toMatchObject({ dir: "flat" });
  });

  it("calls activity with no prior half 'new' rather than dividing by zero", () => {
    expect(seriesDelta([0, 0, 4, 5])).toMatchObject({ dir: "new", pct: null, recent: 9 });
  });

  it("is flat, not 'new', when neither half saw anything", () => {
    expect(seriesDelta([0, 0, 0, 0])).toMatchObject({ dir: "flat", pct: null });
  });

  it("drops the oldest bucket on an odd series so both halves cover the same span", () => {
    const d = seriesDelta([99, 1, 1, 2, 2]);
    expect(d).toMatchObject({ prior: 2, recent: 4, hours: 2 });
  });

  it("needs enough buckets to say anything", () => {
    expect(seriesDelta([1, 2, 3])).toBeNull();
    expect(seriesDelta([])).toBeNull();
    expect(seriesDelta(null)).toBeNull();
  });
});

describe("fmtDelta", () => {
  it("signs the percentage", () => {
    expect(fmtDelta({ dir: "up", pct: 0.41 })).toBe("+41%");
    expect(fmtDelta({ dir: "down", pct: -0.4 })).toBe("−40%");
  });

  it("clamps a runaway ratio", () => {
    expect(fmtDelta({ dir: "up", pct: 199 })).toBe("+999%");
  });

  it("labels the special cases in words", () => {
    expect(fmtDelta({ dir: "new", pct: null })).toBe("new");
    expect(fmtDelta({ dir: "flat", pct: 0.01 })).toBe("flat");
    expect(fmtDelta(null)).toBe("");
  });
});
