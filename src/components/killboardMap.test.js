import { describe, it, expect } from "vitest";
import { layoutNeighbours, widestGapMidpoint, mapBox, MAP_GEOM, secBand, fmtSec } from "./killboardMap.js";

const at = (id, dx, dy, extra = {}) => ({ id, name: `S${id}`, security: 0.5, dx, dy, ...extra });

describe("widestGapMidpoint", () => {
  it("picks north with nothing placed", () => {
    expect(widestGapMidpoint([])).toBe(0);
  });

  it("goes opposite a single node", () => {
    expect(widestGapMidpoint([90])).toBe(270);
  });

  it("finds the middle of the widest gap, wrap included", () => {
    // 0 and 90 leave a 270° gap from 90 round to 360 — its midpoint is 225.
    expect(widestGapMidpoint([0, 90])).toBeCloseTo(225);
  });
});

describe("layoutNeighbours", () => {
  it("keeps the true bearing of a same-region gate", () => {
    // dy is negative for a system further north in the region box.
    const [n] = layoutNeighbours([at(1, 0, -100)]);
    expect(n.angle).toBeCloseTo(0);
    expect(n.known).toBe(true);
  });

  it("reads east, south and west the way the map draws them", () => {
    const [e, s, w] = layoutNeighbours([at(1, 100, 0), at(2, 0, 100), at(3, -100, 0)])
      .sort((a, b) => a.id - b.id);
    expect(e.angle).toBeCloseTo(90);
    expect(s.angle).toBeCloseTo(180);
    expect(w.angle).toBeCloseTo(270);
  });

  it("marks a cross-region gate as unplaced and fills a free arc with it", () => {
    const out = layoutNeighbours([at(1, 0, -100), at(2, null, null)]);
    const cross = out.find((n) => n.id === 2);
    expect(cross.known).toBe(false);
    expect(Number.isFinite(cross.angle)).toBe(true);
    // Placed away from the one node we do know the bearing of.
    expect(Math.abs(cross.angle - 0)).toBeGreaterThan(30);
  });

  it("pushes overlapping neighbours apart so their labels don't collide", () => {
    // Three gates within two degrees of each other.
    const out = layoutNeighbours([at(1, 0, -100), at(2, 2, -100), at(3, -2, -100)]);
    const angles = out.map((n) => n.angle).sort((a, b) => a - b);
    const gaps = angles.slice(1).map((a, i) => a - angles[i]);
    expect(Math.min(...gaps)).toBeGreaterThan(20);
  });

  it("spaces evenly rather than failing when there are more gates than room", () => {
    const many = Array.from({ length: 12 }, (_, i) => at(i, 1, -100));
    const out = layoutNeighbours(many);
    expect(out).toHaveLength(12);
    expect(new Set(out.map((n) => Math.round(n.angle))).size).toBeGreaterThan(8);
  });

  it("handles no neighbours at all — a dead-end or a J-space system", () => {
    expect(layoutNeighbours([])).toEqual([]);
    expect(layoutNeighbours(undefined)).toEqual([]);
  });
});

describe("secBand", () => {
  it("splits on EVE's rounded boundary", () => {
    expect(secBand(0.5)).toBe("high");
    expect(secBand(0.45)).toBe("high");
    expect(secBand(0.4)).toBe("low");
    expect(secBand(0.1)).toBe("low");
    expect(secBand(0)).toBe("null");
    expect(secBand(-0.9)).toBe("null");
    expect(secBand(null)).toBe("unknown");
  });
});

describe("fmtSec", () => {
  it("prints one decimal, and a dash for nothing", () => {
    expect(fmtSec(0.945)).toBe("0.9");
    expect(fmtSec(-1)).toBe("-1.0");
    expect(fmtSec(null)).toBe("—");
  });
});

describe("mapBox", () => {
  const g = MAP_GEOM;
  const node = (name, angle) => ({ id: 1, name, angle });

  it("uses the minimum box for a map of short names", () => {
    const box = mapBox([node("Huola", 0), node("Otelen", 180)]);
    expect(box.w).toBe(g.minWidth + g.pad * 2);
    expect(box.cx).toBe(box.w / 2);
    expect(box.h).toBe(g.height);
  });

  it("widens for a long name on a flank, so it isn't clipped", () => {
    const wide = mapBox([node("Tash-Murkon Prime", 270)]);   // due west
    expect(wide.w).toBeGreaterThan(g.minWidth + g.pad * 2);
    // The label must fit between the centre and the box edge.
    const reach = g.r + g.labelGap + "Tash-Murkon Prime".length * g.charW;
    expect(wide.cx).toBeGreaterThanOrEqual(reach);
  });

  it("does not widen for a long name pointing straight up — it costs no width there", () => {
    const north = mapBox([node("Tash-Murkon Prime", 0)]);
    const west = mapBox([node("Tash-Murkon Prime", 270)]);
    expect(north.w).toBeLessThan(west.w);
  });

  it("makes room for the home system's own centred label", () => {
    const long = "A".repeat(80);
    expect(mapBox([], long).w).toBeGreaterThan(long.length * g.charW);
  });

  it("returns a usable box with no nodes at all", () => {
    const box = mapBox([]);
    expect(box.w).toBeGreaterThan(0);
    expect(box.r).toBe(g.r);
  });
});
