import { describe, it, expect } from "vitest";
import {
  buildUniverse, planLeg, planRoute, alternatives, pathRisk, explainNoRoute, quietestByLength, quieterTrips,
  neighbours, indexOfName, indexOfId, searchNames, systemAt, distance, fieldCommit, isPickEvent, gateJumps,
  gateTree, gatePathFrom, jumpsFrom, landingOptions, MAX_GATE_IN, GATE_LOCKED,
} from "./jumpRoute.js";
import { hullFromRow, maxRange } from "./jumpLogic.js";
import * as U from "../lib/jumpUniverse.js";

// A made-up corner of space: low-sec systems strung along the x axis, so the
// geometry is checkable by hand. Range 5.
//
//   A(0) — B(4) — C(8) — D(12) — E(16)     the straight line, 4 jumps
//          B2(4, y=1), Q(4, y=−2)           B's twins: A → C in one stop either way
//          P1(2, y=3.5) — P2(6, y=3.5)      A → C in two stops, and only two
//   HS(−4) is high-sec, 4 LY from A.
const REGION = 10000001;
function fixture(extra = {}) {
  const rows = {
    A: [0, 0], B: [4, 0], B2: [4, 1], Q: [4, -2], C: [8, 0], D: [12, 0], E: [16, 0],
    P1: [2, 3.5], P2: [6, 3.5],
    HS: [-4, 0, 0.9],
    ...extra,
  };
  const SYSTEMS = {};
  const ids = {};
  Object.entries(rows).forEach(([name, [x, y, sec = 0.3]], k) => {
    const id = 30000001 + k;
    ids[name] = id;
    SYSTEMS[id] = [name, sec, REGION, x, y, 0];
  });
  const STATIONS = Object.fromEntries(
    Object.keys(rows).filter((n) => !["B2", "Q", "P2"].includes(n)).map((n) => [ids[n], [`${n} I - Station`]]),
  );
  return { u: buildUniverse({ SYSTEMS, REGIONS: { [REGION]: "Test Region" }, STATIONS }), ids };
}

const RANGE = 5;
const any = () => true;
const at = (u, names) => names.map((n) => indexOfName(u, n));
const names = (u, path) => path.map((i) => u.name[i]);

describe("buildUniverse", () => {
  it("indexes systems by id and by name, case-insensitively", () => {
    const { u, ids } = fixture();
    expect(indexOfName(u, "c")).toBe(indexOfId(u, ids.C));
    expect(systemAt(u, indexOfName(u, "C"))).toMatchObject({ name: "C", region: "Test Region", cyno: true, stations: ["C I - Station"] });
    expect(systemAt(u, indexOfName(u, "HS")).cyno).toBe(false);
    expect(indexOfName(u, "nowhere")).toBe(-1);
  });
  it("finds names prefix first", () => {
    const { u } = fixture({ Bob: [100, 100], ABBA: [200, 200] });
    expect(searchNames(u, "b")).toEqual([]); // needs two characters
    expect(searchNames(u, "bo")).toEqual(["Bob"]);
    expect(searchNames(u, "bb")).toEqual(["ABBA"]);
  });
  it("commits a system box: the system's spelling, the text as typed, or nothing for a list box", () => {
    const { u } = fixture({ Bob: [100, 100] });
    expect(fieldCommit(u, "  bob ")).toBe("Bob");
    expect(fieldCommit(u, "Bo")).toBe("Bo"); // the plan then says it isn't a system
    expect(fieldCommit(u, "")).toBe("");
    expect(fieldCommit(u, "bob", { exactOnly: true })).toBe("Bob");
    expect(fieldCommit(u, "Bo", { exactOnly: true })).toBeNull(); // never add half a name to vias/avoid/spots
  });
  it("commits on a pick from the list, never on typing", () => {
    expect(isPickEvent("insertReplacementText")).toBe(true);
    expect(isPickEvent(undefined)).toBe(true);
    expect(isPickEvent("insertText")).toBe(false);
    expect(isPickEvent("deleteContentBackward")).toBe(false);
  });
  it("lists only cyno-legal neighbours in range", () => {
    const { u } = fixture();
    const n = neighbours(u, indexOfName(u, "A"), RANGE).map((i) => u.name[i]);
    expect(n.sort()).toEqual(["B", "B2", "P1", "Q"]);
    expect(n).not.toContain("HS"); // in range, but no cyno in high-sec
  });
});

describe("planLeg", () => {
  it("finds the fewest jumps", () => {
    const { u } = fixture();
    const [A, E] = at(u, ["A", "E"]);
    const leg = planLeg(u, A, E, { range: RANGE, allowedMid: any });
    expect(leg.jumps).toBe(4);
    expect(leg.path).toHaveLength(5);
    expect(leg.path[0]).toBe(A);
    expect(leg.path[4]).toBe(E);
    for (let k = 1; k < leg.path.length; k++) expect(distance(u, leg.path[k - 1], leg.path[k])).toBeLessThan(RANGE);
  });
  it("picks the quietest midpoint among routes of the same length", () => {
    const { u } = fixture();
    const [A, C, B, B2] = at(u, ["A", "C", "B", "B2"]);
    const risk = (i) => (i === B ? 10 : 0);
    const leg = planLeg(u, A, C, { range: RANGE, allowedMid: any, risk });
    expect(leg.path).toEqual([A, B2, C]);
    // With no activity reading, risk is no preference — the shorter hops win.
    expect(planLeg(u, A, C, { range: RANGE, allowedMid: any }).path).toEqual([A, B, C]);
    void B2;
  });
  it("prefers the corp's cyno spots over a quieter stranger", () => {
    const { u } = fixture();
    const [A, C, B, B2] = at(u, ["A", "C", "B", "B2"]);
    const opts = { range: RANGE, allowedMid: any, risk: (i) => (i === B2 ? 9 : 0), isSpot: (i) => i === B2 };
    expect(planLeg(u, A, C, { ...opts, preferSpots: true }).path).toEqual([A, B2, C]);
    expect(planLeg(u, A, C, { ...opts, preferSpots: false }).path).toEqual([A, B, C]);
  });
  it("stops only where it's allowed to", () => {
    const { u } = fixture();
    const [A, E] = at(u, ["A", "E"]);
    const stations = (i) => u.stations[i].length > 0;
    const leg = planLeg(u, A, E, { range: RANGE, allowedMid: stations });
    for (const n of ["B2", "Q", "P2"]) expect(names(u, leg.path)).not.toContain(n);
  });
  it("finds the quietest way with each jump count, never jumping in place", () => {
    const { u } = fixture();
    const [A, C] = at(u, ["A", "C"]);
    const risk = (i) => (["B", "B2", "Q"].includes(u.name[i]) ? 50 : 0);
    const isMid = (i) => i !== A && i !== C;
    const r = quietestByLength(u, A, new Map([[C, 0]]), { range: RANGE, isMid, risk, maxExtra: 2 });
    expect(r.min).toBe(2);
    expect(r.byExtra[0].risk).toBe(50); // B, B2 or Q — every 2-jump route is busy
    expect(names(u, r.byExtra[1].path)).toEqual(["A", "P1", "P2", "C"]);
    expect(r.byExtra[1].risk).toBe(0);
    for (const o of r.byExtra.filter(Boolean)) {
      for (let k = 1; k < o.path.length; k++) expect(o.path[k]).not.toBe(o.path[k - 1]);
      expect(o.path.length - 1).toBe(r.min + r.byExtra.indexOf(o));
    }
  });
  it("finishes at the end whose cost plus the way there is lowest", () => {
    // Two ends: C one jump closer but expensive to finish at, E further and free.
    const { u } = fixture();
    const [A, C, E] = at(u, ["A", "C", "E"]);
    const isMid = (i) => i !== A;
    const r = quietestByLength(u, A, new Map([[C, 90], [E, 0]]), { range: RANGE, isMid, risk: () => 0, maxExtra: 2 });
    expect(r.min).toBe(2);
    expect(u.name[r.byExtra[0].end]).toBe("C");
    expect(r.byExtra[0].risk).toBe(90);
    expect(u.name[r.byExtra[2].end]).toBe("E"); // two jumps more, nothing to pay
    expect(r.byExtra[2].risk).toBe(0);
    expect(quietestByLength(u, A, new Map(), { range: RANGE, isMid, maxExtra: 2 })).toBeNull();
  });
  it("reports no route, and the same system twice", () => {
    const { u } = fixture({ FAR: [100, 0] });
    const [A, FAR] = at(u, ["A", "FAR"]);
    expect(planLeg(u, A, FAR, { range: RANGE, allowedMid: any }).ok).toBe(false);
    expect(planLeg(u, A, A, { range: RANGE, allowedMid: any })).toMatchObject({ ok: false, same: true });
  });
  it("starts a JF from high-sec, never stopping there", () => {
    const { u } = fixture();
    const [HS, C] = at(u, ["HS", "C"]);
    const leg = planLeg(u, HS, C, { range: RANGE, allowedMid: any });
    expect(leg.ok).toBe(true);
    expect(names(u, leg.path)).toEqual(["HS", "A", "B", "C"]);
  });
});

describe("alternatives", () => {
  it("lists every swap that keeps the jump count, quietest first", () => {
    const { u } = fixture();
    const [A, B, C] = at(u, ["A", "B", "C"]);
    const risk = (i) => (u.name[i] === "B" ? 4 : u.name[i] === "B2" ? 1 : 0);
    const alts = alternatives(u, [A, B, C], 1, { range: RANGE, allowedMid: any, risk });
    expect(alts.map((a) => u.name[a.index])).toEqual(["Q", "B2", "B"]);
    expect(alts.find((a) => a.current).index).toBe(B);
    for (const a of alts) {
      expect(a.lyIn).toBeLessThan(RANGE);
      expect(a.lyOut).toBeLessThan(RANGE);
    }
  });
  it("sorts the unknown last", () => {
    const { u } = fixture();
    const [A, B, C] = at(u, ["A", "B", "C"]);
    const risk = (i) => (u.name[i] === "B2" ? null : 1);
    const alts = alternatives(u, [A, B, C], 1, { range: RANGE, allowedMid: any, risk });
    expect(u.name[alts[alts.length - 1].index]).toBe("B2");
  });
});

describe("planRoute", () => {
  it("chains legs through the vias", () => {
    const { u } = fixture();
    const route = planRoute(u, at(u, ["A", "C", "E"]), { range: RANGE, allowedMid: any });
    expect(route.ok).toBe(true);
    expect(route.legs).toHaveLength(2);
    expect(names(u, route.path)[0]).toBe("A");
    expect(names(u, route.path)).toContain("C");
    expect(route.path).toHaveLength(5);
  });
  it("names the leg that broke", () => {
    const { u } = fixture({ FAR: [100, 0] });
    const route = planRoute(u, at(u, ["A", "C", "FAR"]), { range: RANGE, allowedMid: any });
    expect(route).toMatchObject({ ok: false, leg: 1 });
    expect(u.name[route.from]).toBe("C");
  });
  it("shares the extra jumps out between legs, whichever way is quietest", () => {
    const { u } = fixture();
    const [A, C, E] = at(u, ["A", "C", "E"]);
    const risk = (i) => (["B", "B2", "Q"].includes(u.name[i]) ? 50 : u.name[i] === "D" ? 5 : 0);
    const legs = [
      { origin: A, ends: new Map([[C, 0]]), fixedEnd: C },
      { origin: C, ends: new Map([[E, 0]]), fixedEnd: E },
    ];
    const isMidFor = (leg) => (i) => i !== leg.origin && i !== leg.fixedEnd;
    const trips = quieterTrips(u, legs, { range: RANGE, risk, isMidFor, maxExtra: 2 });
    expect(trips[0]).toMatchObject({ extra: 0, jumps: 4, risk: 55 });
    // One jump more goes to the busy first leg (−50), not the quieter second (−5).
    expect(names(u, trips[1].path)).toEqual(["A", "P1", "P2", "C", "D", "E"]);
    expect(trips[1]).toMatchObject({ extra: 1, jumps: 5, risk: 5 });
    expect(names(u, trips[1].path)).toContain("C"); // the via is kept
    expect(pathRisk(trips[1].path, risk).risk).toBe(5);
    const broken = quieterTrips(u, [{ origin: A, ends: new Map(), fixedEnd: -1 }], { range: RANGE, risk, isMidFor });
    expect(broken).toBeNull();
  });
});

describe("explainNoRoute", () => {
  const { u } = fixture();
  const stationMid = (i) => u.stations[i].length > 0;
  it("says when allowing non-station stops would work", () => {
    // With B and P1 ruled out, the only stops left (B2, Q, P2) have no station.
    const blocked = (i) => stationMid(i) && !["B", "P1"].includes(u.name[i]);
    const from = indexOfName(u, "A");
    const to = indexOfName(u, "C");
    expect(planLeg(u, from, to, { range: RANGE, allowedMid: blocked }).ok).toBe(false);
    const msg = explainNoRoute(u, { from, to }, { range: RANGE, stationsOnly: true, stationMid: blocked, avoided: new Set() });
    expect(msg).toMatch(/Any low\/null/);
  });
  it("says when the avoid list is what blocks it", () => {
    const from = indexOfName(u, "A");
    const to = indexOfName(u, "C");
    const avoided = new Set(at(u, ["B", "B2", "Q", "P1"]));
    const msg = explainNoRoute(u, { from, to }, { range: RANGE, stationsOnly: false, stationMid, avoided });
    expect(msg).toMatch(/avoid list/);
  });
  it("says when it takes both — any low/null AND a shorter avoid list", () => {
    // Every stop between A and C lacks a station here, and every one that
    // reaches is avoided: neither change alone finds a route, both together do.
    const noStation = (i) => stationMid(i) && !["B", "P1"].includes(u.name[i]);
    const from = indexOfName(u, "A");
    const to = indexOfName(u, "C");
    const avoided = new Set(at(u, ["B", "B2", "Q", "P1"]));
    const msg = explainNoRoute(u, { from, to }, { range: RANGE, stationsOnly: true, stationMid: noStation, avoided });
    expect(msg).toMatch(/Any low\/null" and take one off the avoid list/);
  });
  it("says when it's simply out of reach", () => {
    const { u: u2 } = fixture({ FAR: [100, 0] });
    const msg = explainNoRoute(u2, { from: indexOfName(u2, "A"), to: indexOfName(u2, "FAR") }, {
      range: RANGE, stationsOnly: false, stationMid: () => true, avoided: new Set(),
    });
    expect(msg).toMatch(/out of reach/);
  });
});

describe("gateJumps", () => {
  // A line of gates A — B — C — D, a loop C — E — D, and Z (Zarzakh's id) as a
  // one-gate shortcut A — Z — D that must not count: you may only leave
  // Zarzakh by the gate you came in by. LONE has no gates at all.
  const SYSTEMS = {
    30000001: ["A", 0.3, 1, 0, 0, 0], 30000002: ["B", 0.3, 1, 1, 0, 0], 30000003: ["C", 0.3, 1, 2, 0, 0],
    30000004: ["D", 0.3, 1, 3, 0, 0], 30000005: ["E", 0.3, 1, 2, 1, 0], 30000006: ["LONE", 0.3, 1, 9, 9, 0],
    30100000: ["Z", 0.0, 2, 1, 1, 0],
  };
  const GATES = [1, 2, 2, 3, 3, 4, 3, 5, 5, 4, 1, 100000, 100000, 4];
  const u = buildUniverse({ SYSTEMS, REGIONS: { 1: "R", 2: "Yasna Zakh" }, STATIONS: {}, GATES, GATE_BASE: 30000000 });
  const g = (a, b) => gateJumps(u, indexOfName(u, a), indexOfName(u, b));
  it("counts the shortest gate route, both ways", () => {
    expect(u.gateA.length).toBe(GATES.length / 2);
    expect(g("A", "D")).toBe(3);
    expect(g("D", "A")).toBe(3);
    expect(g("A", "E")).toBe(3);
    expect(g("B", "B")).toBe(0);
  });
  it("never goes through Zarzakh, but may end there", () => {
    expect(g("A", "D")).toBe(3); // not 2 through Z
    expect(g("A", "Z")).toBe(1);
  });
  it("is null — never a number — with no gate route", () => {
    expect(g("A", "LONE")).toBeNull();
    expect(gateJumps(u, -1, 0)).toBeNull();
    const { u: noGates } = fixture();
    expect(gateJumps(noGates, 0, 1)).toBeNull();
  });
});

describe("real data", () => {
  const u = buildUniverse(U);
  const rhea = hullFromRow(U.HULLS.find((h) => h[1] === "Rhea"));
  const range = maxRange(rhea, 5);
  const stations = (i) => u.stations[i].length > 0;

  it("plans Huola → Eruka in a Rhea at 544 in at most three jumps", () => {
    const route = planRoute(u, at(u, ["Huola", "Eruka"]), { range, allowedMid: stations });
    expect(route.ok).toBe(true);
    expect(route.path.length - 1).toBeLessThanOrEqual(3);
    for (const i of route.path.slice(1, -1)) expect(u.stations[i].length).toBeGreaterThan(0);
  });
  it("takes the member's own route as vias, one jump each", () => {
    const route = planRoute(u, at(u, ["Huola", "Auner", "Tasti", "Eruka"]), { range, allowedMid: stations });
    expect(route.ok).toBe(true);
    expect(names(u, route.path)).toEqual(["Huola", "Auner", "Tasti", "Eruka"]);
  });
  it("counts stargate jumps as EVE does, except through Zarzakh", () => {
    const leg = (a, b) => gateJumps(u, indexOfName(u, a), indexOfName(u, b));
    // ESI's /route/ (flag=shortest), 2026-11-01. Dotlan reads 10 and 16.
    expect(leg("Huola", "Auner")).toBe(9);
    expect(leg("Auner", "Tasti")).toBe(11);
    expect(leg("Tasti", "Eruka")).toBe(17);
    // ESI says 27, through Turnur > Zarzakh > H-PA29 — a way no pilot can fly.
    expect(leg("Huola", "Eruka")).toBe(28);
    // The Jove regions have no gates.
    const jove = Object.keys(U.SYSTEMS).map(Number).find((id) => U.REGIONS[U.SYSTEMS[id][2]] === "UUA-F4");
    expect(gateJumps(u, indexOfName(u, "Jita"), indexOfId(u, jove))).toBeNull();
  });
  it("never routes through high-sec, Pochven or Zarzakh", () => {
    const route = planRoute(u, at(u, ["Jita", "1DQ1-A"]), { range, allowedMid: any });
    expect(route.ok).toBe(true);
    for (const i of route.path.slice(1)) {
      expect(u.sec[i]).toBeLessThan(0.5);
      expect(["Pochven", "Yasna Zakh"]).not.toContain(u.region[i]);
    }
  });
});

describe("finishing by gate", () => {
  const real = buildUniverse(U);
  const i = (n) => indexOfName(real, n);
  const nbrSet = (a) => new Set(Array.from(real.gateNbr.slice(real.gateOff[a], real.gateOff[a + 1])));

  it("measures every system's gates to the destination as gateJumps does", () => {
    const tree = gateTree(real, i("Jita"));
    for (const name of ["Perimeter", "Tama", "Ahbazon", "Amarr", "Hek", "Eruka"]) {
      const d = tree.dist[i(name)];
      const exact = gateJumps(real, i(name), i("Jita"));
      if (exact <= MAX_GATE_IN) expect(d, name).toBe(exact);
      else expect(d, name).toBe(-1);
    }
  });
  it("walks a real gate path, both ends included, never through Zarzakh", () => {
    const tree = gateTree(real, i("Jita"));
    const path = gatePathFrom(tree, i("Tama"));
    expect(path[0]).toBe(i("Tama"));
    expect(path[path.length - 1]).toBe(i("Jita"));
    expect(path.length - 1).toBe(tree.dist[i("Tama")]);
    for (let k = 1; k < path.length; k++) expect(nbrSet(path[k - 1]).has(path[k])).toBe(true);
    const z = real.index.get([...GATE_LOCKED][0]);
    for (let s = 0; s < real.n; s++) expect(tree.parent[s] === z && s !== z).toBe(false);
    expect(gatePathFrom(tree, i("1DQ1-A"))).toBeNull(); // further than MAX_GATE_IN
  });
  it("labels every target it reaches, a level or two past the first", () => {
    const { u } = fixture();
    const from = indexOfName(u, "A");
    const target = (x) => x === indexOfName(u, "C") || x === indexOfName(u, "E");
    const d = jumpsFrom(u, from, RANGE, (x) => x !== from, target, { extra: 2 });
    expect(d[indexOfName(u, "C")]).toBe(2);
    expect(d[indexOfName(u, "E")]).toBe(4); // two levels past the first hit
    const short = jumpsFrom(u, from, RANGE, (x) => x !== from, target, { extra: 1 });
    expect(short[indexOfName(u, "E")]).toBe(-1);
  });
  it("offers low and null-sec landings within MAX_GATE_IN high-sec gates, best first", () => {
    const range = maxRange(U.HULLS.map(hullFromRow).find((h) => h.name === "Rhea"), 5);
    const act = () => ({ kills24: 0, killsLastHour: 0, jumps24: 0 });
    const { list } = landingOptions(real, i("1DQ1-A"), i("Jita"), { range, allowedMid: (x) => real.stations[x].length > 0, act });
    expect(list.length).toBeGreaterThan(3);
    for (const o of list) {
      expect(real.cyno[o.index]).toBe(1);
      expect(o.gates).toBeGreaterThan(0);
      expect(o.gates).toBeLessThanOrEqual(MAX_GATE_IN);
      expect(o.path[o.path.length - 1]).toBe(i("Jita"));
      expect(o.approach).not.toContain(i("Jita"));
      for (const g of o.path.slice(1, -1)) expect(real.hs[g]).toBe(1);
      expect(o.jumps).toBeGreaterThan(0);
    }
    for (let k = 1; k < list.length; k++) {
      const a = list[k - 1];
      const b = list[k];
      expect(a.jumps < b.jumps || (a.jumps === b.jumps && a.gates <= b.gates)).toBe(true);
    }
  });
  it("counts the approach's kills, and calls it unknown when any system is", () => {
    const range = 10;
    const busy = (x) => (x === i("Ahbazon") ? { kills24: 7, killsLastHour: 1, jumps24: 100 } : { kills24: 0, killsLastHour: 0, jumps24: 0 });
    const { list } = landingOptions(real, i("1DQ1-A"), i("Jita"), { range, allowedMid: () => true, act: busy });
    const ahb = list.find((o) => o.index === i("Ahbazon"));
    expect(ahb).toMatchObject({ kills24: 7, killsLastHour: 1, hot: true });
    const blind = landingOptions(real, i("1DQ1-A"), i("Jita"), { range, allowedMid: () => true, act: () => ({ kills24: null, killsLastHour: null }) });
    expect(blind.list.every((o) => o.kills24 === null && o.risk === null && !o.hot)).toBe(true);
  });
  it("lets the last via be the landing only when asked", () => {
    const range = 10;
    const act = () => ({ kills24: 0, killsLastHour: 0, jumps24: 0 });
    const without = landingOptions(real, i("Ahbazon"), i("Jita"), { range, allowedMid: () => true, act });
    expect(without.list.some((o) => o.index === i("Ahbazon"))).toBe(false);
    const withIt = landingOptions(real, i("Ahbazon"), i("Jita"), { range, allowedMid: () => true, act, includeOrigin: true });
    expect(withIt.list[0]).toMatchObject({ index: i("Ahbazon"), jumps: 0 });
  });
  it("never lands in an avoided system", () => {
    const act = () => ({ kills24: 0, killsLastHour: 0, jumps24: 0 });
    const { list } = landingOptions(real, i("1DQ1-A"), i("Jita"), { range: 10, allowedMid: () => true, act, avoided: new Set([i("Ahbazon")]) });
    expect(list.some((o) => o.index === i("Ahbazon"))).toBe(false);
  });
  it("gates in through high-sec only, and never through an avoided system", () => {
    // 0.120.0: avoiding Ahbazon used to land in Vecamia and gate straight back
    // through Ahbazon, and Eruka's way in ran through four low-sec systems.
    const tree = gateTree(real, i("Jita"), { highsecOnly: true, blocked: new Set([i("Ahbazon")]) });
    expect(tree.dist[i("Ahbazon")]).toBe(-1);
    for (let s = 0; s < real.n; s++) {
      if (tree.dist[s] <= 0) continue;
      const path = gatePathFrom(tree, s);
      expect(path.includes(i("Ahbazon")), real.name[s]).toBe(false);
      for (const g of path.slice(1, -1)) expect(real.hs[g], `${real.name[s]} via ${real.name[g]}`).toBe(1);
    }
    const open = gateTree(real, i("Jita"), { highsecOnly: true });
    expect(open.dist[i("Ahbazon")]).toBe(4);
    expect(open.dist[i("Maila")]).toBe(10);
    expect(open.dist[i("Eruka")]).toBe(17); // inside MAX_GATE_IN since 0.120.0
    expect(gateTree(real, i("Jita")).dist[i("Eruka")]).toBe(13); // through low-sec
    expect(MAX_GATE_IN).toBeGreaterThanOrEqual(17);
  });
  it("puts a landing whose way in had a Lancer after every one that didn't, at the same jumps", () => {
    const act = () => ({ kills24: 0, killsLastHour: 0, jumps24: 0 });
    const flagged = (x) => x === i("Ahbazon");
    const { list, candidates } = landingOptions(real, i("Huola"), i("Jita"), { range: 10, allowedMid: () => true, act, flagged });
    const ahb = list.find((o) => o.index === i("Ahbazon"));
    expect(ahb.flagged).toBe(true);
    const sameJumps = list.filter((o) => o.jumps === ahb.jumps);
    expect(sameJumps.indexOf(ahb)).toBe(sameJumps.filter((o) => !o.flagged).length);
    expect(landingOptions(real, i("Huola"), i("Jita"), { range: 10, allowedMid: () => true, act }).list[0].index).toBe(i("Ahbazon"));
    // Every landing is a candidate for the quieter search, reachable by jumps or not.
    expect(candidates.length).toBeGreaterThanOrEqual(list.length);
    expect(candidates.some((c) => c.index === i("Eruka"))).toBe(true);
  });
});
