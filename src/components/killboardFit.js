// EFT-format export for a killmail's fit — the text Pyfa (and the in-game
// fitting window) imports. React-free so it's unit-testable.
//
// The endpoint hands back `fit` as [{ slot, items: [{ name, qtyDestroyed,
// qtyDropped }] }] in SLOT_ORDER; EFT wants its own order and its own idea of
// how a line is written, so this is a translation, not a serialisation.

// EFT reads slots positionally, low first. Getting this order wrong doesn't
// error — Pyfa just puts modules in the wrong racks — so it is spelled out.
const EFT_SLOTS = ["low", "med", "high", "rig", "subsystem"];
// Written as "Name xN" after the module block, in this order.
const EFT_STACKED = ["drone", "cargo"];

const qtyOf = (it) => Math.max(1, (Number(it?.qtyDestroyed) || 0) + (Number(it?.qtyDropped) || 0));

// A killmail records what was *aboard*, not what was fitted, so anything the
// slot grouping couldn't place ("other") is left out rather than guessed into a
// rack: a fit that fails to import is more useful than one that imports wrong.
export function buildEft(shipName, fit, { title } = {}) {
  const ship = (shipName || "").trim();
  if (!ship) return "";
  const bySlot = new Map((fit || []).map((g) => [g.slot, g.items || []]));

  const lines = [`[${ship}, ${title || ship}]`];

  for (const slot of EFT_SLOTS) {
    const items = bySlot.get(slot);
    if (!items?.length) continue;
    lines.push("");
    // Modules are one line each — a stack of three damage amplifiers is three
    // lines, because EFT counts lines to know how many slots are used.
    for (const it of items) for (let i = 0; i < qtyOf(it); i += 1) lines.push(it.name);
  }

  for (const slot of EFT_STACKED) {
    const items = bySlot.get(slot);
    if (!items?.length) continue;
    lines.push("");
    // Drones and cargo are quantities, not slots, so identical entries collapse
    // to one "xN" line — killmails split a stack across destroyed and dropped.
    const merged = new Map();
    for (const it of items) merged.set(it.name, (merged.get(it.name) || 0) + qtyOf(it));
    for (const [name, n] of merged) lines.push(n > 1 ? `${name} x${n}` : name);
  }

  return lines.join("\n");
}

/* ── Fitting wheel ─────────────────────────────────────────────────────────
   Geometry for the in-game-style fitting circle, modelled on the one zKillboard
   and the in-game fitting window draw: a ring of round slots around the ship
   render, with rigs and subsystems on a second, tighter ring. Angles are
   degrees with **0° at 12 o'clock, increasing clockwise** — the same convention
   the mini-map uses, so `polar` is shared by both.

   Slots are **circles, not squares**. That isn't decoration: two axis-aligned
   squares a chord apart still cross at their corners wherever the chord runs
   diagonally, which is what drew eight high slots as an overlapping staircase.
   A circle's clearance is its diameter in every direction, so one spacing rule
   holds all the way round.

   Every length here is in viewBox units and the SVG scales as one piece, so the
   ratios are what matter, not the absolute numbers. They are sized against each
   other so nothing can collide at any fit the board can receive — the widest
   rack still clears its neighbour, charges clear the inner ring, the inner ring
   clears the hull bezel, and each label clears the slots under it. Change one
   and re-run the collision check in killboardFit.test.js. */

export const WHEEL = {
  size: 440,
  hull: 72,          // the bezel ring the ship render sits in
  render: 64,        // the render itself, clipped to a circle inside it
  gap: 6,            // the space kept between two adjacent slots
  minBox: 14,        // a rack compressed past this is unreadable anyway
  rackGap: 10,       // degrees between two racks sharing the outer ring
  maxArc: 340,       // the outer ring never closes — the bottom stays open
  chargeScale: 0.56, // a charge against the module it's loaded in
};

// Where each rack sits. `radius` is the ring its slots sit on, `box` the slot
// diameter, `labelRadius` where its name goes — outside the outer ring, and
// *inside* the inner one, in the band between the bezel and the rig slots.
// The outer three take their angles from `layoutWheel`; the inner two are fixed,
// since a hull has at most a handful of each and they never crowd.
export const FIT_RACKS = [
  { key: "high", label: "High", radius: 168, box: 32, labelRadius: 208, charges: true },
  { key: "med", label: "Mid", radius: 168, box: 32, labelRadius: 208, charges: true },
  { key: "low", label: "Low", radius: 168, box: 32, labelRadius: 208, charges: true },
  { key: "subsystem", label: "Subsystem", radius: 111, box: 26, labelRadius: 86, center: 0, maxSpan: 96 },
  { key: "rig", label: "Rig", radius: 111, box: 26, labelRadius: 86, center: 180, maxSpan: 96 },
];

// The outer ring, clockwise: Low runs up the left side into High across the top,
// and Mid runs down the right. Reading order of the in-game fitting window.
const OUTER_ORDER = ["low", "high", "med"];

// How many slots a rack can hold, from the flag ranges EVE assigns it. A rail
// against a malformed flag, not a claim about any particular hull.
const RACK_CAP = { high: 8, med: 8, low: 8, rig: 7, subsystem: 8 };

const DEG = 180 / Math.PI;
const rackOf = (key) => FIT_RACKS.find((r) => r.key === key);

// The angle a chord of length `c` subtends on a circle of radius `r`. Slot
// spacing is a distance on screen, not an angle, so every ring has to convert.
const chordAngle = (r, c) => 2 * Math.asin(Math.min(1, c / (2 * r))) * DEG;

// The slot diameter a rack draws at `pitch`. A rack squeezed past its natural
// pitch shrinks its slots rather than overlapping them — overlapping circles
// read as one wide module.
export function rackBox(rack, pitch) {
  const chord = 2 * rack.radius * Math.sin(pitch / (2 * DEG));
  return Math.max(WHEEL.minBox, Math.min(rack.box, chord - WHEEL.gap));
}

// Where a charge sits: one step in from the module it's loaded in, so a rack of
// guns has its ammo in a smaller row below it. Same as zKillboard, and it is
// what stops a loaded charge being drawn as though it were a module of its own.
export const chargeBox = (box) => box * WHEEL.chargeScale;
export const chargeRadius = (rack, box) => rack.radius - (box + chargeBox(box)) / 2 - 2;

// Angle of slot `index` (1-based) in a rack of `count`, measured out from
// `center`. Slots keep a constant on-screen pitch, so every rack reads with the
// same rhythm whatever the mail carried.
export function slotAngle(rack, index, count, center = rack.center ?? 0) {
  const pitch = Math.min(
    chordAngle(rack.radius, rack.box + WHEEL.gap),
    (rack.maxSpan ?? WHEEL.maxArc) / Math.max(1, count),
  );
  return center - (pitch * count) / 2 + pitch * (index - 0.5);
}

// Point on a circle. 0° is up; SVG's own 0 is to the right, hence the -90.
export function polar(cx, cy, r, deg) {
  const rad = ((deg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

// Angles for every rack, given how many slots each ended up with.
//
// The three module racks are **packed against each other** around the outer
// ring, one rack-gap apart. Giving each a fixed quarter-circle of its own is the
// obvious alternative and it is what made the wheel look wrong: a hull with
// three mids drew them marooned in the middle of a huge arc, far enough from the
// highs beside them to read as belonging to something else. Packed, the ring is
// continuous and a gap in it means a rack boundary.
//
// High stays centred on 12 o'clock whatever the fit, so a rack is always found
// in the same place; the ring grows out around it and the bottom stays open for
// the rigs on the inner ring.
export function layoutWheel(counts) {
  const out = {};

  const outer = OUTER_ORDER.filter((k) => (counts[k] || 0) > 0);
  if (outer.length) {
    const ref = rackOf("high");   // the outer racks share a ring and a slot size
    const total = outer.reduce((s, k) => s + counts[k], 0);
    const pitch = Math.min(
      chordAngle(ref.radius, ref.box + WHEEL.gap),
      (WHEEL.maxArc - WHEEL.rackGap * (outer.length - 1)) / total,
    );
    const box = rackBox(ref, pitch);

    let at = 0;
    const spans = {};
    for (const key of outer) {
      spans[key] = { arcFrom: at, arcTo: at + pitch * counts[key] };
      at = spans[key].arcTo + WHEEL.rackGap;
    }
    // Slide the packed run so High sits on 0° — or, on the odd mail with no
    // high slots at all, so the run as a whole is centred there.
    const anchor = spans.high || { arcFrom: 0, arcTo: at - WHEEL.rackGap };
    const shift = -(anchor.arcFrom + anchor.arcTo) / 2;
    for (const key of outer) {
      out[key] = { pitch, box, arcFrom: spans[key].arcFrom + shift, arcTo: spans[key].arcTo + shift };
    }
  }

  for (const key of ["rig", "subsystem"]) {
    const n = counts[key] || 0;
    if (!n) continue;
    const rack = rackOf(key);
    const pitch = Math.min(chordAngle(rack.radius, rack.box + WHEEL.gap), rack.maxSpan / n);
    out[key] = {
      pitch,
      box: rackBox(rack, pitch),
      arcFrom: rack.center - (pitch * n) / 2,
      arcTo: rack.center + (pitch * n) / 2,
    };
  }

  return out;
}

// Seat a kill mail's fit onto the wheel.
//
// A rack is drawn with as many slots as the highest one that was *used* — a
// killmail records what was aboard, and nothing in it says how many slots the
// hull has. Showing four highs on a hull with eight is a fact about the mail;
// inventing the other four would be a claim about the ship. The guide arc is
// drawn to the slots for the same reason: a line running on past the last
// module points at nothing.
//
// **Charges share their module's flag**, which is how EVE records "loaded in
// this slot" — so a rack of two lasers with crystals in them arrives as four
// items across two slot indices, and seating each one separately drew a frigate
// with five high slots. Within a slot the dearest item is taken as the module
// and the rest as its charges; a slot holds exactly one module by definition, so
// the only judgement here is which one it is, and a gun outprices its ammo.
export function buildFitWheel(fit) {
  const bySlot = new Map((fit || []).map((g) => [g.slot, g.items || []]));
  const seated = [];

  for (const rack of FIT_RACKS) {
    const items = bySlot.get(rack.key) || [];
    if (!items.length) continue;
    const cap = RACK_CAP[rack.key] || 8;

    // Everything the flag places, keyed by the slot it names.
    const stacks = new Map();
    const spill = [];
    for (const it of items) {
      const i = Number(it?.slotIndex);
      if (Number.isInteger(i) && i >= 1 && i <= cap) {
        if (!stacks.has(i)) stacks.set(i, []);
        stacks.get(i).push(it);
      } else spill.push(it);
    }

    const placed = new Map();
    for (const [i, stack] of stacks) {
      const ranked = [...stack].sort((a, b) => (Number(b?.value) || 0) - (Number(a?.value) || 0));
      // Racks that take no charges (rigs, subsystems) keep the old behaviour:
      // an unexpected second item there is a module looking for a free slot,
      // not ammo. Nothing is dropped from the wheel either way.
      const [module, ...rest] = ranked;
      placed.set(i, { item: module, charges: rack.charges ? rest : [] });
      if (!rack.charges) spill.push(...rest);
    }
    // A module without a usable flag (an older payload, or a stack the container
    // fold moved) takes the first free position rather than vanishing.
    for (const it of spill) {
      for (let i = 1; i <= cap; i += 1) {
        if (!placed.has(i)) { placed.set(i, { item: it, charges: [] }); break; }
      }
    }
    if (!placed.size) continue;

    seated.push({ rack, placed, count: Math.max(...placed.keys()) });
  }

  const geom = layoutWheel(Object.fromEntries(seated.map((s) => [s.rack.key, s.count])));

  return seated.map(({ rack, placed, count }) => {
    const g = geom[rack.key];
    const slots = [];
    for (let i = 1; i <= count; i += 1) {
      const at = placed.get(i);
      slots.push({
        index: i,
        item: at?.item || null,
        charges: at?.charges || [],
        angle: g.arcFrom + g.pitch * (i - 0.5),
      });
    }
    return {
      ...rack, ...g, count,
      filled: placed.size,
      chargeBox: chargeBox(g.box),
      chargeRadius: chargeRadius(rack, g.box),
      slots,
    };
  });
}

/**
 * Pure. A slot group's items with repeats folded into one row. A kill mail lists every fitted module on its own line, so a
 * rack of eight identical guns read as eight rows plus eight rows of ammo;
 * folded, it is one row "×8" with how many of them dropped. Quantities and ISK
 * add up; the row keeps the first occurrence's name and the list stays sorted
 * by value (largest first), which is the order groupFit already hands over.
 */
export function collapseFitItems(items) {
  const byType = new Map();
  for (const it of items || []) {
    const prev = byType.get(it.typeId);
    if (!prev) {
      byType.set(it.typeId, {
        typeId: it.typeId,
        name: it.name,
        qtyDestroyed: Number(it.qtyDestroyed) || 0,
        qtyDropped: Number(it.qtyDropped) || 0,
        // Null stays null (unpriced is unknown, never 0 ISK).
        value: it.value == null ? null : Number(it.value) || 0,
      });
    } else {
      prev.qtyDestroyed += Number(it.qtyDestroyed) || 0;
      prev.qtyDropped += Number(it.qtyDropped) || 0;
      if (it.value != null) prev.value = (prev.value ?? 0) + (Number(it.value) || 0);
    }
  }
  return [...byType.values()].sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
}

/** How many attacker rows the kill page shows before the list scrolls. */
export const ATTACKERS_VISIBLE = 5;
