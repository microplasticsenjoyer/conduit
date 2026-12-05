import { describe, it, expect } from "vitest";
import {
  projectUniverse, regionCentroids, secBandPaths, dotRadius, killScale, routeFrame, dangerDots, dangerRadius, pathPoints, polyline,
  gatePaths, arcFor, arcPath, framePad, regionLabels, ARC_BEND,
} from "./jumpMap.js";
import { buildUniverse, indexOfName, distance } from "./jumpRoute.js";
import * as U from "../lib/jumpUniverse.js";

const u = buildUniverse(U);
const proj = projectUniverse(u);
const at = (name) => indexOfName(u, name);

describe("projectUniverse", () => {
  it("is New Eden from above, north up (z negated), in light years", () => {
    const jita = at("Jita");
    const amarr = at("Amarr");
    expect(proj.px[jita]).toBe(u.x[jita]);
    expect(proj.py[jita]).toBe(-u.z[jita]);
    // Jita sits north-east of Amarr on every map of New Eden.
    expect(proj.py[jita]).toBeLessThan(proj.py[amarr]);
    expect(proj.px[jita]).toBeGreaterThan(proj.px[amarr]);
  });
  it("bounds every system, and is cached per universe", () => {
    const b = proj.bounds;
    for (let i = 0; i < u.n; i += 97) {
      expect(proj.px[i]).toBeGreaterThan(b.x);
      expect(proj.px[i]).toBeLessThan(b.x + b.w);
      expect(proj.py[i]).toBeGreaterThan(b.y);
      expect(proj.py[i]).toBeLessThan(b.y + b.h);
    }
    expect(projectUniverse(u)).toBe(proj);
  });
});

describe("background", () => {
  it("draws every system exactly once, one path per security colour", () => {
    const bands = secBandPaths(u, proj, 0.05);
    expect(bands.reduce((s, b) => s + b.count, 0)).toBe(u.n);
    expect(bands.length).toBeLessThanOrEqual(11);
    for (const b of bands) expect((b.d.match(/M/g) || []).length).toBe(b.count);
  });
  it("draws each system as a filled circle, never a zero-length stroke", () => {
    // Zero-length round-capped strokes ("h0") render as long streaks in some
    // GPU renderers (0.141.1); every dot must be two real arcs.
    const r = 0.05;
    const bands = secBandPaths(u, proj, r);
    for (const b of bands) {
      expect(b.d).not.toMatch(/h0|l0 0|L/);
      expect((b.d.match(/a/g) || []).length).toBe(2 * b.count);
    }
    const jita = at("Jita");
    const band = bands.find((b) => b.d.includes(`M${Math.round((proj.px[jita] - r) * 1000) / 1000} ${Math.round(proj.py[jita] * 1000) / 1000}a`));
    expect(band).toBeTruthy();
    expect(band.d).toContain("a0.05 0.05 0 1 0 0.1 0a0.05 0.05 0 1 0 -0.1 0z");
  });
  it("sizes the dots in quarter-octave steps of the zoom", () => {
    expect(dotRadius(1)).toBeCloseTo(1.1);
    expect(dotRadius(0.1)).toBeGreaterThan(0.1 * 1.1 / 1.1);
    expect(dotRadius(0.1)).toBeLessThan(0.1 * 1.1 * 1.1);
    // A small zoom change inside one step doesn't rebuild the paths.
    expect(dotRadius(0.1)).toBe(dotRadius(0.101));
    expect(dotRadius(0)).toBe(0);
    expect(dotRadius(null)).toBe(0);
  });
  it("labels every region at the middle of its systems", () => {
    const regions = regionCentroids(u, proj);
    expect(regions.length).toBe(new Set(u.region).size);
    const forge = regions.find((r) => r.name === "The Forge");
    expect(forge.count).toBeGreaterThan(50);
    // Jita is in The Forge, and its centroid is within a few light years of it.
    expect(Math.hypot(forge.x - proj.px[at("Jita")], forge.y - proj.py[at("Jita")])).toBeLessThan(10);
  });
});

describe("gatePaths", () => {
  const g = gatePaths(u, proj);
  const segments = (d) => (d.match(/M/g) || []).length;
  it("draws every stargate once, split at region borders", () => {
    expect(g.innerCount + g.crossCount).toBe(U.GATES.length / 2);
    expect(segments(g.inner)).toBe(g.innerCount);
    expect(segments(g.cross)).toBe(g.crossCount);
    let cross = 0;
    for (let k = 0; k < u.gateA.length; k++) if (u.region[u.gateA[k]] !== u.region[u.gateB[k]]) cross++;
    expect(g.crossCount).toBe(cross);
    expect(cross).toBeGreaterThan(300); // ~370 gates join two regions
  });
  it("is cached per universe", () => {
    expect(gatePaths(u, proj)).toBe(g);
  });
});

describe("arcs", () => {
  it("bow to the left of travel, the apex half the bend off the line", () => {
    // Heading north on screen (y down): left is west.
    const a = arcFor({ x: 0, y: 0 }, { x: 0, y: -10 });
    expect(a.nx).toBeCloseTo(-1, 9);
    expect(a.apex.x).toBeCloseTo((-10 * ARC_BEND) / 2, 9);
    expect(a.apex.y).toBeCloseTo(-5, 9);
    expect(a.c.x).toBeCloseTo(-10 * ARC_BEND, 9);
    // The way back bows the other side, so a there-and-back isn't one line.
    expect(arcFor({ x: 0, y: -10 }, { x: 0, y: 0 }).apex.x).toBeGreaterThan(0);
  });
  it("survives a zero-length jump", () => {
    const a = arcFor({ x: 1, y: 2 }, { x: 1, y: 2 });
    expect(a.apex).toEqual({ x: 1, y: 2 });
  });
  it("draws a whole route as one path of curves", () => {
    expect(arcPath([{ x: 0, y: 0 }, { x: 0, y: -10 }, { x: 10, y: -10 }])).toBe("M0 0Q-2.5 -5 0 -10Q5 -12.5 10 -10");
    expect(arcPath([])).toBe("");
  });
  it("stays inside the route's frame, for any leg up to the range", () => {
    const range = 10;
    const stops = ["Huola", "Auner", "Tasti", "Eruka"].map(at);
    for (let k = 1; k < stops.length; k++) expect(distance(u, stops[k - 1], stops[k])).toBeLessThanOrEqual(range);
    const f = routeFrame(proj, stops, framePad(range));
    const pts = pathPoints(proj, stops);
    for (let k = 1; k < pts.length; k++) {
      const { apex } = arcFor(pts[k - 1], pts[k]);
      expect(apex.x).toBeGreaterThan(f.x);
      expect(apex.x).toBeLessThan(f.x + f.w);
      expect(apex.y).toBeGreaterThan(f.y);
      expect(apex.y).toBeLessThan(f.y + f.h);
    }
  });
  it("pads by 0.3 of a range, never under 2 LY — more than an arc ever bows", () => {
    expect(framePad(10)).toBe(3);
    expect(framePad(5)).toBe(2);
    expect(framePad(undefined)).toBe(2);
    expect(ARC_BEND / 2).toBeLessThan(0.3);
  });
});

describe("regionLabels", () => {
  const regions = regionCentroids(u, proj);
  const boxes = (list, fs) =>
    list.map((r) => {
      const half = (r.name.length * 0.72 * fs) / 2;
      return { x0: r.x - half, x1: r.x + half, y0: r.y - fs * 0.85, y1: r.y + fs * 0.25, name: r.name };
    });
  it("never lets two names overlap, at any size", () => {
    for (const fs of [0.3, 1, 2.5, 6]) {
      const b = boxes(regionLabels(regions, fs), fs);
      for (let i = 0; i < b.length; i++) {
        for (let j = i + 1; j < b.length; j++) {
          const o = b[i].x0 < b[j].x1 && b[j].x0 < b[i].x1 && b[i].y0 < b[j].y1 && b[j].y0 < b[i].y1;
          if (o) throw new Error(`${b[i].name} overlaps ${b[j].name} at ${fs}`);
        }
      }
    }
  });
  it("keeps the biggest regions first and drops names as the type grows", () => {
    const biggest = [...regions].sort((a, b) => b.count - a.count)[0].name;
    expect(regionLabels(regions, 6).map((r) => r.name)).toContain(biggest);
    expect(regionLabels(regions, 6).length).toBeLessThan(regionLabels(regions, 0.3).length);
    expect(regionLabels(regions, 0.05).length).toBe(regions.length);
  });
});

describe("routeFrame", () => {
  it("holds every stop plus one range of padding", () => {
    const stops = ["Huola", "Auner", "Tasti", "Eruka"].map(at);
    const f = routeFrame(proj, stops, 10);
    for (const i of stops) {
      expect(proj.px[i] - f.x).toBeGreaterThanOrEqual(10 - 1e-9);
      expect(f.x + f.w - proj.px[i]).toBeGreaterThanOrEqual(10 - 1e-9);
      expect(proj.py[i] - f.y).toBeGreaterThanOrEqual(10 - 1e-9);
      expect(f.y + f.h - proj.py[i]).toBeGreaterThanOrEqual(10 - 1e-9);
    }
  });
  it("is never smaller than the minimum, centred on the route", () => {
    const f = routeFrame(proj, [at("Jita")], 0, { minSize: 8 });
    expect(f.w).toBe(8);
    expect(f.h).toBe(8);
    expect(f.x + f.w / 2).toBeCloseTo(proj.px[at("Jita")], 9);
  });
  it("falls back to all of New Eden with no route", () => {
    expect(routeFrame(proj, [], 5)).toEqual(proj.bounds);
  });
});

describe("dangerDots", () => {
  const tama = U.SYSTEMS[30002813] ? 30002813 : null;
  const frame = routeFrame(proj, [at("Tama")], 10);
  it("draws nothing without a kill reading — and says so, rather than 'quiet'", () => {
    expect(dangerDots(u, proj, null, frame)).toEqual({ known: false, dots: [] });
    const none = { window: { killHours: 0, jumpHours: 3 }, systems: { [tama]: [9, 0, 10, 0, 0] } };
    expect(dangerDots(u, proj, none, frame)).toEqual({ known: false, dots: [] });
  });
  it("draws systems with kills in view, busiest first, never a zero", () => {
    const amarr = U.SYSTEMS[30002187] ? 30002187 : null; // far from Tama
    const payload = {
      window: { killHours: 24, jumpHours: 24 },
      systems: { [tama]: [3, 1, 400, 1, 0], 30002812: [9, 0, 50, 0, 0], 30002814: [0, 0, 900, 0, 0], [amarr]: [40, 0, 0, 0, 0] },
    };
    const { known, dots } = dangerDots(u, proj, payload, frame);
    expect(known).toBe(true);
    const names = dots.map((d) => u.name[d.index]);
    expect(names).toContain("Tama");
    expect(names).not.toContain("Amarr");
    expect(dots.every((d) => d.kills > 0)).toBe(true);
    for (let k = 1; k < dots.length; k++) expect(dots[k - 1].kills).toBeGreaterThanOrEqual(dots[k].kills);
    expect(dots.find((d) => u.name[d.index] === "Tama").hot).toBe(true);
  });
  it("honours its cap", () => {
    const systems = {};
    for (const id of Object.keys(U.SYSTEMS).slice(0, 2000)) systems[id] = [1, 0, 0, 0, 0];
    const all = { window: { killHours: 24, jumpHours: 24 }, systems };
    expect(dangerDots(u, proj, all, proj.bounds, { cap: 50 }).dots).toHaveLength(50);
  });
  it("grows with kills, but not without limit", () => {
    expect(dangerRadius(0)).toBeLessThan(dangerRadius(4));
    expect(dangerRadius(10000)).toBe(dangerRadius(100000));
  });
});

describe("paths", () => {
  it("maps indices to points and points to a polyline", () => {
    const pts = pathPoints(proj, [at("Huola"), at("Auner")]);
    expect(pts[0]).toEqual({ x: proj.px[at("Huola")], y: proj.py[at("Huola")] });
    expect(polyline([{ x: 1.23456, y: -2 }, { x: 3, y: 4.5 }])).toBe("1.235,-2 3,4.5");
  });
});

describe("killScale", () => {
  it("keeps kill rings full size at the route's frame or closer", () => {
    expect(killScale(40, 40)).toBe(1);
    expect(killScale(40, 10)).toBe(1);
  });
  it("shrinks them with the zoom once zoomed out past the route, to a floor", () => {
    expect(killScale(40, 80)).toBe(0.5);
    expect(killScale(40, 400)).toBe(0.35);
    expect(killScale(40, 400, 0.2)).toBe(0.2);
  });
  it("is full size when a size is unknown", () => {
    expect(killScale(0, 40)).toBe(1);
    expect(killScale(40, NaN)).toBe(1);
  });
});
