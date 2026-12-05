import { describe, it, expect } from "vitest";
import * as U from "../lib/jumpUniverse.js";
import { buildUniverse } from "./jumpRoute.js";
import {
  POCHVEN_SYSTEMS, FILAMENTS, KRAI, LAYOUT, HUBS, pochvenOf, pochvenSystem, kspaceJumps, crossJumps,
  planPochven, pochvenShortcut, normalizeFilament, fmtJumps, exitBand, DEFAULT_FILAMENT,
} from "./pochven.js";

const u = buildUniverse(U);
const idx = (name) => u.byName.get(name.toLowerCase());

// The corp mate's "Logistics via Pochven" doc: average jumps to Jita from
// each Pochven system's Proximity filament exit. The exit model must keep
// reproducing these — it is what the page's numbers stand on.
const DOC_PROXIMITY_TO_JITA = {
  Kino: 4.7, Otela: 5.8, Nalvula: 5.1, Ignebaener: 12.4, Konola: 4.9, Komo: 4.4, Krirald: 12.2,
  Sakenta: 2.7, Otanuomi: 11.1, Arvasaras: 4.3, Urhinichi: 4.8, Kaunokka: 6, Nani: 3.5, Ichoriya: 9,
  Skarkon: 19.4, Angymonne: 13.4, Raravoss: 15.1, Archee: 17.1, Vale: 11.7, Ala: 17.1, Wirashoda: 9.9,
  Senda: 4.1, Ahtila: 8.8, Kuharah: 28, Tunudan: 6.9, Harva: 16.7, Niarja: 13.2,
};
// The same doc's "total jumps via Proximity" per filament, to Jita.
const DOC_TOTALS = { border: 5.3, perun: 5.8, svarog: 6.4, internal: 6.5, veles: 6.7, home: 7.3 };

describe("Pochven's static data", () => {
  it("lists 27 systems: 3 home, 6 border, 18 internal, nine to a krai", () => {
    expect(POCHVEN_SYSTEMS).toHaveLength(27);
    const kinds = POCHVEN_SYSTEMS.reduce((m, s) => ({ ...m, [s.kind]: (m[s.kind] ?? 0) + 1 }), {});
    expect(kinds).toEqual({ home: 3, border: 6, internal: 18 });
    for (const k of KRAI) {
      expect(POCHVEN_SYSTEMS.filter((s) => s.krai === k.value)).toHaveLength(9);
      expect(pochvenSystem(k.home)).toMatchObject({ krai: k.value, kind: "home" });
    }
  });

  it("matches the bundled universe: every system is in Pochven, with its internal gates", () => {
    const pv = pochvenOf(u);
    expect(pv.list).toHaveLength(27);
    for (const p of pv.list) {
      expect(u.region[p.i]).toBe("Pochven");
      expect(p.nbrs.length).toBeGreaterThanOrEqual(2);
      expect(p.exits.length).toBeGreaterThan(0);
    }
    // And no Pochven system the list misses.
    const inRegion = [];
    for (let i = 0; i < u.n; i++) if (u.region[i] === "Pochven") inRegion.push(u.name[i]);
    expect(inRegion.sort()).toEqual(POCHVEN_SYSTEMS.map((s) => s.name).sort());
  });

  it("draws every system on the map and offers the five hubs", () => {
    expect(Object.keys(LAYOUT).sort()).toEqual(POCHVEN_SYSTEMS.map((s) => s.name).sort());
    for (const h of HUBS) expect(idx(h)).toBeTypeOf("number");
  });

  it("knows each filament's landing set", () => {
    const count = (v) => POCHVEN_SYSTEMS.filter(FILAMENTS.find((f) => f.value === v).lands).length;
    expect([count("border"), count("internal"), count("home"), count("perun"), count("veles"), count("svarog")]).toEqual([6, 18, 3, 9, 9, 9]);
    expect(normalizeFilament("veles")).toBe("veles");
    expect(normalizeFilament("nope")).toBe(DEFAULT_FILAMENT);
  });
});

describe("the exit model", () => {
  const r = planPochven(u, { to: "Jita" });

  it("reproduces the doc's per-system Proximity averages to Jita", () => {
    for (const s of r.systems) expect(Math.abs(s.avg - DOC_PROXIMITY_TO_JITA[s.name])).toBeLessThan(0.06);
  });

  it("reproduces the doc's per-filament totals to Jita (exit = one jump)", () => {
    for (const f of r.filaments) expect(Math.abs(f.expected - DOC_TOTALS[f.value])).toBeLessThan(0.06);
  });

  it("ranks exit hints closest first", () => {
    expect(r.hints[0].name).toBe("Sakenta");
    for (let k = 1; k < r.hints.length; k++) expect(r.hints[k].avg).toBeGreaterThanOrEqual(r.hints[k - 1].avg);
  });

  it("never crosses through a home system (conduit gates need standing)", () => {
    const pv = pochvenOf(u);
    const homes = new Set(pv.list.filter((p) => p.kind === "home").map((p) => p.i));
    const { d } = crossJumps(u, idx("Otela"));
    for (const h of homes) expect(d.has(h)).toBe(false);
    // Yet every other system is reachable without them.
    expect(d.size).toBe(24);
    // Starting IN a home system is fine — a Home filament lands there.
    expect(crossJumps(u, idx("Kino")).d.get(idx("Otela"))).toBe(1);
  });

  it("lists a landing's crossing as a path that starts where you land", () => {
    const land = planPochven(u, { to: "Jita", filament: "border" }).landings.find((l) => l.name === "Otanuomi");
    expect(land.path[0]).toBe("Otanuomi");
    expect(land.path.at(-1)).toBe(land.exitAt);
    expect(land.path).toHaveLength(land.inside + 1);
  });

  it("keeps k-space routes out of Pochven and Zarzakh", () => {
    const pv = pochvenOf(u);
    const d = kspaceJumps(u, idx("Jita"));
    for (const p of pv.list) expect(d[p.i]).toBe(-1);
    expect(d[idx("Perimeter")]).toBe(1);
    // A Pochven destination has no k-space route at all.
    expect(Math.max(...kspaceJumps(u, idx("Kino")))).toBe(-1);
  });
});

describe("planPochven", () => {
  it("compares with the gate route when given a start", () => {
    const r = planPochven(u, { to: "Jita", from: "Amarr" });
    expect(r.gates).toBeGreaterThan(5);
    expect(r.saved).toBeCloseTo(r.gates - r.plan.expected, 0);
  });

  it("says why it can't plan", () => {
    expect(planPochven(u, { to: "" }).error).toMatch(/destination/);
    expect(planPochven(u, { to: "Nowhere" }).error).toMatch(/isn't a system/);
    expect(planPochven(u, { to: "Kino" }).error).toMatch(/in Pochven/);
    expect(planPochven(u, { to: "Jita", from: "Nowhere" }).fromError).toMatch(/isn't a system/);
  });
});

describe("pochvenShortcut", () => {
  it("offers Pochven when it beats the shortest gate route", () => {
    const gates = planPochven(u, { to: "Jita", from: "Amarr" }).gates;
    const s = pochvenShortcut(u, { from: "Amarr", to: "Jita" });
    expect(s.filament).toBe("border");
    expect(s.baseline).toBe(gates);
    expect(s.saved).toBeCloseTo(gates - s.expected, 0);
    expect(s.viaHoles).toBe(false);
  });

  it("measures against the shortest gates, never a high-sec-only detour", () => {
    // Amamake → Jita: 15 gates shortest (27 preferring high-sec). The saving
    // is against the 15, whatever the planner's own route is.
    const s = pochvenShortcut(u, { from: "Amamake", to: "Jita" });
    expect(s.baseline).toBe(planPochven(u, { to: "Jita", from: "Amamake" }).gates);
    expect(s.saved).toBeLessThan(s.baseline);
  });

  it("measures against a live-wormhole route when that is shorter", () => {
    const s = pochvenShortcut(u, { from: "Amamake", to: "Jita", bestJumps: 9 });
    expect(s.baseline).toBe(9);
    expect(s.viaHoles).toBe(true);
    // And says nothing when the holes already beat Pochven.
    expect(pochvenShortcut(u, { from: "Amamake", to: "Jita", bestJumps: 5 })).toBeNull();
  });

  it("stays quiet when the gates are already short, or the trip is incomplete", () => {
    expect(pochvenShortcut(u, { from: "Perimeter", to: "Jita" })).toBeNull();
    expect(pochvenShortcut(u, { from: "", to: "Jita" })).toBeNull();
    expect(pochvenShortcut(u, { from: "Nowhere", to: "Jita" })).toBeNull();
  });
});

describe("formatting", () => {
  it("prints jumps to one decimal and unknown as a dash", () => {
    expect(fmtJumps(4.73)).toBe("4.7");
    expect(fmtJumps(5)).toBe("5");
    expect(fmtJumps(null)).toBe("—");
  });
  it("bands exits for the map, unknown apart", () => {
    expect([2, 5, 9, 14, 30].map(exitBand)).toEqual([0, 1, 2, 3, 4]);
    expect(exitBand(null)).toBeNull();
  });
});
