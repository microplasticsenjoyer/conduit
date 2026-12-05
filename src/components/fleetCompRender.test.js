import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import FleetComp, {
  FleetCard, FleetForm, StatStrip, CoveragePanel, RosterBoard, JoinPanel, FirepowerPanel, PilotChart, PilotTable, KnobChips,
  TheoryCard, CompRow, TheoryDetail, ShortLinkNotice, AmmoLine, RangeBar, RangeChart,
} from "./FleetComp.jsx";
import { fleetCoverage, fleetStats, rowSlots, expandRows } from "./fleetCompLogic.js";
import { pilotBars, applyAmmoToMap, dpsByRange, withRange, withFleetRange, DEFAULT_AMMO_VIEW } from "./fitStatsLogic.js";

// Render smoke tests in plain Node (react-dom/server), the inventoryRender /
// fundRender pattern. The tab's data arrives by effect, so mounting the tab
// only ever shows its skeleton — the pieces are exported and mounted here with
// fixture data, which is what catches a component that throws on first paint.

const h = React.createElement;
// Server output splits adjacent text nodes with <!-- -->; assert on the text.
const render = (el) => renderToString(el).replace(/<!-- -->/g, "");
const NOW = Date.parse("2026-10-22T18:00:00Z");

const fleet = {
  id: "0b6f1a3e-2c1d-4c8e-9f00-000000000001",
  name: "Saturday <roam>",
  tank: "armor",
  maxSize: "cruiser",
  style: "brawl",
  formUpAt: "2026-10-22T19:00:00Z",
  doctrine: "ARMOR",
  notes: "Comms: corp mumble",
  targets: { logi: 2, tackle: 2 },
  status: "open",
  createdById: 1,
  createdByName: "FC Pilot",
  createdAt: "2026-10-22T17:00:00Z",
  updatedAt: "2026-10-22T17:30:00Z",
  rev: 4,
};

const thoraxFit = `[Thorax, Brawl]
Medium Armor Repairer II
Warp Scrambler II
Heavy Neutron Blaster II, Void M`;

const slots = [
  { characterId: 1, characterName: "FC Pilot", role: "dps", shipTypeId: 627, shipName: "Thorax", shipClass: "Cruiser",
    overSize: false, fitTank: "armor", fit: thoraxFit, addedById: 1, addedByName: "FC Pilot", createdAt: "a", updatedAt: "a" },
  { characterId: 2, characterName: "Big Guy", role: "dps", shipTypeId: 638, shipName: "Raven", shipClass: "Battleship",
    overSize: true, fitTank: "shield", fit: "[Raven, x]\nLarge Shield Extender II\nLarge Shield Extender II", addedById: 2, addedByName: "Big Guy", createdAt: "b", updatedAt: "b" },
  { characterId: 3, characterName: "Logi Alt", role: "logi", shipTypeId: null, shipName: null, shipClass: null,
    overSize: false, fitTank: null, fit: null, addedById: 1, addedByName: "FC Pilot", createdAt: "c", updatedAt: "c" },
];
const counts = { dps: 2, tackle: 0, ewar: 0, logi: 1, total: 3 };
const doctrine = [{ id: "d1", doctrine: "ARMOR", name: "Thorax", fitting: thoraxFit }];

const stat = (over) => ({
  dps: 300, droneDps: 0, alpha: 900, ehp: 20000, layers: { shield: 3000, armor: 14000, hull: 3000 },
  resonance: { shield: 0.5, armor: 0.3, hull: 0.67 }, selfRep: 40, remoteArmor: 0, remoteShield: 0,
  damage: { em: 100, thermal: 200, kinetic: 0, explosive: 0 }, velocity: 1200, align: 6.2, sig: 120,
  capStable: false, capDepletesIn: 95, ...over,
});

describe("Fleet Comp renders", () => {
  it("mounts the tab root without throwing", () => {
    const html = render(h(FleetComp, { auth: { eveAuth: { characterId: "1" } }, doctrine }));
    expect(html).toContain("Post a fleet");
    expect(html).not.toContain("undefined");
  });

  it("draws a card with its knobs, role counts and the viewer's roles", () => {
    const html = render(h(FleetCard, { fleet: { ...fleet, counts, myRoles: ["dps", "logi"] }, now: NOW, onOpen: () => {} }));
    expect(html).toContain("Forms up in 1h");
    expect(html).toContain("Armor");
    expect(html).toContain("≤ Cruiser");
    expect(html).toContain("1 / 2");           // logi against its target
    expect(html).toContain("You: DPS · Logi");
    // React escapes member-supplied text.
    expect(html).toContain("Saturday &lt;roam&gt;");
  });

  it("renders the create and edit forms", () => {
    expect(render(h(FleetForm, { tags: ["ARMOR"], onSubmit: () => {}, onCancel: () => {} }))).toContain("Post fleet");
    const edit = render(h(FleetForm, { fleet, tags: ["ARMOR"], onSubmit: () => {}, onCancel: () => {} }));
    expect(edit).toContain("Save changes");
    expect(edit).toContain("2026-10-22T19:00");
  });

  it("renders the stat strip and coverage from real derivations", () => {
    const strip = render(h(StatStrip, { stats: fleetStats(slots, fleet, doctrine) }));
    expect(strip).toContain("Over size cap");
    expect(strip).toContain("Battleship");
    const cov = render(h(CoveragePanel, { coverage: fleetCoverage(slots, fleet), tank: "armor" }));
    expect(cov).toContain("Estimated coverage");
    // The DPS Thorax carries a scram, so it counts toward tackle — the point
    // of counting fits as well as roles. Nobody brings EWAR.
    expect(cov).toContain("1 point");
    expect(cov).toContain("No EWAR");
    // Damage names its hulls rather than counting guns.
    expect(cov).toContain("1 Raven · 1 Thorax");
    expect(cov).not.toContain("weapon");
    expect(cov).not.toContain("NaN");
  });

  it("renders an empty sheet without dividing by zero", () => {
    expect(render(h(CoveragePanel, { coverage: fleetCoverage([], fleet), tank: "armor" }))).not.toContain("NaN");
    expect(render(h(StatStrip, { stats: fleetStats([], fleet, []) }))).not.toContain("NaN");
  });

  it("renders the roster with verdicts, numbers and the doctrine match", () => {
    const fitStats = new Map([[1, stat()], [2, { error: "unknown type Foo" }]]);
    const html = render(h(RosterBoard, {
      fleet, slots, counts, doctrine, fitStats, meId: 1, myIds: [1, 3], canManage: true, onRemove: () => {}, onJoinRole: () => {},
    }));
    expect(html).toContain("✓ ARMOR fit");
    expect(html).toContain("over size cap");
    expect(html).toContain("reads shield-tanked");
    expect(html).toContain("slotted by FC Pilot");
    // Character 3 is the viewer's alt, not the viewer.
    expect(html).toContain("your alt");
    expect(html).toContain("fit couldn&#x27;t be read");
    expect(html).toContain("need 2 more");     // tackle 0 / 2
  });

  it("offers ✎ fit on other pilots' slots only to someone with fit rights, and shows who changed one (0.125.0)", () => {
    const stamped = slots.map((x) => (x.characterId === 2 ? { ...x, fitEditedByName: "Fit Editor", fitEditedAt: "2026-11-07T00:00:00Z" } : x));
    const base = { fleet, slots: stamped, counts, doctrine, meId: 1, myIds: [1, 3], onRemove: () => {}, onEditFit: async () => true };
    const editor = render(h(RosterBoard, { ...base, canEditFits: true }));
    // Only "Big Guy" (2) isn't the viewer's own character.
    expect(editor.match(/✎ fit/g)?.length).toBe(1);
    expect(editor).toContain("Change Big Guy&#x27;s ship or fit");
    expect(editor).toContain("fit set by Fit Editor");
    const member = render(h(RosterBoard, { ...base, canEditFits: false }));
    expect(member).not.toContain("✎ fit");
    expect(member).toContain("fit set by Fit Editor");
  });

  it("renders the join panel for a new and an existing pilot", () => {
    const fresh = render(h(JoinPanel, { fleet, slots: [], meId: 9, onSlot: async () => true, onLeave: () => {} }));
    expect(fresh).toContain("Pick a role");
    const inn = render(h(JoinPanel, {
      fleet, slots, meId: 1, doctrine,
      characters: [{ id: 1, name: "FC Pilot", self: true }, { id: 3, name: "Logi Alt", self: false }],
      onSlot: async () => true, onLeave: () => {},
    }));
    expect(inn).toContain("Slot as");
    expect(inn).toContain("Leave fleet");
    expect(inn).toContain("Use a doctrine fit");
    const closed = render(h(JoinPanel, { fleet: { ...fleet, status: "closed" }, slots, meId: 1, onSlot: async () => true, onLeave: () => {} }));
    expect(closed).toContain("This fleet is closed");
  });

  it("offers the comp's rows in the join panel, with who is flying each", () => {
    const plan = [
      { id: "a", role: "dps", count: 3, shipName: "Thorax", fit: thoraxFit },
      { id: "b", role: "logi", count: 2, shipName: null, fit: null },
    ];
    const html = render(h(JoinPanel, { fleet, slots, meId: 1, plan, onSlot: async () => true, onLeave: () => {} }));
    expect(html).toContain("From the comp");
    expect(html).toContain("Thorax");
    expect(html).toContain("Brawl");            // the fit's name under the hull
    expect(html).toContain("✓ you · 1 / 3");    // pilot 1 brought that exact fit
    expect(html).toContain("Any ship");
    expect(html).toContain("1 / 2");            // the logi alt, no ship, fills the any-ship row
    // A fleet that wasn't scheduled from a comp shows no plan at all.
    expect(render(h(JoinPanel, { fleet, slots, meId: 1, onSlot: async () => true, onLeave: () => {} }))).not.toContain("From the comp");
  });

  it("shows the form-up in EVE time on a card and the form", () => {
    const form = render(h(FleetForm, { fleet, tags: [], onSubmit: () => {}, onCancel: () => {} }));
    // The local-time line is the viewer's zone; under TZ=UTC it says so.
    expect(form).toMatch(/your time|Same as your clock/);
  });

  describe("Firepower & tank", () => {
    const props = (fit) => ({ fleet, slots, fit, level: 5, onLevel: () => {} });

    it("explains itself before any fit is pasted, and while loading", () => {
      expect(render(h(FirepowerPanel, props({ status: "none", byChar: new Map() })))).toContain("Paste fits");
      expect(render(h(FirepowerPanel, props({ status: "loading", byChar: new Map() })))).toContain("Loading ship data");
      expect(render(h(FirepowerPanel, props({ status: "error", byChar: new Map(), error: "boom" })))).toContain("boom");
    });

    it("renders the KPI tiles, the per-pilot chart and the share bars", () => {
      const byChar = new Map([
        [1, stat()],
        [2, stat({ dps: 500, ehp: 60000, remoteShield: 0, capStable: true, capDepletesIn: null })],
        [3, stat({ dps: 0, ehp: 25000, remoteArmor: 320, selfRep: 0 })],
      ]);
      const html = render(h(FirepowerPanel, props({ status: "ready", byChar })));
      expect(html).toContain("Fleet DPS");
      expect(html).toContain("800");             // 300 + 500 + 0
      expect(html).toContain("holds ~");         // armor logi against an armor fleet
      // Self-reps: only the ships with a repairer, and no passive regen line.
      expect(html).toContain("2 of 3 pilots with a local rep · avg 40 each");
      expect(html).not.toContain("passive");
      // Thorax, Raven and a pilot with no hull: no hull flown twice.
      expect(html).toContain("median ship — no hull flown twice");
      expect(html).toContain("slowest: ");
      expect(html).toContain("Damage we deal");
      expect(html).toContain("Where our EHP is");
      expect(html).toContain("Calculated for 3 of 3 pilots");
      expect(html).not.toContain("NaN");
      expect(html).not.toContain("Infinity");
    });

    it("never claims what it didn't read: self-reps and speed say their basis", () => {
      // Every pasted fit failed to read: no "none of the pilots" claim at all.
      const failed = new Map([[1, { error: "unknown type Foo" }], [2, { error: "unknown type Foo" }]]);
      const none = render(h(FirepowerPanel, props({ status: "ready", byChar: failed })));
      expect(none).not.toContain("local repairer");
      // One fit read, no repairer on it: the claim names how many were read.
      const one = render(h(FirepowerPanel, props({ status: "ready", byChar: new Map([[1, stat({ selfRep: 0 })]]) })));
      expect(one).toContain("none of the 1 calculated pilot has a local repairer or booster");
    });

    it("names the most-flown hull from every sign-up, and gives no number it can't time", () => {
      const moas = Array.from({ length: 6 }, (_, i) => ({ ...slots[0], characterId: 100 + i, shipName: "Moa", shipClass: "Cruiser", fit: null }));
      const ferox = [{ ...slots[0], characterId: 200, shipName: "Ferox" }, { ...slots[0], characterId: 201, shipName: "Ferox" }];
      const byChar = new Map([[200, stat({ velocity: 1450 })], [201, stat({ velocity: 1450 })]]);
      const html = render(h(FirepowerPanel, { fleet, slots: [...moas, ...ferox], fit: { status: "ready", byChar }, level: 5, onLevel: () => {} }));
      expect(html).toContain("most flown: 6× Moa — no Moa fit to time");
      expect(html).not.toContain("most flown: 2× Ferox");
    });

    it("colour-codes the tiles by family, in the order the palette was validated for", () => {
      // Shield reps on an armor fleet: the logi tile warns.
      const byChar = new Map([[1, stat()], [2, stat()], [3, stat({ remoteArmor: 320, remoteShield: 100 })]]);
      const html = render(h(FirepowerPanel, props({ status: "ready", byChar })));
      // The --fam-* hues pass only for the pairs that touch in this order;
      // reordering the tiles (or putting tank next to mobility) needs a re-run
      // of the dataviz palette validator, not just a new order here.
      const fams = [...html.matchAll(/data-fam="(\w+)"/g)].map((m) => m[1]);
      expect(fams.slice(0, 6)).toEqual(["damage", "tank", "tank", "logi", "mobility", "mobility"]);
      // Family is identity only: a warning keeps its own tone.
      expect(html).toMatch(/data-tone="warn" data-fam="logi"/);
    });

    it("swaps the Capacitor tile for Fleet align, timed with prop mods off", () => {
      const byChar = new Map([[1, stat({ align: 7.4 })], [2, stat({ align: 5 })], [3, stat({ align: 6 })]]);
      const html = render(h(FirepowerPanel, props({ status: "ready", byChar })));
      expect(html).toContain("Fleet align");
      expect(html).toContain("7.4");
      expect(html).toContain("median 6.0s");
      expect(html).toContain("prop mods off");
      expect(html).not.toContain("Capacitor");
      expect(html).not.toContain("cap stable");
      // Speed stays the prop-on figure, and no longer carries an align.
      expect(html).not.toContain("worst align");
    });

    it("says on the panel that implants and drugs count only from the fit", () => {
      const byChar = new Map([[1, stat()]]);
      const html = render(h(FirepowerPanel, props({ status: "ready", byChar })));
      expect(html).toContain("implants &amp; drugs only if in the fit");
      expect(html).not.toContain("no implants");
    });

    it("lists links in the table where cap used to be", () => {
      const pilots = slots.map((s, i) => ({
        slot: s,
        stats: stat({
          align: 5 + i,
          bursts: i === 0 ? { count: 2, kinds: [{ kind: "Armor", count: 1 }, { kind: "Skirmish", count: 1 }] }
            : i === 1 ? { count: 0, kinds: [] } : undefined,
        }),
      }));
      const html = render(h(PilotTable, { bars: pilotBars(pilots, ["dps", "tackle", "ewar", "logi"]) }));
      expect(html).toContain(">Links<");
      expect(html).not.toContain(">Cap<");
      expect(html).toContain("Armor, Skirmish");
      expect(html).toContain('data-fam="command"');
      expect(html).not.toContain("stable");
      expect(html).not.toContain("undefined");
    });

    it("draws bars inside their track", () => {
      const pilots = slots.map((s, i) => ({ slot: s, stats: stat({ dps: 100 * (i + 1), ehp: 10000 * (i + 1) }) }));
      const html = render(h(PilotChart, { bars: pilotBars(pilots, ["dps", "tackle", "ewar", "logi"]) }));
      const widths = [...html.matchAll(/width:\s*([\d.]+)%/g)].map((m) => Number(m[1]));
      expect(widths.length).toBe(6);
      for (const w of widths) {
        expect(w).toBeGreaterThan(0);
        expect(w).toBeLessThanOrEqual(100);
      }
    });
  });

  it("renders the knob chips with a doctrine link", () => {
    expect(render(h(KnobChips, { fleet, onDoctrine: () => {} }))).toContain("⚑ ARMOR");
  });
});

describe("Theory comps render", () => {
  const comp = {
    ...fleet,
    kind: "theory",
    name: "Paper <cruisers>",
    formUpAt: null,
    targets: {},
    counts: { dps: 12, tackle: 4, ewar: 0, logi: 3, total: 19 },
  };
  const lines = [
    { id: "a", role: "dps", count: 12, shipName: "Thorax", shipTypeId: 627, shipClass: "Cruiser", overSize: false, fitTank: "armor", fit: thoraxFit, shipCheck: null },
    { id: "b", role: "tackle", count: 4, shipName: "Thorx", shipTypeId: null, shipClass: null, overSize: false, fitTank: null, fit: null, shipCheck: "unknown" },
    { id: "c", role: "logi", count: 3, shipName: "Raven", shipTypeId: 638, shipClass: "Battleship", overSize: true, fitTank: null, fit: null, shipCheck: null },
  ];
  const sheet = (canManage) => ({ data: { rev: 3, fleet: comp, slots: [], lines, counts: comp.counts, canManage }, error: null, apply: () => {} });

  it("draws a theory card with its shape and no clock", () => {
    const html = render(h(TheoryCard, { comp, meId: 1, onOpen: () => {} }));
    expect(html).toContain("Theory");
    expect(html).toContain("Paper &lt;cruisers&gt;");
    expect(html).toContain("19 ships");
    expect(html).toContain("Yours");
    expect(html).not.toContain("Form-up");
  });

  it("mounts the sheet on first paint, editable and read-only", () => {
    for (const canManage of [true, false]) {
      const html = render(h(TheoryDetail, {
        fleetId: comp.id, sheet: sheet(canManage), getAccessToken: async () => "t",
        doctrine, tags: ["ARMOR"], onBack: () => {}, onOpen: () => {},
      }));
      expect(html).toContain("The comp");
      expect(html).toContain("Ships");          // the strip counts ships, not pilots
      expect(html).toContain("19");
      expect(html).toContain("Fleet cost");
      expect(html).toContain("Schedule this");
      expect(html).toContain("Duplicate");
      expect(html).toContain("unknown ship");   // the typo'd hull is flagged, not hidden
      expect(html).toContain("over size cap");
      expect(html).not.toContain("undefined");
      expect(html).not.toContain("NaN");
      if (canManage) {
        expect(html).toContain("Add a row");
        expect(html).toContain("✓ Saved");
        // Rows can be reordered by whoever may edit — one handle per row.
        expect(html.match(/Drag to reorder/g)?.length).toBe(lines.length);
      } else {
        expect(html).toContain("Duplicate to make your own");
        expect(html).not.toContain("Add a row");
        expect(html).not.toContain("Drag to reorder");
      }
    }
  });

  it("gives a Fleet Comp editor the rows but not the comp's own controls (0.125.0)", () => {
    const html = render(h(TheoryDetail, {
      fleetId: comp.id, getAccessToken: async () => "t", doctrine, tags: [], onBack: () => {}, onOpen: () => {},
      sheet: { data: { rev: 3, fleet: comp, slots: [], lines, counts: comp.counts, canManage: false, canEditFits: true }, error: null, apply: () => {} },
    }));
    expect(html).toContain("Add a row");
    expect(html.match(/Drag to reorder/g)?.length).toBe(lines.length);
    expect(html).not.toContain("✎ Edit");
    expect(html).not.toContain("Delete for everyone");
  });

  it("shares a theory comp by its short /f/ link, like a scheduled fleet", () => {
    const props = (fleetData) => ({
      fleetId: comp.id, getAccessToken: async () => "t", doctrine, tags: [], onBack: () => {}, onOpen: () => {},
      sheet: { data: { rev: 3, fleet: fleetData, slots: [], lines, counts: comp.counts, canManage: true }, error: null, apply: () => {} },
    });
    // No window under renderToString, so the origin is "" and the path shows.
    const short = render(h(TheoryDetail, props({ ...comp, shortCode: "k7mx2qph" })));
    expect(short).toContain('title="Copy /f/k7mx2qph"');
    // A comp read before the short-code migration still shares a working link.
    const long = render(h(TheoryDetail, props({ ...comp, shortCode: null })));
    expect(long).toContain(`title="Copy /?tab=fleets&amp;fleet=${comp.id}"`);
  });

  it("draws a drag handle only when it's given one, and marks the lifted row", () => {
    const row = { id: "a", role: "dps", count: 2, ship: "Thorax" };
    const base = { row, slot: null, fleet: comp, onChange: () => {}, onRemove: () => {} };
    expect(render(h(CompRow, base))).not.toContain("⠿");
    const lifted = render(h(CompRow, { ...base, dragHandle: { dragging: true, ref: () => {}, onPointerDown: () => {}, onKeyDown: () => {} } }));
    expect(lifted).toContain("⠿");
    expect(lifted).toContain("Move this DPS row");
    expect(lifted).toContain('data-dragging="true"');
  });

  it("renders an editable row and a read-only one", () => {
    const [slot] = rowSlots([{ id: "a", role: "dps", count: 12, ship: thoraxFit }], lines);
    const edit = render(h(CompRow, { row: { id: "a", role: "dps", count: 12, ship: thoraxFit }, slot, fleet: comp, onChange: () => {}, onRemove: () => {} }));
    expect(edit).toContain('aria-label="Role"');
    expect(edit).toContain('value="12"');
    expect(edit).toContain("Thorax");
    expect(edit).toContain("fit: Brawl");
    const view = render(h(CompRow, { row: { id: "a", role: "dps", count: 12, ship: thoraxFit }, slot, fleet: comp, readOnly: true }));
    expect(view).toContain("× 12");
    expect(view).not.toContain('aria-label="Role"');
  });

  it("stops a row's count at what the comp's ship total leaves", () => {
    const row = { id: "a", role: "dps", count: 12, ship: "Thorax" };
    const plus = (html) => html.match(/<button[^>]*aria-label="One more"[^>]*>/)[0];
    const full = render(h(CompRow, { row, slot: null, fleet: comp, shipsLeft: 0, onChange: () => {}, onRemove: () => {} }));
    expect(plus(full)).toContain("disabled");
    const room = render(h(CompRow, { row, slot: null, fleet: comp, shipsLeft: 5, onChange: () => {}, onRemove: () => {} }));
    expect(plus(room)).not.toContain("disabled");
  });

  it("names hull-only ships on the cost tile, since their modules aren't in it", () => {
    const ships = expandRows(rowSlots([{ id: "a", role: "dps", count: 3, ship: "Thorax" }], lines));
    const stats = fleetStats(ships, comp, []);
    const html = render(h(StatStrip, { stats, unit: "ship", rows: 1, cost: { total: 2.4e8, unpriced: 0, partial: 0, hullOnly: 3, noShip: 0 } }));
    expect(html).toContain("3 hull only");
  });

  it("says ships, rows and cost on the strip, and never a free comp", () => {
    const ships = expandRows(rowSlots([{ id: "a", role: "dps", count: 3, ship: "Thorax" }], lines));
    const stats = fleetStats(ships, comp, []);
    const priced = render(h(StatStrip, { stats, unit: "ship", rows: 1, cost: { total: 1.5e9, unpriced: 0, partial: 0, noShip: 0 } }));
    expect(priced).toContain("Ships");
    expect(priced).toContain("1 row");
    expect(priced).toContain("1.50B");
    const unknown = render(h(StatStrip, { stats, unit: "ship", rows: 1, cost: { total: null, unpriced: 3, partial: 0, noShip: 0 } }));
    expect(unknown).toContain("3 ships unpriced");
    expect(unknown).not.toContain(">0<");
    const cov = render(h(CoveragePanel, { coverage: fleetCoverage(ships, comp), tank: "armor", unit: "ship" }));
    expect(cov).toContain("of 3 ships");
  });

  it("charts one bar per row, per ship, while totalling every ship", () => {
    const rows = rowSlots([{ id: "a", role: "dps", count: 4, ship: thoraxFit }], lines);
    const byChar = new Map([["a", stat({ dps: 250 })]]);
    const html = render(h(FirepowerPanel, {
      fleet: comp, slots: expandRows(rows), barSlots: rows.map((r) => ({ ...r, shipName: "×4" })),
      fit: { status: "ready", byChar }, level: 5, onLevel: () => {}, unit: "ship",
    }));
    expect(html).toContain("1.0k");                 // 4 × 250 fleet DPS
    // Short headers over the numbers; the first column says each row is per ship.
    expect(html).toContain("Per ship");
    expect(html).not.toContain("DPS each");
    // Number first, then its bar — a value can't run into the next column's bar.
    expect(html).toMatch(/barValue[^>]*>250<\/span><span class="[^"]*barTrack/);
    // Share and amount in their own fixed columns, so the tracks line up.
    expect(html).toMatch(/sharePct[^>]*>67%<\/span><span class="[^"]*shareAbs[^>]*>800 dps</);
    expect(html).toContain("Calculated for 4 of 4 ships");
    expect(html).toContain("most flown: 4× Thorax");
    expect(html.match(/role="listitem"/g)).toHaveLength(1);
  });

  it("hides form-up and targets in the theory form, and explains a prefilled schedule", () => {
    const html = render(h(FleetForm, { kind: "theory", tags: [], onSubmit: () => {}, onCancel: () => {} }));
    expect(html).toContain("New theory comp");
    expect(html).not.toContain("Form-up");
    expect(html).not.toContain("Wanted per role");
    const sched = render(h(FleetForm, { initial: { ...comp, targets: { dps: 12, logi: 3 } }, tags: [], onSubmit: () => {}, onCancel: () => {} }));
    expect(sched).toContain("Schedule this comp");
    expect(sched).toContain("sign up for");
    expect(sched).toContain('value="12"');
  });
});

describe("Short link notice", () => {
  it("offers a retry for a failed lookup and none for a missing code", async () => {
    const { shortLinkNotice } = await import("./fleetCompLogic.js");
    const failed = render(h(ShortLinkNotice, { notice: shortLinkNotice("failed", "k7mx2qph"), onDismiss: () => {} }));
    expect(failed).toContain('href="/f/k7mx2qph"');
    expect(failed).toContain("Try again");
    const missing = render(h(ShortLinkNotice, { notice: shortLinkNotice("missing", null), onDismiss: () => {} }));
    expect(missing).not.toContain("Try again");
    expect(missing).toContain("Dismiss");
    expect(render(h(ShortLinkNotice, { notice: null, onDismiss: () => {} }))).toBe("");
  });
});

describe("Ammo & range", () => {
  const turret = (optimal) => ({ kind: "turret", optimal, falloff: 1.25 });
  const gun = {
    typeId: 47914, name: "Light Entropic Disintegrator II", count: 1, kind: "weapon",
    options: [
      { chargeId: 47927, name: "Mystic S", loaded: true, dps: 400, alphaDelta: 0, damage: { em: 200, thermal: 200, kinetic: 0, explosive: 0 }, profile: turret(38000) },
      { chargeId: 47926, name: "Occult S", loaded: false, dps: 570, alphaDelta: 130, damage: { em: 285, thermal: 285, kinetic: 0, explosive: 0 }, profile: turret(15000) },
    ],
  };
  const kiki = stat({ dps: 400, damage: { em: 200, thermal: 200, kinetic: 0, explosive: 0 }, ammo: { groups: [gun] } });
  const ammoOf = (view = DEFAULT_AMMO_VIEW, raw = new Map([[1, kiki], [2, stat()]])) => ({
    view, setView: () => {}, setShipRange: () => {}, raw, reach: 38000, axisMax: 40000,
    fit: { status: "ready", byChar: applyAmmoToMap(raw, view) },
  });

  it("gives a ship a range dropdown and names the charge it fires there", () => {
    const html = render(h(AmmoLine, { ammo: ammoOf(), id: 1 }));
    expect(html).toContain("Range");
    expect(html).toContain("Fleet · Point blank");
    expect(html).toContain(">40 km</option>");
    expect(html).not.toContain(">45 km</option>");    // past what the fleet reaches
    expect(html).toContain("Mystic S");
    expect(html).toContain("38 km");
    // A ship with no ranged damage (logi, no fit) gets nothing.
    expect(render(h(AmmoLine, { ammo: ammoOf(), id: 2 }))).toBe("");
    expect(render(h(AmmoLine, { ammo: null, id: 1 }))).toBe("");
    // Its own range: marked, and the best charge for it is named.
    const own = render(h(AmmoLine, { ammo: ammoOf(withRange(DEFAULT_AMMO_VIEW, 1, 10000)), id: 1 }));
    expect(own).toContain("data-picked");
    expect(own).toContain("→ Occult S");
    // Past every charge's reach the line says so rather than naming a charge as if it landed.
    const far = render(h(AmmoLine, { ammo: ammoOf(withRange(DEFAULT_AMMO_VIEW, 1, 40000)), id: 1 }));
    expect(far).toContain("out of reach");
  });

  it("offers the fleet range as a dropdown, says what it leaves out, and a reset once something changed", () => {
    const plain = render(h(RangeBar, { ammo: ammoOf() }));
    expect(plain).toContain("Engagement range");
    expect(plain).toContain(">Point blank</option>");
    expect(plain).toContain("As pasted");
    expect(plain).toContain("Auto for range");
    expect(plain).toContain("tracking &amp; missile application not modelled");
    expect(plain).not.toContain("reset");
    const moved = render(h(RangeBar, { ammo: ammoOf(withRange(withFleetRange(DEFAULT_AMMO_VIEW, 20000), 1, 10000)) }));
    expect(moved).toMatch(/value="20000" selected=""/);
    expect(moved).toContain("1 ship at its own range");
    expect(moved).toContain("reset");
  });

  it("charts fleet DPS against range on a labelled DPS axis, with the falloff in numbers", () => {
    const series = dpsByRange([{ stats: kiki, key: 1 }], DEFAULT_AMMO_VIEW, 40000, 5);
    const html = render(h(RangeChart, { series, meters: 20000, axisMax: 40000, held: 2, onPick: () => {} }));
    expect(html).toContain("Damage by range");
    expect(html).toContain("2 held at their own range");
    expect(html).toMatch(/<polyline/);
    // The DPS axis: round ticks from 0 to the top.
    expect(html).toContain(">400</span>");
    expect(html).toContain(">0</span>");
    // The readout at the marker, and the summary line.
    expect(html).toMatch(/<b>400<\/b> dps · 20 km/);
    expect(html).toContain("Point blank");
    expect(html).toContain("Half by");
    expect(html).toContain("Runs out");
    expect(html).toContain("40 km");
  });

  it("puts the range bar and chart in the Firepower panel, and the tile follows the view", () => {
    const ammo = ammoOf(withFleetRange(DEFAULT_AMMO_VIEW, 20000));
    const html = render(h(FirepowerPanel, { fleet, slots, fit: ammo.fit, ammo, level: 5, onLevel: () => {} }));
    expect(html).toContain("fc-range");
    expect(html).toContain("Damage by range");
    expect(html).toContain("Fleet DPS · 20 km");
    expect(html).toContain("as pasted, point blank");
    const mixed = ammoOf(withRange(withFleetRange(DEFAULT_AMMO_VIEW, 20000), 1, 10000));
    expect(render(h(FirepowerPanel, { fleet, slots, fit: mixed.fit, ammo: mixed, level: 5, onLevel: () => {} }))).toContain("Fleet DPS · mixed ranges");
    // No ranged damage anywhere (a logi comp, or fits read before 0.124.0): no controls.
    const none = ammoOf(DEFAULT_AMMO_VIEW, new Map([[1, stat()]]));
    const plain = render(h(FirepowerPanel, { fleet, slots, fit: none.fit, ammo: { ...none, reach: 0 }, level: 5, onLevel: () => {} }));
    expect(plain).not.toContain("fc-range");
    expect(plain).toContain("Fleet DPS");
  });
});
