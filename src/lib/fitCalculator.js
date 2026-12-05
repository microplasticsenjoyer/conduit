// The fit calculator around an initialised dogma engine — split from
// fitEngine.js so it has no asset imports and can be tested in Node against the
// real engine (fitStatsLogic.test.js), which is what pins the attribute IDs.

import { allSkillsAt } from "./sdeSkills.js";
import {
  A, DAMAGE_TYPES, RANGE_ATTR, attr, commandBursts, localRepsOffFit, propOffFit, rangeProfile,
  summarizeCalculation, unloadedCapBoosters,
} from "../components/fitStatsLogic.js";

// Bounds on the extra calculations a fit's ammo choices cost: a weapon is
// tried with at most this many cargo charges, and at most this many weapon
// kinds are offered. Each try is one engine run (~5 ms).
export const MAX_AMMO_CANDIDATES = 12;
export const MAX_AMMO_GROUPS = 4;

const MODULE_SLOTS = new Set(["high", "medium", "low"]);
const RUNNING = new Set(["active", "overload"]);
const val = (v) => (Number.isFinite(v) ? v : 0);

/** One item's damage split by type, the summarizeCalculation rule: the charge's, else its own. */
function itemDamage(item, dps) {
  const out = { em: 0, thermal: 0, kinetic: 0, explosive: 0 };
  if (!(dps > 0)) return out;
  const fromCharge = DAMAGE_TYPES.map((d) => val(attr(item?.charge, d.attr)));
  const parts = fromCharge.some((x) => x > 0) ? fromCharge : DAMAGE_TYPES.map((d) => val(attr(item, d.attr)));
  const sum = parts.reduce((a, b) => a + b, 0);
  if (sum > 0) DAMAGE_TYPES.forEach((d, k) => { out[d.key] = (dps * parts[k]) / sum; });
  return out;
}

function addDamage(into, from) {
  for (const d of DAMAGE_TYPES) into[d.key] += val(from[d.key]);
  return into;
}

/**
 * The fit's damage regrouped by weapon, with every cargo charge each weapon
 * accepts as an option: `{ groups: [{ typeId, name, count, kind, options:
 * [{ chargeId, name, loaded, dps, alphaDelta, damage, profile }] }] }`.
 * "Accepts" is the engine's own rule — a charge whose swap breaks a
 * charge-group or charge-size rule is dropped, and so is one that deals no
 * damage (a script, cap booster charges). Drones are one group, reaching the
 * character's control range. Whatever DPS the groups don't account for
 * (fighters, anything exotic) is a fixed group of unknown reach, so the
 * groups always add up to the ship's own figure.
 */
export function ammoModel(engine, fit, calc, nameOf) {
  const items = fit?.items ?? [];
  const shipDps = val(attr(calc?.ship, A.dps));
  const baseAlpha = val(attr(calc?.ship, A.alpha));
  const groups = new Map();
  items.forEach((it, i) => {
    const r = calc.items[i];
    if (!MODULE_SLOTS.has(it.slot?.type) || !RUNNING.has(r?.state)) return;
    const dps = val(attr(r, A.dps));
    const takesCharge = attr(r, RANGE_ATTR.chargeGroup) > 0;
    if (!(dps > 0) && !(takesCharge && !it.charge)) return;
    const g = groups.get(it.type_id) ?? { typeId: it.type_id, indexes: [], dps: 0, takesCharge };
    g.indexes.push(i);
    g.dps += dps;
    groups.set(it.type_id, g);
  });
  const cargo = [...new Set(items.filter((it) => it.slot?.type === "cargo").map((it) => it.type_id))]
    .slice(0, MAX_AMMO_CANDIDATES);

  const sumGroup = (c, idx) => {
    let dps = 0;
    const damage = { em: 0, thermal: 0, kinetic: 0, explosive: 0 };
    for (const i of idx) {
      const d = val(attr(c.items[i], A.dps));
      dps += d;
      addDamage(damage, itemDamage(c.items[i], d));
    }
    return { dps, damage, profile: rangeProfile(c.items[idx[0]]) };
  };

  const out = [];
  const ranked = [...groups.values()].sort((a, b) => b.dps - a.dps);
  ranked.forEach((g, rank) => {
    const loadedId = items[g.indexes[0]].charge?.type_id ?? null;
    const options = [];
    if (g.dps > 0) options.push({ chargeId: loadedId, loaded: true, alphaDelta: 0, ...sumGroup(calc, g.indexes) });
    // Only the biggest few weapon kinds get charge options tried; the rest
    // stay as loaded. A weapon that takes no charge (a smartbomb) gets none:
    // the engine doesn't flag a charge handed to a module with no charge
    // group, and would happily fire blaster ammo from it.
    if (rank < MAX_AMMO_GROUPS && engine && g.takesCharge) {
      for (const chargeId of cargo) {
        if (chargeId === loadedId) continue;
        const swapped = new Set(g.indexes);
        const next = { ...fit, items: items.map((it, i) => (swapped.has(i) ? { ...it, charge: { type_id: chargeId } } : it)) };
        let c;
        try { c = engine.calculate(next, { validate: true }); } catch { continue; }
        const broken = (c.violations ?? []).some((v) => v.target?.type === "charge" && swapped.has(v.target.index));
        if (broken) continue;
        const sum = sumGroup(c, g.indexes);
        if (!(sum.dps > 0)) continue;
        options.push({ chargeId, loaded: false, alphaDelta: val(attr(c.ship, A.alpha)) - baseAlpha, ...sum });
      }
    }
    if (!options.length) return;
    // A weapon pasted with no charge in it (an EFT line with no ", Ammo")
    // deals nothing as loaded — the engine's own figure — so it gets an empty
    // loaded option, and only "Auto for range" fires a charge from the hold.
    // Without one, every reader looking for the loaded option found none.
    if (!options.some((o) => o.loaded)) {
      options.unshift({
        chargeId: null, loaded: true, alphaDelta: 0, dps: 0,
        damage: { em: 0, thermal: 0, kinetic: 0, explosive: 0 },
        profile: rangeProfile(calc.items[g.indexes[0]]),
      });
    }
    for (const o of options) o.name = o.chargeId != null ? nameOf(o.chargeId) : "no charge";
    out.push({ typeId: g.typeId, name: nameOf(g.typeId), count: g.indexes.length, kind: "weapon", options });
  });

  // Drones: one group, in reach out to the character's control range.
  const droneIdx = items.map((it, i) => (it.slot?.type === "drone_bay" && val(attr(calc.items[i], A.dps)) > 0 ? i : -1)).filter((i) => i >= 0);
  // The ship's drone DPS, not the items': a launched flight is one item whose
  // own figure is per drone. The items only give the damage split.
  const droneDps = val(attr(calc?.ship, A.droneDps));
  if (droneIdx.length && droneDps > 0) {
    const sum = sumGroup(calc, droneIdx);
    const scale = sum.dps > 0 ? droneDps / sum.dps : 0;
    for (const d of DAMAGE_TYPES) sum.damage[d.key] *= scale;
    sum.dps = droneDps;
    const range = val(attr(calc.character, RANGE_ATTR.droneControl));
    out.push({
      typeId: "drones", name: "Drones", count: droneIdx.length, kind: "drone",
      options: [{ chargeId: null, name: "Drones", loaded: true, alphaDelta: 0, dps: sum.dps, damage: sum.damage, profile: range > 0 ? { kind: "drone", range } : { kind: "unknown" } }],
    });
  }

  const counted = out.reduce((n, g) => n + val(g.options.find((o) => o.loaded)?.dps), 0);
  const rest = shipDps - counted;
  if (rest > 0.5) {
    const damage = { em: 0, thermal: 0, kinetic: 0, explosive: 0 };
    items.forEach((it, i) => {
      if (groups.has(it.type_id) || droneIdx.includes(i)) return;
      addDamage(damage, itemDamage(calc.items[i], val(attr(calc.items[i], A.dps))));
    });
    out.push({
      typeId: "other", name: "Other", count: 1, kind: "other",
      options: [{ chargeId: null, name: "Other", loaded: true, alphaDelta: 0, dps: rest, damage, profile: { kind: "unknown" } }],
    });
  }
  return { groups: out };
}

/** typeId → name, read back out of the engine's own EFT writer. */
function namer(engine) {
  const names = new Map();
  return (typeId) => {
    if (names.has(typeId)) return names.get(typeId);
    let name = `Type ${typeId}`;
    try {
      const text = engine.save_eft({ ship: { type_id: 587 }, items: [{ type_id: typeId, slot: { type: "cargo" }, quantity: 1, state: "offline" }] });
      const line = String(text).split(/\r?\n/).map((l) => l.trim()).find((l) => l && !l.startsWith("["));
      if (line) name = line.replace(/\s+x\d+$/, "");
    } catch { /* keep the fallback */ }
    names.set(typeId, name);
    return name;
  };
}

/**
 * The calculator, memoised on (skill level, fit text): the sheet re-renders on
 * every poll, and a fit that hasn't changed must not be recalculated.
 */
export function createCalculator(engine, skillIds) {
  const memo = new Map();
  const skillSets = new Map();
  const nameOf = namer(engine);
  return function calculateFit(eft, level = 5) {
    const key = `${level}\n${eft}`;
    if (memo.has(key)) return memo.get(key);
    let result;
    try {
      if (!skillSets.has(level)) skillSets.set(level, allSkillsAt(skillIds, level));
      const character = { skills: skillSets.get(level) };
      // post_load gives the fit the states EVE gives an imported one: prop
      // mods and hardeners on, and drones launched up to the hull's bandwidth
      // and the five-drone limit, best flight first (a Vexor's Ogres go out
      // three of five). Spare flights stay in the bay, and must: forcing every
      // bay drone active counted them all, which put a three-flight Ishtar at
      // 861 DPS rather than 475.
      const settled = engine.post_load({ ...engine.load_eft(eft), character });
      const fit = { ...settled, character };
      const calc = engine.calculate(fit);
      // A second pass with the prop mods off, for align only (speed stays
      // prop on): skipped, and free, for a fit with no prop module running.
      const off = propOffFit(fit, calc);
      // And for logi, one with the local rep off, for cap only: a logi pilot
      // doesn't run it while repping. Implants and drugs in the pasted fit
      // are applied by the engine in every pass.
      const repsOff = localRepsOffFit(fit, calc);
      result = {
        ...summarizeCalculation(calc, fit, {
          propOff: off ? engine.calculate(off) : null,
          capPass: repsOff ? engine.calculate(repsOff) : null,
        }),
        // The charges in the hold, as options per weapon, and how far each
        // reaches — what the Firepower panel's range and ammo controls read.
        ammo: ammoModel(engine, fit, calc, nameOf),
        bursts: commandBursts(eft),
        unloadedCapBoosters: unloadedCapBoosters(eft),
      };
    } catch (err) {
      result = { error: String(err?.message ?? err).replace(/^Error:\s*/, "") };
    }
    if (memo.size >= 400) memo.clear();
    memo.set(key, result);
    return result;
  };
}
