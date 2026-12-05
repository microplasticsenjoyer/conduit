import { describe, it, expect } from "vitest";
import { buildEft, buildFitWheel, layoutWheel, slotAngle, polar, FIT_RACKS, WHEEL } from "./killboardFit.js";

// The fit shape /api/killboard/kill/:id returns: slot groups in SLOT_ORDER,
// each item carrying destroyed + dropped quantities.
const fit = [
  { slot: "high", items: [{ name: "Drone Link Augmentor I", qtyDestroyed: 2, qtyDropped: 0 }] },
  { slot: "med", items: [{ name: "5MN Cold-Gas Enduring Microwarpdrive", qtyDestroyed: 0, qtyDropped: 1 }] },
  { slot: "low", items: [{ name: "AE-K Compact Drone Damage Amplifier", qtyDestroyed: 2, qtyDropped: 1 }] },
  { slot: "rig", items: [{ name: "Small Processor Overclocking Unit I", qtyDestroyed: 1, qtyDropped: 0 }] },
  { slot: "drone", items: [{ name: "Hobgoblin II", qtyDestroyed: 3, qtyDropped: 2 }] },
  { slot: "cargo", items: [{ name: "Noise-5 'Needlejack' Filament", qtyDestroyed: 1, qtyDropped: 0 }] },
];

describe("buildEft", () => {
  it("opens with the [Ship, Name] header EFT requires", () => {
    expect(buildEft("Algos", fit).split("\n")[0]).toBe("[Algos, Algos]");
    expect(buildEft("Algos", fit, { title: "kill 42" }).split("\n")[0]).toBe("[Algos, kill 42]");
  });

  it("orders racks low → mid → high → rig, which is how EFT reads them", () => {
    const lines = buildEft("Algos", fit).split("\n").filter(Boolean);
    const at = (name) => lines.findIndex((l) => l.startsWith(name));
    expect(at("AE-K")).toBeLessThan(at("5MN"));
    expect(at("5MN")).toBeLessThan(at("Drone Link"));
    expect(at("Drone Link")).toBeLessThan(at("Small Processor"));
  });

  it("repeats modules one per line — EFT counts lines to count slots", () => {
    const lines = buildEft("Algos", fit).split("\n");
    expect(lines.filter((l) => l === "AE-K Compact Drone Damage Amplifier")).toHaveLength(3);
    expect(lines.filter((l) => l === "Drone Link Augmentor I")).toHaveLength(2);
  });

  it("stacks drones and cargo as xN, merging destroyed with dropped", () => {
    const lines = buildEft("Algos", fit).split("\n");
    expect(lines).toContain("Hobgoblin II x5");
    expect(lines).toContain("Noise-5 'Needlejack' Filament");
  });

  it("separates every block with a blank line", () => {
    const text = buildEft("Algos", fit);
    expect(text).toContain("\n\n");
    expect(text.split("\n\n").length).toBe(7); // header + 4 racks + drones + cargo
  });

  it("leaves out items it could not place in a rack", () => {
    const withOther = [...fit, { slot: "other", items: [{ name: "Mystery Thing", qtyDestroyed: 1, qtyDropped: 0 }] }];
    expect(buildEft("Algos", withOther)).not.toContain("Mystery Thing");
  });

  it("returns nothing without a hull name, and survives an empty fit", () => {
    expect(buildEft("", fit)).toBe("");
    expect(buildEft(null, fit)).toBe("");
    expect(buildEft("Capsule", [])).toBe("[Capsule, Capsule]");
    expect(buildEft("Capsule", null)).toBe("[Capsule, Capsule]");
  });

  it("counts a zero-quantity item as one rather than dropping it", () => {
    const odd = [{ slot: "low", items: [{ name: "Damage Control II", qtyDestroyed: 0, qtyDropped: 0 }] }];
    expect(buildEft("Rifter", odd).split("\n")).toContain("Damage Control II");
  });
});

describe("polar", () => {
  it("puts 0° at 12 o'clock and runs clockwise", () => {
    const up = polar(100, 100, 50, 0);
    expect(up.x).toBeCloseTo(100);
    expect(up.y).toBeCloseTo(50);          // SVG y grows downward, so up is -y
    const right = polar(100, 100, 50, 90);
    expect(right.x).toBeCloseTo(150);
    expect(right.y).toBeCloseTo(100);
  });
});

describe("slotAngle", () => {
  const high = FIT_RACKS.find((r) => r.key === "high");
  const rig = FIT_RACKS.find((r) => r.key === "rig");

  it("centres a lone slot on the rack's centre", () => {
    expect(slotAngle(high, 1, 1, 0)).toBeCloseTo(0);
    expect(slotAngle(rig, 1, 1)).toBeCloseTo(rig.center);
  });

  it("spaces a rack evenly", () => {
    const angles = [1, 2, 3, 4].map((i) => slotAngle(high, i, 4, 0));
    const gaps = angles.slice(1).map((a, i) => a - angles[i]);
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeCloseTo(0);
  });

  it("holds one pitch whatever the count, until the rack runs out of arc", () => {
    // The whole point of the constant pitch: two mids sit a slot apart, not a
    // slot and a half, so they read as neighbours of the highs beside them.
    const pitch = (n) => slotAngle(rig, 2, n) - slotAngle(rig, 1, n);
    expect(pitch(2)).toBeCloseTo(pitch(3));
    expect(pitch(7)).toBeLessThan(pitch(2));            // 7 rigs won't fit at it
    expect(rig.maxSpan / 7).toBeCloseTo(pitch(7));      // so they fill the arc
  });
});

describe("layoutWheel", () => {
  const gapBetween = (a, b) => b.arcFrom - a.arcTo;

  it("packs low → high → mid around one ring, a rack-gap apart", () => {
    const g = layoutWheel({ high: 4, med: 3, low: 3 });
    expect(gapBetween(g.low, g.high)).toBeCloseTo(WHEEL.rackGap);
    expect(gapBetween(g.high, g.med)).toBeCloseTo(WHEEL.rackGap);
  });

  it("keeps High centred on 12 o'clock whatever the fit", () => {
    for (const counts of [{ high: 1, med: 1, low: 1 }, { high: 8, med: 2, low: 6 }, { high: 3, med: 8, low: 1 }]) {
      const { high } = layoutWheel(counts);
      expect(high.arcFrom + high.arcTo).toBeCloseTo(0);
    }
  });

  it("gives every rack on the ring the same pitch and slot size", () => {
    const g = layoutWheel({ high: 8, med: 2, low: 5 });
    expect(g.med.pitch).toBeCloseTo(g.high.pitch);
    expect(g.low.pitch).toBeCloseTo(g.high.pitch);
    expect(g.med.box).toBeCloseTo(g.high.box);
  });

  it("leaves the bottom of the ring open even on a full battleship", () => {
    const g = layoutWheel({ high: 8, med: 8, low: 8 });
    expect(g.med.arcTo - g.low.arcFrom).toBeLessThanOrEqual(WHEEL.maxArc + 0.001);
  });

  it("still centres the run when a mail has no high slots at all", () => {
    const g = layoutWheel({ med: 3, low: 3 });
    expect(g.low.arcFrom + g.med.arcTo).toBeCloseTo(0);
  });

  it("shrinks slots rather than overlapping them when a rack runs out of arc", () => {
    const rig = FIT_RACKS.find((r) => r.key === "rig");
    const g = layoutWheel({ rig: 7 });
    const chord = 2 * rig.radius * Math.sin((g.rig.pitch * Math.PI) / 360);
    expect(g.rig.box).toBeLessThan(rig.box);
    expect(g.rig.box).toBeLessThanOrEqual(chord);
  });
});

describe("buildFitWheel", () => {
  const mod = (name, slotIndex, extra = {}) => ({
    typeId: 1, name, slotIndex, qtyDestroyed: 1, qtyDropped: 0, value: 100, ...extra,
  });

  it("seats each module on the slot its flag named, leaving the gaps empty", () => {
    const wheel = buildFitWheel([
      { slot: "high", items: [mod("Blaster", 4), mod("Neut", 1)] },
    ]);
    expect(wheel).toHaveLength(1);
    const high = wheel[0];
    expect(high.count).toBe(4);          // drawn out to the highest slot used
    expect(high.filled).toBe(2);
    expect(high.slots.map((s) => s.item?.name ?? null)).toEqual(["Neut", null, null, "Blaster"]);
  });

  it("does not invent slots past the last module — a killmail has no rack sizes", () => {
    const wheel = buildFitWheel([{ slot: "high", items: [mod("Blaster", 1)] }]);
    expect(wheel[0].count).toBe(1);
  });

  it("keeps racks in wheel order and ignores non-rack groups", () => {
    const wheel = buildFitWheel([
      { slot: "cargo", items: [mod("Cap Booster", null)] },
      { slot: "drone", items: [mod("Hobgoblin", null)] },
      { slot: "low", items: [mod("Damage Control", 1)] },
      { slot: "high", items: [mod("Blaster", 1)] },
      { slot: "other", items: [mod("Mystery", null)] },
    ]);
    expect(wheel.map((r) => r.key)).toEqual(["high", "low"]);
  });

  it("gives a module with no usable slot index the first free position", () => {
    const wheel = buildFitWheel([
      { slot: "med", items: [mod("Web", 2), mod("Scram", null), mod("Point", 99)] },
    ]);
    const seated = wheel[0].slots.filter((s) => s.item).map((s) => s.item.name);
    expect(seated).toContain("Scram");
    expect(seated).toContain("Point");
    expect(wheel[0].filled).toBe(3);
  });

  it("marks a rack whose module dropped so the wheel can tint it", () => {
    const wheel = buildFitWheel([
      { slot: "rig", items: [mod("Trimark", 1, { qtyDestroyed: 0, qtyDropped: 1 })] },
    ]);
    expect(wheel[0].slots[0].item.qtyDropped).toBe(1);
  });

  it("renders nothing for a pod or an empty fit", () => {
    expect(buildFitWheel([])).toEqual([]);
    expect(buildFitWheel(null)).toEqual([]);
    expect(buildFitWheel([{ slot: "cargo", items: [mod("Corpse", null)] }])).toEqual([]);
  });

  // A charge shares its module's flag — that is how EVE records "loaded in this
  // slot". Read as two modules it turns a 3-slot frigate into a 5-slot one.
  it("hangs a loaded charge off its module instead of taking a slot of its own", () => {
    const wheel = buildFitWheel([{ slot: "high", items: [
      mod("Pulse Laser II", 1, { value: 712_100 }),
      mod("Multifrequency S", 1, { value: 255_000 }),
      mod("Pulse Laser II", 2, { value: 712_100 }),
      mod("Multifrequency S", 2, { value: 255_000 }),
      mod("Nosferatu II", 3, { value: 1_590_000 }),
    ] }]);
    const high = wheel[0];
    expect(high.count).toBe(3);
    expect(high.filled).toBe(3);
    expect(high.slots.map((s) => s.item.name)).toEqual(["Pulse Laser II", "Pulse Laser II", "Nosferatu II"]);
    expect(high.slots.map((s) => s.charges.map((c) => c.name))).toEqual([["Multifrequency S"], ["Multifrequency S"], []]);
  });

  it("takes the dearest item in a slot as the module — a gun outprices its ammo", () => {
    const wheel = buildFitWheel([{ slot: "med", items: [
      mod("Nanite Repair Paste", 1, { value: 900 }),
      mod("Ancillary Armor Repairer", 1, { value: 2_000_000 }),
    ] }]);
    expect(wheel[0].slots[0].item.name).toBe("Ancillary Armor Repairer");
    expect(wheel[0].slots[0].charges[0].name).toBe("Nanite Repair Paste");
  });

  it("takes no charges on racks that can't hold them, seating the extra instead", () => {
    // Rigs and subsystems load nothing, so a second item on that flag is a
    // module needing a home, not ammo — and must not vanish off the wheel.
    const wheel = buildFitWheel([{ slot: "rig", items: [mod("Trimark", 1), mod("Trimark", 1)] }]);
    expect(wheel[0].filled).toBe(2);
    expect(wheel[0].slots.every((s) => s.charges.length === 0)).toBe(true);
  });
});

// The wheel's numbers are sized against each other, and a change to one can put
// two of them on the same pixel. Nothing else would catch that: every helper
// here would still return a number, and the page would still render.
describe("wheel geometry", () => {
  const C = WHEEL.size / 2;
  const rack = (slot, n, charges = 0) => ({
    slot,
    items: Array.from({ length: n }, (_, i) => [
      { typeId: 1, name: "module", slotIndex: i + 1, qtyDestroyed: 1, qtyDropped: 0, value: 100 },
      ...Array.from({ length: charges }, () => (
        { typeId: 2, name: "ammo", slotIndex: i + 1, qtyDestroyed: 1, qtyDropped: 0, value: 5 })),
    ]).flat(),
  });

  // Circles clear each other by their radii; a label is a box, so it clears one
  // by the distance from the circle's centre to the nearest point on the box.
  const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) >= a.r + b.r;
  const clearOf = (c, box) => Math.hypot(
    Math.max(Math.abs(c.x - box.x) - box.w / 2, 0),
    Math.max(Math.abs(c.y - box.y) - box.h / 2, 0),
  ) >= c.r;

  const draw = (groups) => {
    const circles = [];
    const labels = [];
    for (const rk of buildFitWheel(groups)) {
      for (const s of rk.slots) {
        circles.push({ ...polar(C, C, rk.radius, s.angle), r: rk.box / 2, tag: `${rk.key}${s.index}` });
        s.charges.forEach((_, i) => circles.push({
          ...polar(C, C, rk.chargeRadius, s.angle + (i - (s.charges.length - 1) / 2) * rk.pitch * 0.5),
          r: rk.chargeBox / 2, tag: `${rk.key}${s.index} ammo`,
        }));
      }
      // Roughly what the 10px mono label measures, rounded up rather than down.
      labels.push({
        ...polar(C, C, rk.labelRadius, (rk.arcFrom + rk.arcTo) / 2),
        w: rk.label.length * 7, h: 12, tag: rk.label,
      });
    }
    return { circles, labels };
  };

  const combos = [];
  for (const nh of [1, 2, 4, 6, 8]) for (const nm of [1, 3, 5, 8]) for (const nl of [1, 3, 5, 8]) {
    for (const nr of [0, 2, 3, 7]) for (const ns of [0, 4]) for (const ch of [0, 1]) {
      combos.push({ nh, nm, nl, nr, ns, ch });
    }
  }

  it("never overlaps two slots, a slot and a label, or a slot and the hull", () => {
    const fails = [];
    for (const { nh, nm, nl, nr, ns, ch } of combos) {
      const groups = [rack("high", nh, ch), rack("med", nm, ch), rack("low", nl, ch)];
      if (nr) groups.push(rack("rig", nr));
      if (ns) groups.push(rack("subsystem", ns));
      const { circles, labels } = draw(groups);
      const at = `${nh}/${nm}/${nl} rig${nr} sub${ns} ammo${ch}`;

      for (let i = 0; i < circles.length; i += 1) {
        const c = circles[i];
        for (let j = i + 1; j < circles.length; j += 1) {
          if (!apart(c, circles[j])) fails.push(`${at}: ${c.tag} overlaps ${circles[j].tag}`);
        }
        for (const l of labels) if (!clearOf(c, l)) fails.push(`${at}: ${c.tag} overlaps label ${l.tag}`);
        if (Math.hypot(c.x - C, c.y - C) - c.r < WHEEL.hull) fails.push(`${at}: ${c.tag} covers the hull`);
      }
    }
    expect(fails.slice(0, 5)).toEqual([]);
  });

  it("keeps every slot and label inside the viewBox", () => {
    const fails = [];
    for (const { nh, nm, nl, nr, ns, ch } of combos) {
      const groups = [rack("high", nh, ch), rack("med", nm, ch), rack("low", nl, ch)];
      if (nr) groups.push(rack("rig", nr));
      if (ns) groups.push(rack("subsystem", ns));
      const { circles, labels } = draw(groups);
      const at = `${nh}/${nm}/${nl} rig${nr} sub${ns}`;
      for (const c of circles) {
        if (Math.min(c.x, c.y) - c.r < 0 || Math.max(c.x, c.y) + c.r > WHEEL.size) fails.push(`${at}: ${c.tag}`);
      }
      for (const l of labels) {
        if (l.x - l.w / 2 < 0 || l.y - l.h / 2 < 0 || l.x + l.w / 2 > WHEEL.size || l.y + l.h / 2 > WHEEL.size) {
          fails.push(`${at}: label ${l.tag}`);
        }
      }
    }
    expect(fails.slice(0, 5)).toEqual([]);
  });

  it("keeps the label band clear between the hull and the inner ring", () => {
    // The inner labels live in the gap between the bezel and the rig slots —
    // the tightest space on the wheel, and the one a radius change closes first.
    for (const key of ["rig", "subsystem"]) {
      const r = FIT_RACKS.find((x) => x.key === key);
      expect(r.labelRadius - 6).toBeGreaterThan(WHEEL.hull);
      expect(r.labelRadius + 6).toBeLessThan(r.radius - r.box / 2);
    }
  });
});
