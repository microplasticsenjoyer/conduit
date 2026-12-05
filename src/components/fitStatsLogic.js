// Fleet Comp's firepower & tank numbers — the React-free half.
//
// The numbers come from EVEShip.fit's dogma engine (@eveshipfit/dogma-engine,
// run in the browser by src/lib/fitEngine.js): the same attribute model EVE
// uses, with hull bonuses, skills, stacking penalties and loaded charges. This
// file only shapes its output — one calculation into a pilot summary, and the
// pilots into the fleet's figures — so it is tested with plain objects shaped
// like a calculation, no WASM involved.
//
// Assumptions, stated wherever the numbers are shown: every skill at the
// chosen level (V by default), modules active, drones out, implants and drugs
// only when the pasted fit lists them (the engine applies them, side effects
// unrolled), and EHP against an even split of the four damage types.

// Attribute IDs. Negative IDs are EVEShip.fit's own derived attributes (named
// in sde.dat's dogma_attributes — see @eveshipfit/sde); the rest are EVE's.
export const A = {
  dps: -12,              // damagePerSecondWithoutReload — ship total incl. drones
  droneDps: -14,
  alpha: -11,            // damageAlpha
  ehp: -43,
  shieldEhp: -30,
  armorEhp: -28,
  hullEhp: -29,
  armorRep: -48,         // armorEffectiveRepairRate (EHP/s) — active modules only
  shieldRep: -50,        // shieldEffectiveBoostRate (EHP/s) — no passive regen in it
  hullRep: -49,
  shieldRes: -27,       // shieldDamageEffectiveResonance (1 = no resist)
  armorRes: -25,
  hullRes: -26,
  align: -1,            // seconds to align — with whatever prop mods the fit has on
  capDepletesIn: -7,     // seconds; -1 when stable
  capStablePct: -72,
  velocity: 37,          // maxVelocity, prop module on
  speedBoostFactor: 567, // a prop module's thrust — set on afterburners and MWDs only
  sig: 552,              // signatureRadius
  armorRepAmount: 84,    // armorDamageAmount, per cycle
  shieldRepAmount: 68,   // shieldBonus, per cycle
  hullRepAmount: 83,     // structureDamageAmount, per cycle
  duration: 73,          // ms
  emDamage: 114,
  explosiveDamage: 116,
  kineticDamage: 117,
  thermalDamage: 118,
};

export const DAMAGE_TYPES = [
  { key: "em", label: "EM", attr: A.emDamage },
  { key: "thermal", label: "Thermal", attr: A.thermalDamage },
  { key: "kinetic", label: "Kinetic", attr: A.kineticDamage },
  { key: "explosive", label: "Explosive", attr: A.explosiveDamage },
];

/** An attribute's calculated value, from a Map (what the engine returns) or a plain object. */
export function attr(result, id) {
  const a = result?.attributes;
  if (!a) return undefined;
  const v = typeof a.get === "function" ? a.get(id) : a[id];
  return v?.value;
}

const num = (v) => (Number.isFinite(v) ? v : 0);
const orNull = (v) => (Number.isFinite(v) ? v : null);
const ACTIVE = new Set(["active", "overload"]);

/**
 * The fit with its running prop modules (afterburners, microwarpdrives) put
 * back to online, or null when none is running. Align is timed off this: a
 * fleet warping around aligns with its prop mods off, and an MWD's mass makes
 * the engine's own align — taken with the fit as EVE loads it, prop on — read
 * several seconds slow. A prop module is the one item with thrust
 * (speedBoostFactor); a web's negative speed factor has none.
 */
export function propOffFit(fit, calc) {
  let changed = false;
  const items = (fit?.items ?? []).map((item, i) => {
    if (ACTIVE.has(calc?.items?.[i]?.state) && num(attr(calc.items[i], A.speedBoostFactor)) > 0) {
      changed = true;
      return { ...item, state: "online" };
    }
    return item;
  });
  return changed ? { ...fit, items } : null;
}

const MODULE_SLOTS = new Set(["high", "medium", "low"]);
const isRepItem = (item) =>
  num(attr(item, A.armorRepAmount)) > 0 || num(attr(item, A.shieldRepAmount)) > 0 || num(attr(item, A.hullRepAmount)) > 0;

/**
 * For logi, the fit with its own local repairers and boosters put back to
 * online, or null — the cap pass. A logi pilot keeps the local rep off while
 * repping others, and timing cap with it running made logi fits look like
 * they ran dry when they don't. Logi means the fit projects remote reps (a
 * repairer that appears in `calc.outgoing`); a ship with no remote rep keeps
 * its local rep on, since a brawler's is the point of it. Null too when a
 * logi fit has no local rep running, so the caller skips the second pass.
 */
export function localRepsOffFit(fit, calc) {
  const outgoing = new Set((calc?.outgoing?.effects ?? []).map((e) => Number(e.type_id)));
  const items = fit?.items ?? [];
  const running = (i) => MODULE_SLOTS.has(items[i]?.slot?.type) && ACTIVE.has(calc?.items?.[i]?.state);
  const remote = (i) => outgoing.has(Number(items[i]?.type_id));
  const logi = items.some((_, i) => running(i) && remote(i) && isRepItem(calc.items[i]));
  if (!logi) return null;
  let changed = false;
  const next = items.map((item, i) => {
    if (running(i) && !remote(i) && isRepItem(calc.items[i])) {
      changed = true;
      return { ...item, state: "online" };
    }
    return item;
  });
  return changed ? { ...fit, items: next } : null;
}

/**
 * How many capacitor boosters a fit has fitted with no charge loaded, from
 * its EFT text. An empty booster puts nothing back, so the engine is right to
 * ignore it — but the pilot almost certainly flies it loaded, so the cap line
 * says the figure leaves it out rather than quietly reading low.
 */
export function unloadedCapBoosters(eft) {
  let n = 0;
  for (const raw of String(eft ?? "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("[") || /\sx\d+$/i.test(line) || /\/offline\s*$/i.test(line)) continue;
    const [module, charge] = line.split(",");
    if (/\bCapacitor Booster\b/i.test(module) && !String(charge ?? "").trim()) n++;
  }
  return n;
}

/**
 * The command bursts (links) a fit carries, read from its EFT text: every
 * fitted "… Command Burst" / "… Foreman Burst" module, by kind. Cargo lines
 * ("… x2") and offline modules don't count — a burst in the hold boosts
 * nobody. `{ count, kinds: [{ kind, count }] }`, kinds in the order they
 * first appear.
 */
export function commandBursts(eft) {
  const kinds = new Map();
  let count = 0;
  for (const raw of String(eft ?? "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("[") || /\sx\d+$/i.test(line) || /\/offline\s*$/i.test(line)) continue;
    const module = line.split(",")[0].trim();
    const m = module.match(/^(.*?)\s*\b(?:Command|Foreman)\s+Burst\b/i);
    if (!m) continue;
    const words = m[1].trim().split(/\s+/).filter(Boolean);
    const kind = words.length ? words[words.length - 1] : "Other";
    const label = kind[0].toUpperCase() + kind.slice(1).toLowerCase();
    kinds.set(label, (kinds.get(label) ?? 0) + 1);
    count++;
  }
  return { count, kinds: [...kinds].map(([kind, n]) => ({ kind, count: n })) };
}

/** "2 · Armor, Skirmish" / "2 · 2× Shield" — the links a ship runs, in words. */
export function burstsText(bursts) {
  if (!bursts) return null;
  if (!bursts.count) return "none";
  return bursts.kinds.map((k) => (k.count > 1 ? `${k.count}× ${k.kind}` : k.kind)).join(", ");
}

/**
 * One fit's numbers, from one engine calculation and the fit it calculated.
 * `calc.items` is index-parallel to `fit.items`. `propOff` is the same fit
 * calculated with its prop modules off (propOffFit) — when given, `align` is
 * read from it and `alignProp` keeps the prop-on figure; speed stays prop on.
 * `capPass` is the fit calculated with a logi's local reps off
 * (localRepsOffFit) — when given, the cap figures are read from it and
 * `capLocalRepsOff` says so.
 *
 * Remote reps are the modules whose type appears in `calc.outgoing` — what the
 * fit projects onto others — and that carry a rep amount; a local repairer has
 * the same amount attribute and projects nothing, so it can't be miscounted.
 */
export function summarizeCalculation(calc, fit, { propOff = null, capPass = null } = {}) {
  const ship = calc?.ship;
  const outgoing = new Set((calc?.outgoing?.effects ?? []).map((e) => Number(e.type_id)));
  let remoteArmor = 0;
  let remoteShield = 0;
  const damage = { em: 0, thermal: 0, kinetic: 0, explosive: 0 };

  (calc?.items ?? []).forEach((item, i) => {
    const typeId = Number(fit?.items?.[i]?.type_id);
    const active = ACTIVE.has(item?.state);

    if (active && outgoing.has(typeId)) {
      const secs = num(attr(item, A.duration)) / 1000;
      if (secs > 0) {
        remoteArmor += num(attr(item, A.armorRepAmount)) / secs;
        remoteShield += num(attr(item, A.shieldRepAmount)) / secs;
      }
    }

    // Damage type split: the loaded charge's damage when it has any (guns,
    // launchers), else the item's own (drones). Weighted by that item's DPS.
    const dps = num(attr(item, A.dps));
    if (dps > 0) {
      const fromCharge = DAMAGE_TYPES.map((d) => num(attr(item.charge, d.attr)));
      const fromSelf = DAMAGE_TYPES.map((d) => num(attr(item, d.attr)));
      const parts = fromCharge.some((x) => x > 0) ? fromCharge : fromSelf;
      const sum = parts.reduce((a, b) => a + b, 0);
      if (sum > 0) DAMAGE_TYPES.forEach((d, k) => { damage[d.key] += (dps * parts[k]) / sum; });
    }
  });

  const capShip = capPass?.ship ?? ship;
  const depletes = attr(capShip, A.capDepletesIn);
  return {
    dps: num(attr(ship, A.dps)),
    droneDps: num(attr(ship, A.droneDps)),
    alpha: num(attr(ship, A.alpha)),
    ehp: num(attr(ship, A.ehp)),
    layers: {
      shield: num(attr(ship, A.shieldEhp)),
      armor: num(attr(ship, A.armorEhp)),
      hull: num(attr(ship, A.hullEhp)),
    },
    resonance: {
      shield: orNull(attr(ship, A.shieldRes)),
      armor: orNull(attr(ship, A.armorRes)),
      hull: orNull(attr(ship, A.hullRes)),
    },
    // What the ship's own repairers and boosters put back. Passive shield
    // regen is deliberately not counted anywhere: every shield ship has some,
    // and folding it in made a fleet with no local reps look like it had them.
    selfRep: num(attr(ship, A.armorRep)) + num(attr(ship, A.shieldRep)) + num(attr(ship, A.hullRep)),
    remoteArmor,
    remoteShield,
    damage,
    velocity: orNull(attr(ship, A.velocity)),
    // Align with prop mods off, the way a fleet warps around; prop on only
    // when there was no prop module to switch off (the two are then equal).
    align: orNull(attr(propOff?.ship ?? ship, A.align)),
    alignProp: orNull(attr(ship, A.align)),
    sig: orNull(attr(ship, A.sig)),
    // -1 means stable; anything else is seconds until empty.
    capStable: depletes === -1 || (!Number.isFinite(depletes) && num(attr(capShip, A.capStablePct)) > 0),
    capDepletesIn: Number.isFinite(depletes) && depletes >= 0 ? depletes : null,
    capLocalRepsOff: Boolean(capPass),
  };
}

const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// A theory row whose hull didn't resolve keeps what was typed ("Thorx", "Warp
// Scrambler II"); that is not a hull anyone flies.
const NOT_A_HULL = new Set(["not_ship", "unknown"]);
const hullOf = (slot) => (NOT_A_HULL.has(slot?.shipCheck) ? "" : String(slot?.shipName ?? "").trim());

/**
 * The speed the fleet's main body moves at: the hull flown by the most ships,
 * at that hull's median calculated speed (two Moas with different prop mods
 * are still the Moa line).
 *
 * "Most flown" is counted over EVERY pilot (or theory ship) — `pilots` is the
 * whole sheet, fit or not, since pasting a fit is optional and ten Moas with
 * no fit are still the main body. The speed comes only from the ships that
 * were calculated. So:
 *  - `basis: "hull"` — the most-flown hull and its speed; `calculated` says how
 *    many of its `count` the speed is read from. A tie goes to the hull with a
 *    known speed, then the slower one — the fleet waits for its main body. A
 *    lone ship is its own main body.
 *  - `basis: "unread"` — the most-flown hull has no fit to read: `velocity` is
 *    null, never another hull's speed passed off as the main body's.
 *  - `basis: "median"` — no hull is flown twice, so there is no main body to
 *    name; the median calculated ship.
 * Null when there is nothing to say (no named hull and no calculated speed).
 */
export function mainBodySpeed(pilots) {
  const list = pilots ?? [];
  const speedOf = (p) => (Number.isFinite(p.stats?.velocity) && p.stats.velocity > 0 ? p.stats.velocity : null);
  const withSpeed = list.filter((p) => speedOf(p) != null);
  const byHull = new Map();
  for (const p of list) {
    const name = hullOf(p.slot);
    if (!name) continue;
    const key = name.toLowerCase();
    const g = byHull.get(key) ?? { hull: name, count: 0, speeds: [] };
    g.count++;
    if (speedOf(p) != null) g.speeds.push(speedOf(p));
    byHull.set(key, g);
  }
  const groups = [...byHull.values()]
    .map((g) => ({ hull: g.hull, count: g.count, calculated: g.speeds.length, velocity: median(g.speeds) }))
    .sort((a, b) => b.count - a.count
      || (a.velocity == null) - (b.velocity == null)
      || (a.velocity ?? 0) - (b.velocity ?? 0)
      || a.hull.localeCompare(b.hull));
  const top = groups[0];
  if (top && (top.count >= 2 || list.length === 1)) {
    return top.velocity == null ? { basis: "unread", ...top } : { basis: "hull", ...top };
  }
  if (!withSpeed.length) return null;
  const speeds = withSpeed.map(speedOf);
  return { basis: "median", hull: null, count: speeds.length, calculated: speeds.length, velocity: median(speeds) };
}

/**
 * The Fleet speed tile's first line: which hull the number is, and how much of
 * it was read — a main body of ten Moas timed off two fits says so, and one
 * with no Moa fit at all gets no number rather than another hull's.
 */
export function speedBasisLine(speed) {
  if (!speed) return null;
  if (speed.basis === "median") return "median ship — no hull flown twice";
  const head = `most flown: ${speed.count}× ${speed.hull}`;
  if (speed.basis === "unread") return `${head} — no ${speed.hull} fit to time`;
  return speed.calculated < speed.count
    ? `${head} · speed from ${speed.calculated} fit${speed.calculated === 1 ? "" : "s"}`
    : head;
}

/**
 * The fleet's numbers. `pilots` is [{ slot, stats }], where stats is a
 * summarizeCalculation result, `{ error }` for a fit the engine couldn't read,
 * or null for a pilot who pasted none. Only calculated pilots are summed, and
 * the result says how many that was — a fleet total silently missing half the
 * fleet would be the worst kind of wrong.
 */
export function fleetFitStats(pilots, fleet) {
  const rows = (pilots ?? []).filter((p) => p.stats && !p.stats.error);
  // One entry per distinct failure: a theory comp's twelve copies of one
  // unreadable fit are one problem, not twelve.
  const failedSeen = new Set();
  const failedPilots = (pilots ?? []).filter((p) => p.stats?.error);
  const failed = failedPilots
    .map((p) => ({ name: p.slot.characterName, error: p.stats.error }))
    .filter((f) => {
      const k = `${f.name}\n${f.error}`;
      if (failedSeen.has(k)) return false;
      failedSeen.add(k);
      return true;
    });
  const sum = (f) => rows.reduce((n, p) => n + num(f(p.stats)), 0);
  const tank = fleet?.tank === "shield" ? "shield" : "armor";

  const remoteArmor = sum((s) => s.remoteArmor);
  const remoteShield = sum((s) => s.remoteShield);
  const onTank = tank === "armor" ? remoteArmor : remoteShield;
  const offTank = tank === "armor" ? remoteShield : remoteArmor;

  // What the logi wing could hold on ONE target, in raw incoming DPS: on-tank
  // reps divided by the fleet's mean resonance on that layer (a 75%-resist
  // layer turns 300 HP/s of reps into 1,200 DPS held). An estimate by
  // construction — an average ship, every logi on it, nothing else shooting.
  const res = rows.map((p) => p.stats.resonance?.[tank]).filter((r) => Number.isFinite(r) && r > 0);
  const meanRes = res.length ? res.reduce((a, b) => a + b, 0) / res.length : null;
  const logiHolds = onTank > 0 && meanRes ? onTank / meanRes : null;

  const damage = { em: 0, thermal: 0, kinetic: 0, explosive: 0 };
  for (const p of rows) for (const d of DAMAGE_TYPES) damage[d.key] += num(p.stats.damage?.[d.key]);
  const damageTotal = DAMAGE_TYPES.reduce((n, d) => n + damage[d.key], 0);

  const byEhp = [...rows].sort((a, b) => a.stats.ehp - b.stats.ehp);
  const withSpeed = rows.filter((p) => Number.isFinite(p.stats.velocity) && p.stats.velocity > 0);
  const slowest = withSpeed.reduce((m, p) => (!m || p.stats.velocity < m.stats.velocity ? p : m), null);
  const withAlign = rows.filter((p) => Number.isFinite(p.stats.align));
  const slowestAlign = withAlign.reduce((m, p) => (!m || p.stats.align > m.stats.align ? p : m), null);
  const shipsWithBursts = rows.filter((p) => num(p.stats.bursts?.count) > 0);
  const unstable = rows.filter((p) => !p.stats.capStable);
  const firstDry = unstable
    .filter((p) => Number.isFinite(p.stats.capDepletesIn))
    .reduce((m, p) => (!m || p.stats.capDepletesIn < m.stats.capDepletesIn ? p : m), null);

  return {
    pilots: (pilots ?? []).length,
    calculated: rows.length,
    failed,
    // Ships (or pilots) whose fit couldn't be read — `failed` is deduped for
    // the sentence that names them, so it can't be the count.
    failedShips: failedPilots.length,
    dps: sum((s) => s.dps),
    droneDps: sum((s) => s.droneDps),
    alpha: sum((s) => s.alpha),
    ehp: sum((s) => s.ehp),
    avgEhp: rows.length ? sum((s) => s.ehp) / rows.length : null,
    weakest: byEhp[0] ? { name: byEhp[0].slot.characterName, ehp: byEhp[0].stats.ehp } : null,
    layers: { shield: sum((s) => s.layers.shield), armor: sum((s) => s.layers.armor), hull: sum((s) => s.layers.hull) },
    selfRep: sum((s) => s.selfRep),
    // How many ships that comes from — only those with a repairer of their own.
    selfRepShips: rows.filter((p) => num(p.stats.selfRep) > 0).length,
    tank,
    remoteArmor,
    remoteShield,
    onTankReps: onTank,
    offTankReps: offTank,
    logiHolds,
    damage,
    damageShare: Object.fromEntries(DAMAGE_TYPES.map((d) => [d.key, damageTotal ? damage[d.key] / damageTotal : 0])),
    slowest: slowest ? { name: slowest.slot.characterName, velocity: slowest.stats.velocity } : null,
    // Every pilot, not just the calculated ones: who flies what is known for
    // the whole sheet, the speed only for the fits that were read.
    speed: mainBodySpeed(pilots),
    // Prop mods off (see summarizeCalculation): the fleet is aligned when its
    // slowest ship is, so that is the headline; the median says whether it is
    // one barge or the whole fleet.
    slowestAlign: slowestAlign
      ? { name: slowestAlign.slot.characterName, ship: hullOf(slowestAlign.slot) || null, align: slowestAlign.stats.align }
      : null,
    medianAlign: median(withAlign.map((p) => p.stats.align)),
    alignShips: withAlign.length,
    // Links over the calculated fits only — a pilot with no fit is not "no links".
    bursts: shipsWithBursts.reduce((n, p) => n + p.stats.bursts.count, 0),
    burstShips: shipsWithBursts.length,
    capStable: rows.length - unstable.length,
    firstDry: firstDry ? { name: firstDry.slot.characterName, seconds: firstDry.stats.capDepletesIn } : null,
  };
}

/**
 * Rows for the per-pilot chart: calculated pilots in board order (role, then
 * DPS high to low), with each bar's width against its own column's maximum —
 * DPS and EHP are different units and never share a scale.
 */
export function pilotBars(pilots, roleOrder) {
  const rows = (pilots ?? []).filter((p) => p.stats && !p.stats.error);
  const maxDps = Math.max(0, ...rows.map((p) => p.stats.dps));
  const maxEhp = Math.max(0, ...rows.map((p) => p.stats.ehp));
  return rows
    .map((p) => ({
      characterId: p.slot.characterId,
      name: p.slot.characterName,
      role: p.slot.role,
      ship: p.slot.shipName,
      stats: p.stats,
      dpsPct: maxDps ? (p.stats.dps / maxDps) * 100 : 0,
      ehpPct: maxEhp ? (p.stats.ehp / maxEhp) * 100 : 0,
    }))
    .sort((a, b) => roleOrder.indexOf(a.role) - roleOrder.indexOf(b.role) || b.stats.dps - a.stats.dps);
}

/**
 * The hover card's cap line, saying what it was timed with: a logi's local
 * rep off (it isn't run while repping), and any cap booster pasted with no
 * charges, which the engine can't count. Drugs and implants count only when
 * the pasted fit lists them — the panel note says so.
 */
export function capLine(s) {
  const head = s.capStable ? "Cap stable" : s.capDepletesIn != null ? `Cap empty in ${fmtSeconds(s.capDepletesIn)}` : "Cap —";
  const notes = [];
  if (s.capLocalRepsOff) notes.push("local rep off, as logi flies");
  if (s.unloadedCapBoosters > 0) {
    notes.push(`${s.unloadedCapBoosters === 1 ? "a cap booster" : `${s.unloadedCapBoosters} cap boosters`} with no charges loaded — not counted`);
  }
  return notes.length ? `${head} (${notes.join("; ")})` : head;
}

/** "312", "1.4k", "24.1k", "1.2M" — compact, for tiles and bar labels. */
export function fmtStat(n, { digits = 1 } = {}) {
  if (!Number.isFinite(n)) return "—";
  const a = Math.abs(n);
  if (a >= 1e6) return `${(n / 1e6).toFixed(digits)}M`;
  if (a >= 1e3) return `${(n / 1e3).toFixed(digits)}k`;
  return String(Math.round(n));
}

/** "2m 15s" / "48s" — cap time-to-empty. */
export function fmtSeconds(s) {
  if (!Number.isFinite(s)) return "—";
  const t = Math.round(s);
  if (t < 60) return `${t}s`;
  const m = Math.floor(t / 60);
  const r = t % 60;
  return r ? `${m}m ${r}s` : `${m}m`;
}

// ── Ammo & engagement range ─────────────────────────────────────────────────
//
// A fit's damage, regrouped by weapon so an FC can swap the charge each weapon
// fires for one in its cargo hold, and read the damage at a chosen range. The
// engine does the hard half (fitCalculator.js's ammoModel: one calculation per
// cargo charge a weapon accepts, which also says how far each one reaches);
// this half only chooses and adds up, so it is tested on plain objects.
//
// What range means here, said wherever it is shown: a target you can track.
// Turrets lose damage past optimal by EVE's falloff curve; missiles, smartbombs
// and drones hit fully inside their reach and not at all past it. Tracking,
// explosion radius, target signature and speed are not modelled.

export const RANGE_ATTR = {
  optimal: 54,          // maxRange — a turret's optimal (and an EMP field's)
  falloff: 158,
  empField: 99,         // empFieldRange — a smartbomb's radius
  missileVelocity: 37,  // on the charge
  flightTime: 281,      // explosionDelay, ms, on the charge
  droneControl: 458,    // droneControlDistance, on the character
  chargeGroup: 604,     // chargeGroup1 — set on anything that takes a charge
};

/**
 * How far one weapon reaches, from its calculated item (the charge it fires
 * already applied): `{ kind: "turret", optimal, falloff }`, `{ kind:
 * "missile", range }`, `{ kind: "smartbomb", range }`, or `{ kind: "unknown" }`
 * — metres throughout. A missile is a charge with a flight time; a turret is
 * anything with an optimal.
 */
export function rangeProfile(item) {
  const v = attr(item?.charge, RANGE_ATTR.missileVelocity);
  const t = attr(item?.charge, RANGE_ATTR.flightTime);
  if (v > 0 && t > 0) return { kind: "missile", range: (v * t) / 1000 };
  const opt = attr(item, RANGE_ATTR.optimal);
  if (opt > 0) return { kind: "turret", optimal: opt, falloff: num(attr(item, RANGE_ATTR.falloff)) };
  const emp = attr(item, RANGE_ATTR.empField);
  if (emp > 0) return { kind: "smartbomb", range: emp };
  return { kind: "unknown" };
}

/**
 * EVE's expected turret damage at a chance to hit (wrecking hits included —
 * the curve Pyfa graphs), as a share of the damage at a sure hit.
 */
export function turretDamageShare(chance) {
  const mult = (c) => {
    const wreck = Math.min(c, 0.01);
    const normal = c - wreck;
    return wreck * 3 + (normal > 0 ? normal * ((0.01 + c) / 2 + 0.49) : 0);
  };
  const c = Math.min(1, Math.max(0, chance));
  return mult(c) / mult(1);
}

/** The share of a weapon's damage that lands at `meters`. Unknown reach counts in full. */
export function rangeFactor(profile, meters) {
  const d = Math.max(0, num(meters));
  if (!profile || profile.kind === "unknown") return 1;
  if (profile.kind === "turret") {
    if (d <= profile.optimal) return 1;
    if (!(profile.falloff > 0)) return 0;
    const chance = 0.5 ** (((d - profile.optimal) / profile.falloff) ** 2);
    return chance < 1e-4 ? 0 : turretDamageShare(chance);
  }
  return d <= num(profile.range) ? 1 : 0;
}

/** How far a weapon's damage reaches at all — for the range axis. */
export function profileReach(profile) {
  if (!profile) return 0;
  if (profile.kind === "turret") return profile.optimal + 2 * num(profile.falloff);
  return num(profile.range);
}

/** "15.2 km" / "2.5 + 5 km" — a weapon's reach in words. */
export function fmtReach(profile) {
  if (!profile || profile.kind === "unknown") return "range unknown";
  const km = (m) => {
    const k = m / 1000;
    return k >= 100 ? String(Math.round(k)) : k.toFixed(1).replace(/\.0$/, "");
  };
  if (profile.kind === "turret") {
    return profile.falloff >= 100 ? `${km(profile.optimal)} + ${km(profile.falloff)} km` : `${km(profile.optimal)} km`;
  }
  return `${km(profile.range)} km`;
}

export const AMMO_MODES = ["loaded", "best"];

/** Under this share of its damage landing, a weapon reads "out of reach": a trace past three falloffs isn't a hit. */
export const IN_REACH_SHARE = 0.05;

/** The option a group fires: the loaded charge, or the best in the hold at `meters`. */
export function chooseOption(group, { mode = "loaded", meters = 0 } = {}) {
  const opts = group?.options ?? [];
  if (!opts.length) return null;
  const loaded = opts.find((o) => o.loaded) ?? opts[0];
  if (mode !== "best") return loaded;
  // Best at this range; the loaded charge wins a tie, so "best" never swaps
  // ammo for nothing.
  let best = loaded;
  let bestDps = loaded.dps * rangeFactor(loaded.profile, meters);
  for (const o of opts) {
    const d = o.dps * rangeFactor(o.profile, meters);
    if (d > bestDps + 1e-6) { best = o; bestDps = d; }
  }
  return best;
}

/** Does any calculated fit carry a weapon whose ammo can be changed? */
export function hasAmmoChoice(stats) {
  return Boolean(stats?.ammo?.groups?.some((g) => g.options.length > 1));
}

/** Does a fit deal damage whose reach we know — i.e. does a range change it? */
export function hasRangedDamage(stats) {
  return Boolean(stats?.ammo?.groups?.some((g) => g.options.some((o) => profileReach(o.profile) > 0)));
}

/**
 * One fit's numbers at a range, firing what it has loaded (`mode: "loaded"`)
 * or the best charge in its hold for that range (`"best"`): DPS, volley and
 * the damage split re-added from its weapon groups, drones in or out of
 * control range. The same object comes back for as loaded at point blank, or
 * for a fit with no ammo model, so the default view costs nothing and reads
 * exactly as it did. `ammoView` on the result says what was fired.
 */
export function applyAmmo(stats, view = {}) {
  if (!stats || stats.error || !stats.ammo) return stats;
  const meters = Math.max(0, num(view.meters));
  const mode = view.mode === "best" ? "best" : "loaded";
  if (meters === 0 && mode === "loaded") return stats;

  const damage = { em: 0, thermal: 0, kinetic: 0, explosive: 0 };
  let dps = 0;
  let alphaDelta = 0;
  let droneDps = 0;
  const chosen = [];
  for (const g of stats.ammo.groups) {
    const o = chooseOption(g, { mode, meters });
    if (!o) continue;
    const f = rangeFactor(o.profile, meters);
    dps += o.dps * f;
    if (g.kind === "drone") droneDps += o.dps * f;
    alphaDelta += num(o.alphaDelta);
    for (const d of DAMAGE_TYPES) damage[d.key] += num(o.damage?.[d.key]) * f;
    if (g.kind === "weapon") {
      chosen.push({ typeId: g.typeId, weapon: g.name, chargeId: o.chargeId, name: o.name, loaded: Boolean(o.loaded), profile: o.profile, inReach: f >= IN_REACH_SHARE });
    }
  }
  // Whatever DPS the groups don't account for is kept, in full: the engine's
  // model always balances (its "other" group), and a model that doesn't must
  // not quietly lose damage the ship does.
  const counted = stats.ammo.groups.reduce((n, g) => n + num((g.options.find((o) => o.loaded) ?? g.options[0])?.dps), 0);
  const rest = num(stats.dps) - counted;
  if (rest > 0.5) dps += rest;
  return {
    ...stats,
    dps,
    droneDps,
    alpha: Math.max(0, num(stats.alpha) + alphaDelta),
    damage,
    ammoView: { meters, mode, chosen },
  };
}

/** The furthest any fit's weapons reach, in metres — where the range axis ends. */
export function fleetReach(statsList) {
  let reach = 0;
  for (const s of statsList ?? []) {
    for (const g of s?.ammo?.groups ?? []) for (const o of g.options) reach = Math.max(reach, profileReach(o.profile));
  }
  return reach;
}

/**
 * The view the page opens on: the fits as pasted, point blank. `ranges` holds
 * a range per ship (by the key the calculation map uses — a pilot's character
 * id, a theory row's id); a ship with its own range always fires the best
 * charge in its hold for it. `modeSet` remembers that someone chose the ammo
 * switch, so picking a range stops flipping it to "best".
 */
export const DEFAULT_AMMO_VIEW = { meters: 0, mode: "loaded", ranges: {}, modeSet: false };

/** What one ship is calculated at: its own range (best ammo for it), else the fleet's. */
export function shipView(view, key) {
  const own = view?.ranges?.[key];
  if (own != null) return { meters: Math.max(0, num(own)), mode: "best" };
  return { meters: Math.max(0, num(view?.meters)), mode: view?.mode === "best" ? "best" : "loaded" };
}

/** True when the view changes nothing — every number reads as pasted. */
export function isDefaultAmmoView(view) {
  if (!view) return true;
  if (num(view.meters) > 0 || view.mode === "best") return false;
  return !Object.keys(view.ranges ?? {}).length;
}

/**
 * Every fit in a sheet under the view. The same Map comes back for the
 * default view, so nothing downstream re-renders for a view nobody set.
 */
export function applyAmmoToMap(byKey, view) {
  if (!byKey || isDefaultAmmoView(view)) return byKey;
  const out = new Map();
  for (const [k, s] of byKey) out.set(k, applyAmmo(s, shipView(view, k)));
  return out;
}

/** The view with one ship's own range set (null puts it back on the fleet's). */
export function withRange(view, key, meters) {
  const ranges = { ...(view.ranges ?? {}) };
  if (meters == null) delete ranges[key];
  else ranges[key] = Math.max(0, num(meters));
  return { ...view, ranges };
}

/** The view with the fleet's range set. A range picked before anyone chose the ammo switch turns on "best". */
export function withFleetRange(view, meters) {
  const m = Math.max(0, num(meters));
  return { ...view, meters: m, mode: view.modeSet ? view.mode : m > 0 ? "best" : "loaded" };
}

/** How many ships have a range of their own. */
export function rangedCount(view) {
  return Object.keys(view?.ranges ?? {}).length;
}

/**
 * The fleet's DPS against the fleet range for the range chart: `points`
 * samples from 0 to `maxMeters`. Ships on the fleet range move with it (in
 * "best" mode each re-picks per range, so the line is the envelope); a ship
 * with its own range stays at it. `entries` is [{ stats, key }], one per ship.
 */
export function dpsByRange(entries, view, maxMeters, points = 41) {
  const out = [];
  const max = Math.max(1000, num(maxMeters));
  for (let i = 0; i < points; i++) {
    const meters = (max * i) / (points - 1);
    const at = { ...view, meters };
    let total = 0;
    for (const { stats, key } of entries ?? []) {
      if (!stats || stats.error) continue;
      total += num(applyAmmo(stats, shipView(at, key)).dps);
    }
    out.push({ meters, dps: total });
  }
  return out;
}

/** The ranges the dropdowns offer, in km — trimmed to what the fleet can reach. */
export const RANGE_PRESETS_KM = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 90, 100, 120, 150, 200, 250];

/** The dropdown's ranges in metres: every preset up to `axisMax`, plus `keep` if it isn't one. */
export function rangeOptions(axisMax, keep = null) {
  const list = RANGE_PRESETS_KM.map((k) => k * 1000).filter((m) => m <= num(axisMax));
  if (keep != null && !list.includes(keep)) list.push(keep);
  return list.sort((a, b) => a - b);
}

/** The preset nearest a range — where a click on the chart lands. */
export function nearestPreset(meters, axisMax) {
  const list = rangeOptions(axisMax);
  return list.reduce((b, m) => (Math.abs(m - meters) < Math.abs(b - meters) ? m : b), list[0] ?? 0);
}

/** "0 km" / "12.5 km" — a range in metres, for the slider. */
export function fmtKm(meters) {
  const k = num(meters) / 1000;
  return `${Number.isInteger(k) ? k : k.toFixed(1)} km`;
}

/** A tidy end for the range axis: the reach rounded up, between 10 and 300 km. */
export function rangeAxisMax(reach) {
  const km = Math.max(10, Math.min(300, num(reach) / 1000));
  const step = km <= 30 ? 5 : km <= 100 ? 10 : 25;
  return Math.ceil(km / step) * step * 1000;
}

/**
 * The range chart's DPS axis: a round top at or above `max` and evenly
 * spaced ticks from 0 to it, three to six of them — 1, 2, 2.5 or 5 times a power of ten — so the
 * gridlines read as numbers someone would say ("1.5k", "3k").
 */
export function dpsTicks(max, count = 4) {
  const m = Math.max(1, num(max));
  const pow = 10 ** Math.floor(Math.log10(m / count));
  // The round step whose top sits closest above the data, with three to six
  // gridlines — so the curve fills the chart rather than its lower half.
  let step = pow;
  let top = Infinity;
  for (const k of [1, 2, 2.5, 5, 10, 20]) {
    const s = k * pow;
    const t = Math.ceil(m / s) * s;
    const n = t / s;
    if (n >= 3 && n <= 6 && t < top) { top = t; step = s; }
  }
  if (!Number.isFinite(top)) top = Math.ceil(m / step) * step;
  const ticks = [];
  for (let i = 0; i * step <= top + step / 2; i++) ticks.push(Number((i * step).toPrecision(12)));
  return { top, ticks };
}

/** Fleet DPS at any range, read off the chart's series (straight lines between samples). */
export function dpsAt(series, meters) {
  if (!series?.length) return null;
  const d = Math.max(0, num(meters));
  if (d <= series[0].meters) return series[0].dps;
  for (let i = 1; i < series.length; i++) {
    const a = series[i - 1];
    const b = series[i];
    if (d <= b.meters) return a.dps + ((b.dps - a.dps) * (d - a.meters)) / (b.meters - a.meters || 1);
  }
  return series[series.length - 1].dps;
}

/**
 * The falloff in three numbers: DPS at point blank, the range where it has
 * dropped to half, and the range past which almost none lands (under 5% of
 * point blank). `halfAt` / `goneAt` are null when it never gets there inside
 * the chart — say a ship held at its own range keeps firing — never a guess.
 */
export function falloffMarks(series) {
  const pb = series?.[0]?.dps ?? 0;
  if (!(pb > 0)) return { pointBlank: 0, halfAt: null, goneAt: null };
  const cross = (level) => {
    for (let i = 1; i < series.length; i++) {
      const a = series[i - 1];
      const b = series[i];
      if (a.dps > level && b.dps <= level) {
        return a.meters + ((b.meters - a.meters) * (a.dps - level)) / (a.dps - b.dps || 1);
      }
    }
    return null;
  };
  return { pointBlank: pb, halfAt: cross(pb / 2), goneAt: cross(pb * 0.05) };
}
