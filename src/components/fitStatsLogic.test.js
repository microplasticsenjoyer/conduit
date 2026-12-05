import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import {
  A, attr, summarizeCalculation, fleetFitStats, mainBodySpeed, speedBasisLine, pilotBars, fmtStat, fmtSeconds,
  propOffFit, commandBursts, burstsText, localRepsOffFit, unloadedCapBoosters, capLine,
  rangeProfile, rangeFactor, turretDamageShare, profileReach, fmtReach, chooseOption, hasAmmoChoice, applyAmmo,
  applyAmmoToMap, isDefaultAmmoView, withRange, withFleetRange, rangedCount, shipView, hasRangedDamage, rangeOptions,
  nearestPreset, dpsTicks, dpsAt, falloffMarks, dpsByRange, fleetReach, rangeAxisMax, fmtKm, DEFAULT_AMMO_VIEW,
} from "./fitStatsLogic.js";
import { skillTypeIds } from "../lib/sdeSkills.js";
import { createCalculator } from "../lib/fitCalculator.js";

// A calculation-shaped fixture: attributes as a Map of { value }, like the
// engine returns.
const res = (attrs, extra = {}) => ({
  attributes: new Map(Object.entries(attrs).map(([k, v]) => [Number(k), { base: v, value: v }])),
  state: "active",
  ...extra,
});

describe("attr", () => {
  it("reads a Map or a plain object, and nothing from nothing", () => {
    expect(attr(res({ [-12]: 5 }), -12)).toBe(5);
    expect(attr({ attributes: { "-12": { value: 7 } } }, -12)).toBe(7);
    expect(attr(null, -12)).toBeUndefined();
  });
});

describe("summarizeCalculation", () => {
  const fit = {
    items: [
      { type_id: 100 },  // a gun with a charge
      { type_id: 200 },  // a remote shield booster (projects)
      { type_id: 300 },  // a LOCAL repairer: has an amount, projects nothing
      { type_id: 400 },  // a drone
    ],
  };
  const calc = {
    ship: res({
      [A.dps]: 150, [A.alpha]: 400, [A.ehp]: 10000, [A.shieldEhp]: 2000, [A.armorEhp]: 6000, [A.hullEhp]: 2000,
      [A.armorRep]: 30, [-52]: 4 /* passive shield regen */, [A.armorRes]: 0.4, [A.shieldRes]: 0.6, [A.velocity]: 1200,
      [A.align]: 5.5, [A.capDepletesIn]: 90,
    }),
    items: [
      res({ [A.dps]: 100 }, { charge: res({ [A.emDamage]: 3, [A.thermalDamage]: 1 }) }),
      res({ [A.shieldRepAmount]: 400, [A.duration]: 8000 }),
      res({ [A.armorRepAmount]: 200, [A.duration]: 4000 }),
      res({ [A.dps]: 50, [A.explosiveDamage]: 10 }),
    ],
    outgoing: { effects: [{ type_id: 200, effect_id: -88 }] },
  };

  const s = summarizeCalculation(calc, fit);

  it("reads the ship's totals", () => {
    expect(s).toMatchObject({ dps: 150, alpha: 400, ehp: 10000, selfRep: 30, velocity: 1200, align: 5.5 });
    expect(s.layers).toEqual({ shield: 2000, armor: 6000, hull: 2000 });
  });

  it("counts only the ship's own repairers as self-reps — never passive shield regen", () => {
    expect(s.selfRep).toBe(30);
    expect(s).not.toHaveProperty("passiveRegen");
  });

  it("counts only projected reps as remote — never the local repairer", () => {
    expect(s.remoteShield).toBe(50);
    expect(s.remoteArmor).toBe(0);
  });

  it("splits damage by the charge's types, or a drone's own, weighted by DPS", () => {
    expect(s.damage.em).toBeCloseTo(75);
    expect(s.damage.thermal).toBeCloseTo(25);
    expect(s.damage.explosive).toBeCloseTo(50);
    expect(s.damage.kinetic).toBe(0);
  });

  it("reads cap: seconds to empty, or stable at -1", () => {
    expect(s.capStable).toBe(false);
    expect(s.capDepletesIn).toBe(90);
    const stable = summarizeCalculation({ ...calc, ship: res({ [A.capDepletesIn]: -1, [A.capStablePct]: 80 }) }, fit);
    expect(stable.capStable).toBe(true);
    expect(stable.capDepletesIn).toBeNull();
  });

  it("ignores a projecting module that is switched off", () => {
    const off = { ...calc, items: calc.items.map((it, i) => (i === 1 ? { ...it, state: "online" } : it)) };
    expect(summarizeCalculation(off, fit).remoteShield).toBe(0);
  });

  it("survives an empty calculation", () => {
    const e = summarizeCalculation({ ship: res({}), items: [] }, { items: [] });
    expect(e.dps).toBe(0);
    expect(e.velocity).toBeNull();
  });
});

describe("align with prop mods off", () => {
  const fit = { items: [{ type_id: 1, state: "active" }, { type_id: 2, state: "active" }, { type_id: 3, state: "online" }] };
  const calc = (states) => ({
    ship: res({ [A.align]: 12 }),
    items: [
      res({ [A.speedBoostFactor]: 15000000 }, { state: states[0] }),   // an MWD
      res({ [A.velocity]: 0, [20]: -60 }, { state: states[1] }),       // a web: negative speed factor, no thrust
      res({ [A.speedBoostFactor]: 1500000 }, { state: states[2] }),    // a spare AB, online
    ],
  });

  it("switches off only the running prop module", () => {
    const off = propOffFit(fit, calc(["active", "active", "online"]));
    expect(off.items.map((i) => i.state)).toEqual(["online", "active", "online"]);
    // The fit it was given is untouched.
    expect(fit.items[0].state).toBe("active");
  });

  it("is null when nothing is running to switch off", () => {
    expect(propOffFit(fit, calc(["online", "active", "online"]))).toBeNull();
    expect(propOffFit({ items: [] }, { items: [] })).toBeNull();
  });

  it("reads align from the prop-off pass and keeps the prop-on figure beside it", () => {
    const c = calc(["active", "active", "online"]);
    const s = summarizeCalculation(c, fit, { propOff: { ship: res({ [A.align]: 8.4 }), items: [] } });
    expect(s.align).toBe(8.4);
    expect(s.alignProp).toBe(12);
    // No prop-off pass (no prop module running): the two are the same.
    const t = summarizeCalculation(c, fit);
    expect(t.align).toBe(12);
    expect(t.alignProp).toBe(12);
  });
});

describe("cap for logi: local reps off", () => {
  const slot = (type, index = 0) => ({ type, index });
  const fit = {
    items: [
      { type_id: 10, slot: slot("low"), state: "active" },    // local armor rep
      { type_id: 20, slot: slot("high"), state: "active" },   // remote armor rep
      { type_id: 30, slot: slot("medium"), state: "active" }, // an afterburner
    ],
  };
  const calc = (outgoing) => ({
    ship: res({}),
    outgoing: { effects: outgoing.map((t) => ({ type_id: t })) },
    items: [
      res({ [A.armorRepAmount]: 368, [A.duration]: 9000 }),
      res({ [A.armorRepAmount]: 512, [A.duration]: 6000 }),
      res({ [A.speedBoostFactor]: 1500000 }),
    ],
  });

  it("turns the local rep off on a fit that reps others, and nothing else", () => {
    const off = localRepsOffFit(fit, calc([20]));
    expect(off.items.map((i) => i.state)).toEqual(["online", "active", "active"]);
    expect(fit.items[0].state).toBe("active");
  });

  it("leaves a brawler's local rep on — no remote rep, no logi", () => {
    expect(localRepsOffFit(fit, calc([]))).toBeNull();
  });

  it("is null for logi with no local rep running", () => {
    const noLocal = { items: fit.items.slice(1) };
    expect(localRepsOffFit(noLocal, { ...calc([20]), items: calc([20]).items.slice(1) })).toBeNull();
  });

  it("reads cap from the logi pass and says so", () => {
    const c = { ...calc([20]), ship: res({ [A.capDepletesIn]: 80 }) };
    const s = summarizeCalculation(c, fit, { capPass: { ship: res({ [A.capDepletesIn]: -1, [A.capStablePct]: 60 }), items: [] } });
    expect(s.capStable).toBe(true);
    expect(s.capLocalRepsOff).toBe(true);
    const plain = summarizeCalculation(c, fit);
    expect(plain.capDepletesIn).toBe(80);
    expect(plain.capLocalRepsOff).toBe(false);
  });
});

describe("unloadedCapBoosters and capLine", () => {
  it("counts a fitted cap booster with no charge, never a loaded one or a hold stack", () => {
    expect(unloadedCapBoosters(`[Guardian, x]
Heavy Capacitor Booster II, Navy Cap Booster 800
Medium Capacitor Booster II
Ammatar Navy Medium Capacitor Booster /OFFLINE

Navy Cap Booster 800 x20
Heavy Capacitor Booster II x1`)).toBe(1);
    expect(unloadedCapBoosters("[Rifter, x]\nDamage Control II")).toBe(0);
    expect(unloadedCapBoosters(null)).toBe(0);
  });

  it("says what the cap figure was timed with", () => {
    expect(capLine({ capStable: true })).toBe("Cap stable");
    expect(capLine({ capStable: false, capDepletesIn: 95 })).toBe("Cap empty in 1m 35s");
    expect(capLine({ capStable: true, capLocalRepsOff: true })).toBe("Cap stable (local rep off, as logi flies)");
    expect(capLine({ capStable: false, capDepletesIn: 40, unloadedCapBoosters: 2 }))
      .toBe("Cap empty in 40s (2 cap boosters with no charges loaded — not counted)");
    expect(capLine({ capStable: false, capDepletesIn: null })).toBe("Cap —");
  });
});

describe("commandBursts", () => {
  it("counts fitted bursts by kind", () => {
    const b = commandBursts(`[Claymore, links]
Damage Control II

50MN Microwarpdrive II

Shield Command Burst II, Shield Harmonizing Charge
Shield Command Burst II, Active Shielding Charge
Skirmish Command Burst II, Interdiction Maneuvers Charge
Information Command Burst I
Mining Foreman Burst II
Heavy Assault Missile Launcher II, Scourge Rage Heavy Assault Missile`);
    expect(b.count).toBe(5);
    expect(b.kinds).toEqual([
      { kind: "Shield", count: 2 }, { kind: "Skirmish", count: 1 }, { kind: "Information", count: 1 }, { kind: "Mining", count: 1 },
    ]);
    expect(burstsText(b)).toBe("2× Shield, Skirmish, Information, Mining");
  });

  it("leaves out bursts in the hold, offline ones and the charges themselves", () => {
    const b = commandBursts(`[Damnation, x]
Armor Command Burst II, Armor Energizing Charge
Armor Command Burst II /OFFLINE


Armor Command Burst II x1
Armor Energizing Charge x200`);
    expect(b).toEqual({ count: 1, kinds: [{ kind: "Armor", count: 1 }] });
  });

  it("is zero, not unknown, for a fit with none — and says so", () => {
    const b = commandBursts("[Rifter, x]\nDamage Control II");
    expect(b).toEqual({ count: 0, kinds: [] });
    expect(burstsText(b)).toBe("none");
    expect(burstsText(null)).toBeNull();
    expect(commandBursts(null).count).toBe(0);
  });
});

describe("fleetFitStats", () => {
  const pilot = (name, role, stats) => ({ slot: { characterId: name.length, characterName: name, role }, stats });
  const base = {
    dps: 0, droneDps: 0, alpha: 0, ehp: 0, layers: { shield: 0, armor: 0, hull: 0 },
    resonance: { shield: 0.5, armor: 0.25, hull: 0.67 }, selfRep: 0,
    remoteArmor: 0, remoteShield: 0, damage: { em: 0, thermal: 0, kinetic: 0, explosive: 0 },
    velocity: 1000, align: 6, capStable: true, capDepletesIn: null,
  };
  const pilots = [
    pilot("Brawler", "dps", { ...base, dps: 300, alpha: 900, ehp: 20000, damage: { ...base.damage, kinetic: 300 }, velocity: 900 }),
    pilot("Tackle", "tackle", { ...base, dps: 50, ehp: 4000, velocity: 3000, align: 3, capStable: false, capDepletesIn: 75 }),
    pilot("Logi", "logi", { ...base, ehp: 30000, remoteArmor: 300, remoteShield: 40, align: 9 }),
    pilot("NoFit", "dps", null),
    pilot("Broken", "ewar", { error: "unknown type Foo" }),
  ];
  const f = fleetFitStats(pilots, { tank: "armor" });

  it("sums only the pilots it could calculate, and says who it couldn't", () => {
    expect(f.pilots).toBe(5);
    expect(f.calculated).toBe(3);
    expect(f.failed).toEqual([{ name: "Broken", error: "unknown type Foo" }]);
    expect(f.failedShips).toBe(1);
    expect(f.dps).toBe(350);
    expect(f.ehp).toBe(54000);
    expect(f.weakest).toEqual({ name: "Tackle", ehp: 4000 });
  });

  it("names a repeated failure once but still counts every ship it covers", () => {
    // A theory row of three copies of one unreadable fit: one sentence, three ships.
    const broken = pilot("×3", "dps", { error: "unknown type Foo" });
    const g = fleetFitStats([pilots[0], broken, broken, broken], { tank: "armor" });
    expect(g.failed).toHaveLength(1);
    expect(g.failedShips).toBe(3);
    // Everything not calculated is a failure — none of it is "has no fit".
    expect(g.calculated).toBe(g.pilots - g.failedShips);
  });

  it("splits reps by the fleet's tank and estimates what logi can hold", () => {
    expect(f.onTankReps).toBe(300);
    expect(f.offTankReps).toBe(40);
    // 300 HP/s against a 0.25 mean armor resonance = 1,200 DPS held.
    expect(f.logiHolds).toBeCloseTo(1200);
    expect(fleetFitStats(pilots.slice(0, 2), { tank: "armor" }).logiHolds).toBeNull();
  });

  it("names the slowest ship, the slowest aligner and who runs dry first", () => {
    expect(f.slowest).toEqual({ name: "Brawler", velocity: 900 });
    expect(f.slowestAlign).toEqual({ name: "Logi", ship: null, align: 9 });
    expect(f.medianAlign).toBe(6);
    expect(f.alignShips).toBe(3);
    expect(f.capStable).toBe(2);
    expect(f.firstDry).toEqual({ name: "Tackle", seconds: 75 });
  });

  it("counts links over the calculated fits only", () => {
    const withLinks = (n) => ({ ...base, bursts: { count: n, kinds: n ? [{ kind: "Armor", count: n }] : [] } });
    const g = fleetFitStats([pilot("Claymore", "dps", withLinks(3)), pilot("Thorax", "dps", withLinks(0)), pilot("NoFit", "dps", null)], { tank: "armor" });
    expect(g.bursts).toBe(3);
    expect(g.burstShips).toBe(1);
  });

  it("sums self-reps over the ships that have a repairer, and says how many", () => {
    expect(f.selfRep).toBe(0);
    expect(f.selfRepShips).toBe(0);
    const g = fleetFitStats([
      pilot("Rep A", "dps", { ...base, selfRep: 60 }),
      pilot("Rep B", "dps", { ...base, selfRep: 40 }),
      pilot("NoRep", "dps", { ...base, selfRep: 0 }),
    ], { tank: "armor" });
    expect(g.selfRep).toBe(100);
    expect(g.selfRepShips).toBe(2);
    expect(g).not.toHaveProperty("passiveRegen");
  });

  it("shares damage types without dividing by zero", () => {
    expect(f.damageShare.kinetic).toBe(1);
    expect(fleetFitStats([], { tank: "shield" }).damageShare.em).toBe(0);
  });

  it("orders the per-pilot chart by role, scaling each column on its own", () => {
    const bars = pilotBars(pilots, ["dps", "tackle", "ewar", "logi"]);
    expect(bars.map((b) => b.name)).toEqual(["Brawler", "Tackle", "Logi"]);
    expect(bars[0].dpsPct).toBe(100);
    expect(bars[2].ehpPct).toBe(100);
    expect(bars[1].ehpPct).toBeCloseTo(13.33, 1);
  });
});

describe("mainBodySpeed", () => {
  const ship = (shipName, velocity, extra = {}) => ({ slot: { characterName: shipName, shipName, ...extra }, stats: velocity === undefined ? null : { velocity } });

  it("is the speed of the hull most of the fleet flies, not the slowest ship", () => {
    const s = mainBodySpeed([ship("Ferox", 900), ship("Ferox", 1100), ship("Ferox", 1000), ship("Thorax", 1300), ship("Abaddon", 400)]);
    expect(s).toEqual({ basis: "hull", hull: "Ferox", count: 3, calculated: 3, velocity: 1000 });
  });

  it("counts hulls over every pilot, fit or not — a fit is optional", () => {
    // Ten Moas with no fit are still the main body; two Ferox fits don't speak for them.
    const moas = Array.from({ length: 10 }, () => ship("Moa"));
    const unread = mainBodySpeed([...moas, ship("Ferox", 1450), ship("Ferox", 1450)]);
    expect(unread).toEqual({ basis: "unread", hull: "Moa", count: 10, calculated: 0, velocity: null });
    // Two of the ten timed: the Moa line's speed, and how much of it was read.
    const partly = mainBodySpeed([...moas.slice(0, 8), ship("Moa", 600), ship("Moa", 640), ship("Ferox", 1450)]);
    expect(partly).toEqual({ basis: "hull", hull: "Moa", count: 10, calculated: 2, velocity: 620 });
  });

  it("groups a hull case-insensitively and breaks a tie toward a known, slower hull", () => {
    const s = mainBodySpeed([ship("Moa", 600), ship("moa", 600), ship("Claw", 4000), ship("Claw", 4200)]);
    expect(s).toMatchObject({ basis: "hull", hull: "Moa", count: 2, velocity: 600 });
    // A tied hull nobody pasted a fit for doesn't win over one we can time.
    expect(mainBodySpeed([ship("Moa"), ship("Moa"), ship("Claw", 4000), ship("Claw", 4200)]))
      .toMatchObject({ basis: "hull", hull: "Claw" });
  });

  it("doesn't count a theory row whose hull didn't resolve", () => {
    const typo = Array.from({ length: 5 }, () => ship("Thorx", undefined, { shipCheck: "unknown" }));
    const module = Array.from({ length: 5 }, () => ship("Warp Scrambler II", undefined, { shipCheck: "not_ship" }));
    expect(mainBodySpeed([...typo, ...module, ship("Moa", 600), ship("Moa", 640)]))
      .toMatchObject({ basis: "hull", hull: "Moa", count: 2 });
  });

  it("falls back to the median ship when no hull is flown twice", () => {
    expect(mainBodySpeed([ship("Moa", 600), ship("Claw", 4000), ship("Thorax", 1200)]))
      .toEqual({ basis: "median", hull: null, count: 3, calculated: 3, velocity: 1200 });
    // A lone ship is its own main body.
    expect(mainBodySpeed([ship("Thorax", 1200)])).toMatchObject({ basis: "hull", hull: "Thorax", count: 1 });
  });

  it("is null with nothing to say, and skips ships with no speed", () => {
    expect(mainBodySpeed([])).toBeNull();
    expect(mainBodySpeed(null)).toBeNull();
    expect(mainBodySpeed([ship(null), ship(null)])).toBeNull();
    // Named but never timed: the hull is known, its speed is not.
    expect(mainBodySpeed([ship("Moa", null), ship("Moa", 0)])).toMatchObject({ basis: "unread", velocity: null });
  });

  it("words what the number is and how much of it was read", () => {
    expect(speedBasisLine({ basis: "hull", hull: "Moa", count: 3, calculated: 3 })).toBe("most flown: 3× Moa");
    expect(speedBasisLine({ basis: "hull", hull: "Moa", count: 10, calculated: 2 })).toBe("most flown: 10× Moa · speed from 2 fits");
    expect(speedBasisLine({ basis: "hull", hull: "Moa", count: 10, calculated: 1 })).toBe("most flown: 10× Moa · speed from 1 fit");
    expect(speedBasisLine({ basis: "unread", hull: "Moa", count: 10, calculated: 0 })).toBe("most flown: 10× Moa — no Moa fit to time");
    expect(speedBasisLine({ basis: "median" })).toBe("median ship — no hull flown twice");
    expect(speedBasisLine(null)).toBeNull();
  });
});

describe("formatters", () => {
  it("compacts stats and times", () => {
    expect(fmtStat(312.4)).toBe("312");
    expect(fmtStat(1440)).toBe("1.4k");
    expect(fmtStat(24130)).toBe("24.1k");
    expect(fmtStat(1_250_000)).toBe("1.3M");
    expect(fmtStat(NaN)).toBe("—");
    expect(fmtSeconds(48.4)).toBe("48s");
    expect(fmtSeconds(135)).toBe("2m 15s");
    expect(fmtSeconds(120)).toBe("2m");
  });
});

// ── Ammo & range ─────────────────────────────────────────────────────────────

const turret = (optimal, falloff) => ({ kind: "turret", optimal, falloff });
// A Kikimora-shaped model: one disintegrator with four charges in the hold.
const kikiGroup = {
  typeId: 47914, name: "Light Entropic Disintegrator II", count: 1, kind: "weapon",
  options: [
    { chargeId: 47927, name: "Mystic S", loaded: true, dps: 407, alphaDelta: 0, damage: { em: 200, thermal: 207, kinetic: 0, explosive: 0 }, profile: turret(37968, 1.25) },
    { chargeId: 47926, name: "Occult S", loaded: false, dps: 572, alphaDelta: 133, damage: { em: 286, thermal: 286, kinetic: 0, explosive: 0 }, profile: turret(15187, 1.25) },
    { chargeId: 47925, name: "Meson Exotic Plasma S", loaded: false, dps: 330, alphaDelta: -61, damage: { em: 165, thermal: 165, kinetic: 0, explosive: 0 }, profile: turret(45562, 1.25) },
  ],
};
const droneGroup = {
  typeId: "drones", name: "Drones", count: 1, kind: "drone",
  options: [{ chargeId: null, name: "Drones", loaded: true, dps: 100, alphaDelta: 0, damage: { em: 0, thermal: 100, kinetic: 0, explosive: 0 }, profile: { kind: "drone", range: 60000 } }],
};
const kiki = { dps: 507, droneDps: 100, alpha: 328, damage: { em: 200, thermal: 307, kinetic: 0, explosive: 0 }, ammo: { groups: [kikiGroup, droneGroup] } };

describe("range rules", () => {
  it("reads a missile's reach from its charge, a turret's from its optimal and falloff", () => {
    const missile = { attributes: new Map(), charge: { attributes: new Map([[37, { value: 9675 }], [281, { value: 9750 }]]) } };
    expect(rangeProfile(missile)).toEqual({ kind: "missile", range: 94331.25 });
    const gun = { attributes: new Map([[54, { value: 2812 }], [158, { value: 2500 }]]) };
    expect(rangeProfile(gun)).toEqual({ kind: "turret", optimal: 2812, falloff: 2500 });
    expect(rangeProfile({ attributes: new Map([[99, { value: 3000 }]]) })).toEqual({ kind: "smartbomb", range: 3000 });
    expect(rangeProfile({ attributes: new Map() })).toEqual({ kind: "unknown" });
  });

  it("turrets fall off on EVE's curve, missiles and drones stop dead at their reach", () => {
    expect(rangeFactor(turret(10000, 5000), 10000)).toBe(1);
    // One falloff out is a 50% chance to hit — a little under half the damage
    // once wrecking hits are weighed in.
    expect(rangeFactor(turret(10000, 5000), 15000)).toBeCloseTo(turretDamageShare(0.5), 6);
    expect(turretDamageShare(0.5)).toBeCloseTo(0.389, 3);
    expect(turretDamageShare(1)).toBe(1);
    expect(rangeFactor(turret(10000, 5000), 40000)).toBe(0);
    expect(rangeFactor(turret(10000, 0), 10001)).toBe(0);
    expect(rangeFactor({ kind: "missile", range: 50000 }, 50000)).toBe(1);
    expect(rangeFactor({ kind: "missile", range: 50000 }, 50001)).toBe(0);
    // A weapon whose reach we can't read counts in full rather than vanishing.
    expect(rangeFactor({ kind: "unknown" }, 1e6)).toBe(1);
    expect(profileReach(turret(10000, 5000))).toBe(20000);
    expect(fmtReach(turret(2812, 2500))).toBe("2.8 + 2.5 km");
    expect(fmtReach(turret(15187, 1.25))).toBe("15.2 km");
    expect(fmtReach({ kind: "missile", range: 120400 })).toBe("120 km");
    expect(fmtReach({ kind: "unknown" })).toBe("range unknown");
  });

  it("chooses the loaded charge, or the best at range (the loaded one on a tie)", () => {
    expect(chooseOption(kikiGroup).name).toBe("Mystic S");
    expect(chooseOption(kikiGroup, { mode: "best", meters: 0 }).name).toBe("Occult S");
    expect(chooseOption(kikiGroup, { mode: "best", meters: 30000 }).name).toBe("Mystic S");
    expect(chooseOption(kikiGroup, { mode: "best", meters: 42000 }).name).toBe("Meson Exotic Plasma S");
    // Out of reach of everything: nothing beats the loaded charge, so it stays.
    expect(chooseOption(kikiGroup, { mode: "best", meters: 90000 }).name).toBe("Mystic S");
    expect(hasAmmoChoice(kiki)).toBe(true);
    expect(hasAmmoChoice({ ammo: { groups: [droneGroup] } })).toBe(false);
    expect(hasRangedDamage({ ammo: { groups: [droneGroup] } })).toBe(true);
    expect(hasRangedDamage({ ammo: { groups: [] } })).toBe(false);
    expect(hasRangedDamage(null)).toBe(false);
  });
});

describe("applyAmmo", () => {
  it("hands back the same object for the default view, a fit with no model, and an error", () => {
    expect(applyAmmo(kiki, DEFAULT_AMMO_VIEW)).toBe(kiki);
    const plain = { dps: 300 };
    expect(applyAmmo(plain, { meters: 20000, mode: "best" })).toBe(plain);
    const err = { error: "x" };
    expect(applyAmmo(err, { meters: 1 })).toBe(err);
  });

  it("re-adds DPS, volley and the damage split under the choice and the range", () => {
    const best = applyAmmo(kiki, { meters: 0, mode: "best" });
    expect(best.dps).toBe(672);
    expect(best.alpha).toBe(461);
    expect(best.damage.em).toBe(286);
    expect(best.ammoView.chosen).toEqual([{
      typeId: 47914, weapon: "Light Entropic Disintegrator II", chargeId: 47926, name: "Occult S", loaded: false,
      profile: turret(15187, 1.25), inReach: true,
    }]);
    // Past the disintegrator's 38 km only the drones (60 km) still land.
    const far = applyAmmo(kiki, { meters: 50000, mode: "loaded" });
    expect(far.dps).toBe(100);
    expect(far.droneDps).toBe(100);
    expect(far.damage.em).toBe(0);
    expect(far.ammoView.chosen[0].inReach).toBe(false);
    // A trace three falloffs out reads as out of reach too.
    const gunOnly = { dps: 100, alpha: 0, damage: {}, ammo: { groups: [{ typeId: 1, name: "Gun", count: 1, kind: "weapon",
      options: [{ chargeId: 2, name: "Scorch S", loaded: true, dps: 100, alphaDelta: 0, damage: {}, profile: turret(10000, 3000) }] }] } };
    expect(applyAmmo(gunOnly, { meters: 20000 }).ammoView.chosen[0].inReach).toBe(false);
    expect(applyAmmo(gunOnly, { meters: 12000 }).ammoView.chosen[0].inReach).toBe(true);
    expect(applyAmmo(kiki, { meters: 70000 }).dps).toBe(0);
    // DPS the groups don't cover is kept, never dropped.
    expect(applyAmmo({ ...kiki, dps: 557 }, { meters: 70000 }).dps).toBe(50);
    expect(applyAmmo({ dps: 16, alpha: 0, damage: {}, ammo: { groups: [] } }, { meters: 20000 }).dps).toBe(16);
  });

  it("holds a ship with its own range there, firing the best charge for it", () => {
    const view = withRange(withFleetRange(DEFAULT_AMMO_VIEW, 20000), 2, 42000);
    expect(shipView(view, 1)).toEqual({ meters: 20000, mode: "best" });
    expect(shipView(view, 2)).toEqual({ meters: 42000, mode: "best" });
    // Its own range always means best ammo, even with the fleet as pasted.
    expect(shipView({ ...view, mode: "loaded" }, 2).mode).toBe("best");
    const m = new Map([[1, kiki], [2, kiki], [3, { error: "x" }]]);
    const out = applyAmmoToMap(m, view);
    expect(out.get(1).ammoView.chosen[0].name).toBe("Mystic S");        // best at 20 km
    expect(out.get(2).ammoView.chosen[0].name).toBe("Meson Exotic Plasma S");
    expect(out.get(3)).toEqual({ error: "x" });
    expect(applyAmmoToMap(m, DEFAULT_AMMO_VIEW)).toBe(m);
  });

  it("turns on auto ammo when a range is picked, until someone chooses the switch", () => {
    expect(withFleetRange(DEFAULT_AMMO_VIEW, 20000).mode).toBe("best");
    expect(withFleetRange(DEFAULT_AMMO_VIEW, 0).mode).toBe("loaded");
    const chosen = { ...DEFAULT_AMMO_VIEW, mode: "loaded", modeSet: true };
    expect(withFleetRange(chosen, 20000).mode).toBe("loaded");
  });

  it("sets and clears a ship's own range", () => {
    let v = withRange(DEFAULT_AMMO_VIEW, 1, 40000);
    expect(v.ranges).toEqual({ 1: 40000 });
    expect(rangedCount(v)).toBe(1);
    expect(isDefaultAmmoView(v)).toBe(false);
    v = withRange(v, 1, 0);                  // point blank is a range too
    expect(v.ranges).toEqual({ 1: 0 });
    v = withRange(v, 1, null);
    expect(v.ranges).toEqual({});
    expect(isDefaultAmmoView(v)).toBe(true);
    expect(DEFAULT_AMMO_VIEW.ranges).toEqual({});
  });

  it("offers the preset ranges the fleet can reach", () => {
    expect(rangeOptions(20000)).toEqual([0, 5000, 10000, 15000, 20000]);
    expect(rangeOptions(20000, 12500)).toEqual([0, 5000, 10000, 12500, 15000, 20000]);
    expect(nearestPreset(13000, 60000)).toBe(15000);
    expect(nearestPreset(42600, 60000)).toBe(45000);
  });

  it("draws fleet DPS against range, holding ships at their own range, and sizes the axis", () => {
    const view = withRange({ ...DEFAULT_AMMO_VIEW, mode: "loaded" }, "b", 0);
    const series = dpsByRange([{ stats: kiki, key: "a" }, { stats: kiki, key: "b" }, { stats: { error: "x" }, key: "c" }], view, 60000, 7);
    expect(series.map((p) => p.meters)).toEqual([0, 10000, 20000, 30000, 40000, 50000, 60000]);
    expect(series[0].dps).toBe(507 + 672);         // "b" fires its best at point blank
    expect(series[6].dps).toBe(100 + 672);         // "a" only has its drones; "b" stays put
    for (let i = 1; i < series.length; i++) expect(series[i].dps).toBeLessThanOrEqual(series[i - 1].dps);
    expect(fleetReach([kiki, null, { error: "x" }])).toBe(60000);
    expect(rangeAxisMax(60000)).toBe(60000);
    expect(rangeAxisMax(15200)).toBe(20000);
    expect(rangeAxisMax(0)).toBe(10000);
    expect(rangeAxisMax(1e7)).toBe(300000);
    expect(fmtKm(12500)).toBe("12.5 km");
    expect(fmtKm(20000)).toBe("20 km");
  });
});

describe("range chart axis", () => {
  it("puts round gridlines on the DPS axis", () => {
    expect(dpsTicks(4790)).toEqual({ top: 5000, ticks: [0, 1000, 2000, 3000, 4000, 5000] });
    expect(dpsTicks(830)).toEqual({ top: 1000, ticks: [0, 200, 400, 600, 800, 1000] });
    expect(dpsTicks(400)).toEqual({ top: 400, ticks: [0, 100, 200, 300, 400] });
    expect(dpsTicks(123456).top).toBe(125000);
    expect(dpsTicks(0).ticks).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
  });

  const series = [{ meters: 0, dps: 1000 }, { meters: 10000, dps: 1000 }, { meters: 20000, dps: 400 }, { meters: 30000, dps: 0 }];
  it("reads DPS at any range between samples", () => {
    expect(dpsAt(series, 0)).toBe(1000);
    expect(dpsAt(series, 15000)).toBe(700);
    expect(dpsAt(series, 99999)).toBe(0);
    expect(dpsAt([], 5)).toBe(null);
  });

  it("names point blank, where it halves and where it runs out — or says it doesn't", () => {
    const m = falloffMarks(series);
    expect(m.pointBlank).toBe(1000);
    expect(m.halfAt).toBeCloseTo(18333.33, 1);
    expect(m.goneAt).toBeCloseTo(28750, 1);
    // A fleet that never halves inside the chart (ships held at their range): null, not a guess.
    expect(falloffMarks([{ meters: 0, dps: 500 }, { meters: 50000, dps: 300 }])).toEqual({ pointBlank: 500, halfAt: null, goneAt: null });
    expect(falloffMarks([])).toEqual({ pointBlank: 0, halfAt: null, goneAt: null });
  });
});

// The real engine, in Node. Pins that the attribute IDs above still mean what
// they meant — an engine or SDE upgrade that renumbers them fails here rather
// than shipping a Fleet stats panel full of zeros.
const ENGINE = new URL("../../node_modules/@eveshipfit/dogma-engine/", import.meta.url);
const SDE = new URL("../../node_modules/@eveshipfit/sde/dist/sde.dat", import.meta.url);

describe.skipIf(!existsSync(SDE))("against the real dogma engine", () => {
  let calculate;
  beforeAll(async () => {
    const engine = await import("@eveshipfit/dogma-engine");
    await engine.default({ module_or_path: readFileSync(new URL("esf_dogma_engine_bg.wasm", ENGINE)) });
    const bytes = new Uint8Array(readFileSync(SDE));
    engine.load_sde(bytes);
    calculate = createCalculator(engine, skillTypeIds(bytes));
  });

  it("puts sane numbers on an armor Rifter", () => {
    const s = calculate(`[Rifter, brawl]
Damage Control II
Small Ancillary Armor Repairer
200mm Steel Plates II

1MN Afterburner II
Warp Scrambler II
Stasis Webifier II

200mm AutoCannon II, Republic Fleet EMP S
200mm AutoCannon II, Republic Fleet EMP S
200mm AutoCannon II, Republic Fleet EMP S

Small Projectile Burst Aerator I
Small Trimark Armor Pump I
Small Trimark Armor Pump I


Warrior II x2`);
    expect(s.error).toBeUndefined();
    expect(s.dps).toBeGreaterThan(120);
    expect(s.dps).toBeLessThan(260);
    // A Rifter has no drone bandwidth: the Warriors in its bay do nothing.
    expect(s.droneDps).toBe(0);
    expect(s.ehp).toBeGreaterThan(3000);
    expect(s.layers.armor).toBeGreaterThan(s.layers.shield);
    expect(s.selfRep).toBeGreaterThan(0);
    expect(s.remoteArmor).toBe(0);
    expect(s.velocity).toBeGreaterThan(800);
    expect(s.damage.em).toBeGreaterThan(0);
  });

  it("launches only what bandwidth and the five-drone limit allow", () => {
    // Drone boats carry spare flights. Counting the whole bay doubled or
    // tripled their DPS; one flight's worth is what actually shoots.
    const one = calculate("[Ishtar, d]\n\nOgre II x5");
    const three = calculate("[Ishtar, d]\n\nOgre II x5\nHammerhead II x5\nHobgoblin II x5");
    expect(one.droneDps).toBeGreaterThan(0);
    expect(three.droneDps).toBeCloseTo(one.droneDps, 1);
    // 75 Mbit/s fits three 25 Mbit/s Ogres, not five.
    const vexorOgres = calculate("[Vexor, d]\n\nOgre II x5");
    const vexorHammers = calculate("[Vexor, d]\n\nHammerhead II x5");
    expect(vexorOgres.droneDps).toBeLessThan(one.droneDps);
    expect(vexorHammers.droneDps).toBeGreaterThan(0);
  });

  it("puts drone damage in the ship's DPS, which is what Fleet DPS sums", () => {
    const ishtar = calculate("[Ishtar, d]\n\nOgre II x5");
    expect(ishtar.dps).toBeCloseTo(ishtar.droneDps, 3);
    const vexor = calculate(`[Vexor, g]

Warp Scrambler II

Heavy Neutron Blaster II, Void M
Heavy Neutron Blaster II, Void M


Hammerhead II x5`);
    expect(vexor.droneDps).toBeGreaterThan(0);
    expect(vexor.dps).toBeGreaterThan(vexor.droneDps);
  });

  it("reads no self-reps off a shield ship without a booster — passive regen isn't one", () => {
    const tank = "[Caracal, x]\nDamage Control II\n\nLarge Shield Extender II\n";
    expect(calculate(`${tank}Large Shield Extender II`).selfRep).toBe(0);
    expect(calculate(`${tank}Medium Shield Booster II`).selfRep).toBeGreaterThan(0);
  });

  it("finds a Scimitar's remote shield reps", () => {
    const s = calculate(`[Scimitar, logi]
Damage Control II

50MN Microwarpdrive II
Large Shield Extender II
Multispectrum Shield Hardener II

Large Remote Shield Booster II
Large Remote Shield Booster II
Large Remote Shield Booster II
Large Remote Shield Booster II`);
    expect(s.error).toBeUndefined();
    expect(s.remoteShield).toBeGreaterThan(150);
    expect(s.remoteArmor).toBe(0);
    expect(s.dps).toBe(0);
  });

  it("aligns with the MWD off, keeps speed with it on, and counts links", () => {
    const eft = `[Claymore, links]
Damage Control II

50MN Microwarpdrive II
Stasis Webifier II

Shield Command Burst II, Shield Harmonizing Charge
Skirmish Command Burst II, Interdiction Maneuvers Charge`;
    const s = calculate(eft);
    expect(s.error).toBeUndefined();
    // An MWD's mass makes the prop-on align seconds slower.
    expect(s.alignProp).toBeGreaterThan(s.align + 1);
    // Speed is still read prop on: an MWD Claymore is well past its base speed.
    expect(s.velocity).toBeGreaterThan(500);
    expect(s.bursts.count).toBe(2);
    // No prop module: no second pass, one align.
    const bare = calculate("[Claymore, bare]\nDamage Control II");
    expect(bare.align).toBeCloseTo(bare.alignProp, 6);
    expect(bare.align).toBeCloseTo(s.align, 1);
  });

  it("times a logi's cap with the local rep off, and counts a loaded cap booster", () => {
    const guardian = `[Guardian, logi]
Damage Control II
Medium Armor Repairer II
Multispectrum Energized Membrane II

10MN Afterburner II
Large Cap Battery II

Large Remote Armor Repairer II
Large Remote Armor Repairer II
Large Remote Armor Repairer II
Large Remote Armor Repairer II`;
    const s = calculate(guardian);
    expect(s.error).toBeUndefined();
    expect(s.capLocalRepsOff).toBe(true);
    expect(s.remoteArmor).toBeGreaterThan(0);
    // An offline repairer draws nothing: the same as no repairer at all.
    const noRep = calculate(guardian.replace("Medium Armor Repairer II\n", ""));
    expect(s.capDepletesIn).toBeCloseTo(noRep.capDepletesIn, 0);
    // A loaded cap booster is counted: this Guardian is then cap stable.
    const boosted = calculate(guardian.replace("Large Cap Battery II", "Heavy Capacitor Booster II, Navy Cap Booster 800"));
    expect(boosted.capStable).toBe(true);
    expect(boosted.unloadedCapBoosters).toBe(0);
    // Empty, it is not — and the line says why.
    const empty = calculate(guardian.replace("Large Cap Battery II", "Heavy Capacitor Booster II"));
    expect(empty.capStable).toBe(false);
    expect(empty.unloadedCapBoosters).toBe(1);
  });

  it("keeps a brawler's local rep running for cap", () => {
    const s = calculate("[Rifter, brawl]\nSmall Ancillary Armor Repairer\n\n1MN Afterburner II");
    expect(s.capLocalRepsOff).toBe(false);
  });

  it("applies drugs and implants listed in the pasted fit", () => {
    const eft = "[Guardian, d]\n\n10MN Afterburner II\n\nLarge Remote Armor Repairer II\nLarge Remote Armor Repairer II";
    const plain = calculate(eft);
    const drugged = calculate(`${eft}\n\n\nStandard Mindflood Booster`);
    expect(drugged.capDepletesIn).toBeGreaterThan(plain.capDepletesIn);
  });

  it("skills matter: level IV does less than level V", () => {
    const eft = "[Caracal, k]\n\n\nRapid Light Missile Launcher II, Scourge Fury Light Missile\nRapid Light Missile Launcher II, Scourge Fury Light Missile";
    expect(calculate(eft, 4).dps).toBeLessThan(calculate(eft, 5).dps);
  });

  it("reports an unreadable fit instead of throwing", () => {
    expect(calculate("[Notaship, x]\nFoo").error).toMatch(/unknown type/i);
  });

  it("offers every charge in the hold a weapon can fire, and how far each reaches", () => {
    const s = calculate(`[Kikimora, TRIG Kikimora]
Small Core Defense Field Extender II

5MN Quad LiF Restrained Microwarpdrive
Republic Fleet Medium Shield Extender
Warp Disruptor II

Light Entropic Disintegrator II, Mystic S

Small EM Shield Reinforcer II

Occult S x2000
Tetryon Exotic Plasma S x2000
Nanite Repair Paste x50
`);
    const gun = s.ammo.groups.find((g) => g.name === "Light Entropic Disintegrator II");
    const names = gun.options.map((o) => o.name);
    expect(names).toEqual(["Mystic S", "Occult S", "Tetryon Exotic Plasma S"]);   // no paste
    const occult = gun.options[1];
    const mystic = gun.options[0];
    expect(mystic.loaded).toBe(true);
    expect(occult.dps).toBeGreaterThan(mystic.dps);
    expect(occult.profile.kind).toBe("turret");
    expect(occult.profile.optimal).toBeLessThan(mystic.profile.optimal);
    // The groups add up to the engine's own ship figure.
    const loaded = s.ammo.groups.reduce((n, g) => n + g.options.find((o) => o.loaded).dps, 0);
    expect(loaded).toBeCloseTo(s.dps, 3);
    // And best-at-point-blank is the Occult figure, the rest unchanged.
    expect(applyAmmo(s, { mode: "best" }).dps).toBeCloseTo(s.dps - mystic.dps + occult.dps, 3);
  });

  it("reads a weapon pasted with no charge in it as unloaded, not an error", () => {
    // A scheduled fleet's pasted fits: railguns with no ", Ammo", charges in the hold.
    const s = calculate(`[Astarte, POSH]
Magnetic Field Stabilizer II

Warp Disruptor II

250mm Railgun II
250mm Railgun II

Antimatter Charge M x2000
Spike M x2000
`);
    expect(s.error).toBeUndefined();
    const gun = s.ammo.groups.find((g) => g.name === "250mm Railgun II");
    expect(gun.options[0]).toMatchObject({ loaded: true, dps: 0, name: "no charge" });
    expect(gun.options.slice(1).map((o) => o.name)).toEqual(["Antimatter Charge M", "Spike M"]);
    expect(gun.options[0].profile.kind).toBe("turret");
    // As loaded it deals what the engine says (nothing from the guns); Auto fires from the hold.
    expect(applyAmmo(s, { meters: 5000 }).dps).toBeCloseTo(s.dps, 3);
    expect(applyAmmo(s, { mode: "best" }).dps).toBeGreaterThan(s.dps);
  });

  it("gives a missile its flight range, drones their control range, and a smartbomb no ammo", () => {
    const caracal = calculate(`[Caracal, x]
Heavy Missile Launcher II, Scourge Heavy Missile

Scourge Fury Heavy Missile x100
`);
    const hml = caracal.ammo.groups[0];
    expect(hml.options.map((o) => o.name)).toEqual(["Scourge Heavy Missile", "Scourge Fury Heavy Missile"]);
    expect(hml.options[0].profile.kind).toBe("missile");
    expect(hml.options[0].profile.range).toBeGreaterThan(hml.options[1].profile.range);   // Fury flies shorter

    const vexor = calculate(`[Vexor, x]
Heavy Ion Blaster II, Void M
Small EMP Smartbomb II

Hammerhead II x5

Null M x100
`);
    const bomb = vexor.ammo.groups.find((g) => g.name === "Small EMP Smartbomb II");
    expect(bomb.options).toHaveLength(1);
    const drones = vexor.ammo.groups.find((g) => g.kind === "drone");
    expect(drones.options[0].dps).toBeCloseTo(vexor.droneDps, 3);
    expect(drones.options[0].profile.range).toBeGreaterThan(0);
    expect(vexor.ammo.groups.some((g) => g.kind === "other")).toBe(false);
  });
});
