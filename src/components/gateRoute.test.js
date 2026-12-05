import { describe, it, expect } from "vitest";
import * as U from "../lib/jumpUniverse.js";
import { buildUniverse, gateJumps } from "./jumpRoute.js";
import {
  planGateRoute, usableHoles, searchRoute, routeText, sizeFits, holeHoursLeft, verdict, fmtDuration,
  normalizeSize, normalizeHours, normalizePace, THERA_ID, TURNUR_ID, DEFAULT_SIZE, DEFAULT_MIN_HOURS, DEFAULT_PACE,
} from "./gateRoute.js";

const u = buildUniverse(U);
const NOW = Date.parse("2026-11-17T12:00:00Z");
const idOf = (name) => u.ids[u.byName.get(name.toLowerCase())];
const inH = (h) => new Date(NOW + h * 3600_000).toISOString();
const thera = (name, { size = "large", hours = 10, sig = "ABC-123", hubSig = "XYZ-999" } = {}) => ({
  hub: "thera", hubSystemId: THERA_ID, systemId: idOf(name), systemName: name, kspace: true,
  shipSize: size, expiresAt: inH(hours), signature: sig, hubSignature: hubSig,
});
const turnur = (name, opts = {}) => ({ ...thera(name, opts), hub: "turnur", hubSystemId: TURNUR_ID });

describe("sizeFits", () => {
  it("lets every hole through for frigates, an unknown size included", () => {
    expect(sizeFits(null, "frigate")).toBe(true);
    expect(sizeFits("medium", "frigate")).toBe(true);
  });
  it("fails an unknown size above the smallest step — 'we couldn't tell' is not a yes", () => {
    expect(sizeFits(null, "medium")).toBe(false);
    expect(sizeFits("capital", "xlarge")).toBe(true);
    expect(sizeFits("large", "xlarge")).toBe(false);
    expect(sizeFits("large", "medium")).toBe(true);
  });
});

describe("holeHoursLeft", () => {
  it("reads expiresAt on the plan's clock, never below 0, null with nothing to go on", () => {
    expect(holeHoursLeft({ expiresAt: inH(2) }, NOW)).toBeCloseTo(2);
    expect(holeHoursLeft({ expiresAt: inH(-1) }, NOW)).toBe(0);
    expect(holeHoursLeft({ hoursLeft: 3 }, NOW)).toBe(3);
    expect(holeHoursLeft({}, NOW)).toBeNull();
  });
});

describe("normalizers", () => {
  it("fall back to the defaults for anything off the menu", () => {
    expect(normalizeSize("huge")).toBe(DEFAULT_SIZE);
    expect(normalizeSize("large")).toBe("large");
    expect(normalizeHours("3")).toBe(DEFAULT_MIN_HOURS);
    expect(normalizeHours("4")).toBe(4);
    expect(normalizePace("45")).toBe(DEFAULT_PACE);
    expect(normalizePace("90")).toBe(90);
  });
});

describe("usableHoles", () => {
  it("drops J-space exits, holes too small and holes closing soon — and says how many", () => {
    const sigs = [
      thera("Jita"),
      thera("Amarr", { size: "medium" }),
      thera("Rens", { hours: 0.5 }),
      { hub: "thera", hubSystemId: THERA_ID, systemId: 31000123, kspace: false, expiresAt: inH(8) },
    ];
    const r = usableHoles(u, sigs, { minSize: "large", minHours: 1, nowMs: NOW });
    expect(r.edges).toHaveLength(1);
    expect(r.skipped).toEqual({ size: 1, hours: 1, jspace: 1 });
  });
  it("keeps the longer-lived of two holes between the same pair", () => {
    const r = usableHoles(u, [thera("Jita", { hours: 2, sig: "OLD" }), thera("Jita", { hours: 9, sig: "NEW" })], { nowMs: NOW });
    expect(r.edges).toHaveLength(1);
    expect(r.edges[0].sig.signature).toBe("NEW");
  });
});

describe("planGateRoute", () => {
  it("asks for both ends before planning, and names a system it doesn't know", () => {
    expect(planGateRoute(u, { from: "Jita", to: "" }).empty).toBe(true);
    expect(planGateRoute(u, { from: "Jita", to: "Nowhere" }).error).toMatch(/Nowhere/);
    expect(planGateRoute(u, { from: "Jita", to: "jita" }).error).toMatch(/same/);
  });

  it("without a hole list, plans gates only and says the holes weren't checked — never 'no saving'", () => {
    const p = planGateRoute(u, { from: "Jita", to: "Amarr", signatures: null, nowMs: NOW });
    expect(p.holesKnown).toBe(false);
    expect(p.saved).toBeNull();
    expect(p.savedMin).toBeNull();
    expect(verdict(p).text).toMatch(/not checked|isn't loaded/);
  });

  it("under 'prefer high-sec', a longer hole route is called longer, not a saving", () => {
    const tanoo = { ...turnur("Tanoo") };
    const p = planGateRoute(u, { from: "Turnur", to: "Itamo", signatures: [tanoo], safer: true, nowMs: NOW });
    if (p.best.stats.holes && p.saved < 0) {
      expect(p.savedMin).toBeNull();
      expect(verdict(p).tone).toBe("flat");
      expect(verdict(p).text).toMatch(/more jump/);
    } else {
      expect(p.saved).toBeGreaterThanOrEqual(0);
    }
  });

  it("with no holes, is the gate route — the same length as jumpRoute's gateJumps", () => {
    const p = planGateRoute(u, { from: "Jita", to: "Amarr", signatures: [], nowMs: NOW });
    const g = gateJumps(u, u.byName.get("jita"), u.byName.get("amarr"));
    expect(p.gates.stats.jumps).toBe(g);
    expect(p.best).toBe(p.gates);
    expect(p.saved).toBe(0);
    expect(verdict(p).tone).toBe("flat");
  });

  it("cuts through Thera when both ends have a hole, and says what it saves", () => {
    const p = planGateRoute(u, { from: "Jita", to: "1DQ1-A", signatures: [thera("Jita"), thera("1DQ1-A", { sig: "DEF-456", hubSig: "QRS-789" })], pace: 60, nowMs: NOW });
    expect(p.best.rows.map((r) => r.sys.name)).toEqual(["Jita", "Thera", "1DQ1-A"]);
    expect(p.best.stats).toMatchObject({ jumps: 2, holes: 2 });
    expect(p.saved).toBe(p.gates.stats.jumps - 2);
    expect(p.savedMin).toBe(p.saved);
    // Leaving Jita you scan Jita's side; leaving Thera, Thera's side.
    expect(p.best.rows[1].hole.sigHere).toBe("ABC-123");
    expect(p.best.rows[2].hole.sigHere).toBe("QRS-789");
    expect(p.hubs.thera.stats.jumps).toBe(2);
    expect(p.hubs.turnur).toBeNull();
    expect(verdict(p).tone).toBe("good");
  });

  it("never uses a hole too small for the fleet", () => {
    const sigs = [thera("Jita", { size: "medium" }), thera("1DQ1-A", { size: "medium" })];
    const p = planGateRoute(u, { from: "Jita", to: "1DQ1-A", signatures: sigs, minSize: "large", nowMs: NOW });
    expect(p.best.stats.holes).toBe(0);
    expect(p.holes.skipped.size).toBe(2);
  });

  it("uses Turnur's holes as k-space shortcuts", () => {
    const p = planGateRoute(u, { from: "Turnur", to: "1DQ1-A", signatures: [turnur("1DQ1-A")], nowMs: NOW });
    expect(p.best.stats.jumps).toBe(1);
    expect(p.hubs.turnur.stats.jumps).toBe(1);
  });

  it("prefers the gate on a tie", () => {
    // Hole from Turnur to a gate neighbor: the gate is the same one jump.
    const next = u.name[u.gateNbr[u.gateOff[u.byName.get("turnur")]]];
    const p = planGateRoute(u, { from: "Turnur", to: next, signatures: [turnur(next)], nowMs: NOW });
    expect(p.best.stats).toMatchObject({ jumps: 1, holes: 0 });
  });

  it("routes around an avoided system, and lists names it doesn't know", () => {
    const base = planGateRoute(u, { from: "Jita", to: "Amarr", nowMs: NOW });
    const mid = base.gates.rows[3].sys.name;
    const p = planGateRoute(u, { from: "Jita", to: "Amarr", avoid: [mid, "Nowhere"], nowMs: NOW });
    expect(p.gates.rows.map((r) => r.sys.name)).not.toContain(mid);
    expect(p.avoidUnknown).toEqual(["Nowhere"]);
  });

  it("with 'prefer high-sec', enters fewer low/null systems", () => {
    const fast = planGateRoute(u, { from: "Jita", to: "Amarr", nowMs: NOW });
    const safe = planGateRoute(u, { from: "Jita", to: "Amarr", safer: true, nowMs: NOW });
    expect(safe.gates.stats.insecure).toBeLessThanOrEqual(fast.gates.stats.insecure);
    expect(safe.gates.stats.insecure).toBe(0);
  });

  it("flags a hole the fleet would reach with under half an hour left", () => {
    // A slow fleet one gate from Jita reaches its hole 90 s in.
    const sigs = [thera("Jita", { hours: 0.6 }), thera("1DQ1-A")];
    const p = planGateRoute(u, { from: "Perimeter", to: "1DQ1-A", signatures: sigs, minHours: 0.5, pace: 90, nowMs: NOW });
    expect(p.best.rows.find((r) => r.how === "wh").hole.tight).toBe(false);
    const q = planGateRoute(u, { from: "Perimeter", to: "1DQ1-A", signatures: [thera("Jita", { hours: 0.52 }), thera("1DQ1-A")], minHours: 0.5, pace: 90, nowMs: NOW });
    expect(q.best.rows.find((r) => r.how === "wh").hole.tight).toBe(true);
  });

  it("starts in Thera when asked", () => {
    const p = planGateRoute(u, { from: "Thera", to: "Jita", signatures: [thera("Jita")], nowMs: NOW });
    expect(p.best.rows.map((r) => r.sys.name)).toEqual(["Thera", "Jita"]);
    expect(p.gates).toBeNull();
    expect(verdict(p).text).toMatch(/Only reachable/);
  });
});

describe("searchRoute", () => {
  it("never passes through Zarzakh", () => {
    const z = u.index.get(30100000);
    const found = searchRoute(u, u.byName.get("jita"), u.byName.get("amarr"));
    expect(found.path.slice(1, -1)).not.toContain(z);
  });
});

describe("routeText", () => {
  it("writes a headline and a line per system, naming the signature to scan", () => {
    const p = planGateRoute(u, { from: "Jita", to: "1DQ1-A", signatures: [thera("Jita"), thera("1DQ1-A")], nowMs: NOW });
    const t = routeText(p.best).split("\n");
    expect(t[0]).toBe("Jita → 1DQ1-A: 2 jumps, 2 wormholes");
    expect(t[2]).toMatch(/^1\. Thera \(-1\.0\) ← wormhole ABC-123 in Jita, L, 10\.0h left$/);
  });
});

describe("fmtDuration", () => {
  it("reads minutes, then hours", () => {
    expect(fmtDuration(45)).toBe("45m");
    expect(fmtDuration(65)).toBe("1h 05m");
    expect(fmtDuration(null)).toBe("—");
  });
});
