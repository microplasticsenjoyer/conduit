// Fleet Comp (Fleet → Fleet Comp) — the React-free half of FleetComp.jsx,
// so it can be unit-tested in Node (the doctrineLogic.js / srpLosses.js split).
//
// The vocabularies are a MIRROR of functions/api/fleetcomp/_fleet.js's TANKS /
// SIZES / STYLES / ROLES — fleetCompLogic.test.js fails the build if they
// drift, since a key only the client knows is a button the server will 400.

import { DOZE_MS, DOZE_AFTER_MS, DORMANT_AFTER_MS, MAX_BACKOFF_MS } from "../lib/pollPacing.js";

// Display order matters: it is the order the pickers and the board use.
export const TANK_META = {
  armor: { label: "Armor", glyph: "⬢" },
  shield: { label: "Shield", glyph: "◈" },
};

export const SIZE_META = {
  frigate: { label: "Frigate", short: "Frig" },
  destroyer: { label: "Destroyer", short: "Dessie" },
  cruiser: { label: "Cruiser", short: "Cruiser" },
  battlecruiser: { label: "Battlecruiser", short: "BC" },
  battleship: { label: "Battleship", short: "BS" },
};

export const STYLE_META = {
  brawl: { label: "Brawl", glyph: "◉", hint: "Get in close — scram, web, slug it out" },
  nano: { label: "Nano", glyph: "»", hint: "Fast — pick fights, disengage at will" },
  kite: { label: "Kite", glyph: "⇠", hint: "Hold range — apply at distance, never let them land" },
};

// `︎` forces the text presentation of ⛓ so it renders as a glyph, not an
// emoji, matching the other three.
export const ROLE_META = {
  dps: { label: "DPS", glyph: "⌖", hint: "Bring the damage" },
  tackle: { label: "Tackle", glyph: "⛓︎", hint: "Point, web, hold them down" },
  ewar: { label: "EWAR", glyph: "ϟ", hint: "Damps, jams, painters, neuts" },
  logi: { label: "Logi", glyph: "✚", hint: "Keep the fleet alive" },
};

export const TANKS = Object.keys(TANK_META);
export const SIZES = Object.keys(SIZE_META);
export const STYLES = Object.keys(STYLE_META);
export const ROLES = Object.keys(ROLE_META);

// How often an open sheet is re-read while someone is using it. The unchanged
// answer is one tiny read server-side, so this can be brisk — but every poll is
// still a Worker request against the free plan's 100k a day, so the pace drops
// with attention (see pollDelay) and hidden tabs don't poll at all.
export const POLL_MS = 10_000;

// A fleet without a form-up time, or one that formed up longer ago than this,
// stops being "live" and moves to Past. Long enough for a roam; short enough
// that last night's sheet isn't sitting at the top of the list the next day.
export const LIVE_WINDOW_MS = 12 * 60 * 60 * 1000;

// ── Time ─────────────────────────────────────────────────────────────────────

const ms = (iso) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : null;
};

/**
 * 'upcoming' | 'live' | 'past' | 'closed'. Upcoming has a form-up in the
 * future; live formed up (or was posted, with no form-up) within the last
 * LIVE_WINDOW_MS; past is everything older that nobody closed.
 */
export function fleetPhase(fleet, now = Date.now()) {
  if (!fleet) return "past";
  if (fleet.status === "closed") return "closed";
  const formUp = ms(fleet.formUpAt);
  if (formUp !== null && formUp > now) return "upcoming";
  const anchor = formUp ?? ms(fleet.createdAt);
  if (anchor === null) return "live";
  return now - anchor > LIVE_WINDOW_MS ? "past" : "live";
}

/**
 * The Past fleets section's order: most recently flown first, i.e. by form-up
 * time, newest first. A fleet posted with no form-up time counts from when it
 * was posted (fleetPhase's own anchor), and one with neither sinks to the end.
 * The server lists by created_at, so a fleet posted early for a later op used
 * to sit among fleets flown well before it. Returns a new array.
 */
export function sortPastFleets(fleets) {
  const flown = (f) => ms(f?.formUpAt) ?? ms(f?.createdAt) ?? -Infinity;
  return [...(fleets ?? [])].sort((x, y) => {
    const a = flown(x);
    const b = flown(y);
    if (a === b) return 0;
    return b > a ? 1 : -1;
  });
}

/**
 * How long until the next poll of an open sheet, in ms — or null to stop until
 * someone comes back (an interaction, or the tab returning to the foreground).
 * The shared pacing (lib/pollPacing.js), applied to a slower sheet:
 *
 *   in use    POLL_MS, while someone has touched the page in the last few
 *             minutes — the pre-op window, when pilots are slotting in.
 *   dozing    DOZE_MS once nobody has: an FC watching the sheet fill on a
 *             second monitor is using it while touching nothing, and a
 *             minute's latency is fine where silence would not be.
 *   dormant   null after DORMANT_AFTER_MS untouched, and at once for a closed
 *             or past fleet, where nothing is going to change.
 *
 * Failures back off exponentially, capped at MAX_BACKOFF_MS, so an outage is
 * not met with a request every few seconds from every open sheet. Without any
 * of this, one sheet left visible was ~13k requests a day.
 */
export function pollDelay({ quietMs = 0, phase = "live", failures = 0 } = {}) {
  if (phase === "closed" || phase === "past") return null;
  if (quietMs >= DORMANT_AFTER_MS) return null;
  const base = quietMs >= DOZE_AFTER_MS ? DOZE_MS : POLL_MS;
  if (failures > 0) return Math.min(MAX_BACKOFF_MS, base * 2 ** failures);
  return base;
}

/** "1h 20m", "45m", "2d 3h" — a duration, no direction. */
export function fmtSpan(deltaMs) {
  const totalMin = Math.max(0, Math.round(Math.abs(deltaMs) / 60_000));
  if (totalMin < 1) return "<1m";
  const d = Math.floor(totalMin / 1440);
  const h = Math.floor((totalMin % 1440) / 60);
  const m = totalMin % 60;
  if (d > 0) return h ? `${d}d ${h}h` : `${d}d`;
  if (h > 0) return m ? `${h}h ${m}m` : `${h}h`;
  return `${m}m`;
}

/** "19:00 EVE · Thu 22 Oct" — EVE time is UTC, so this is the UTC clock. */
export function fmtEveTime(iso) {
  const t = ms(iso);
  if (t === null) return null;
  const d = new Date(t);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  const day = d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  return `${hh}:${mm} EVE · ${day}`;
}

/**
 * The form-up in the VIEWER's own time zone — `{ text, same }`, or null with
 * no time (or a zone the browser can't format). `text` is "21:00 GMT+2 · Thu
 * 22 Oct" in the browser's own locale, so a 12-hour reader gets "9:00 PM EDT".
 * `same` is true when that zone reads the same clock and day as EVE at that
 * moment (UTC, London in winter), where a second line would only repeat the
 * EVE one — callers leave it out then. `timeZone`/`locale` are for tests; the
 * page passes neither and gets the browser's.
 */
export function fmtLocalTime(iso, { timeZone, locale } = {}) {
  const t = ms(iso);
  if (t === null) return null;
  const d = new Date(t);
  try {
    const time = d.toLocaleTimeString(locale, { timeZone, hour: "2-digit", minute: "2-digit", timeZoneName: "short" });
    const day = d.toLocaleDateString(locale, { timeZone, weekday: "short", day: "numeric", month: "short" });
    const clock = { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
    const here = d.toLocaleString("en-GB", { ...clock, timeZone });
    const eve = d.toLocaleString("en-GB", { ...clock, timeZone: "UTC" });
    return { text: `${time} · ${day}`, same: here === eve };
  } catch {
    return null;
  }
}

/**
 * Discord's own timestamp markup for an instant — `<t:UNIX:f>` renders as a
 * date and time in EACH reader's time zone, `<t:UNIX:R>` as a live "in 2
 * hours". Null with no time. This is how a ping says the form-up in everyone's
 * local time: the conversion is Discord's, done per reader, so the paste stays
 * right whoever reads it and whenever.
 */
export function discordTime(iso, style = "f") {
  const t = ms(iso);
  if (t === null) return null;
  return `<t:${Math.floor(t / 1000)}:${style}>`;
}

/** The countdown line a card and the header show. */
export function formUpLabel(fleet, now = Date.now()) {
  const t = ms(fleet?.formUpAt);
  if (t === null) return "No set form-up";
  if (t > now) return `Forms up in ${fmtSpan(t - now)}`;
  return `Formed up ${fmtSpan(now - t)} ago`;
}

// <input type="datetime-local"> has no time zone. The form labels it EVE time,
// so the value is read and written as UTC — the clock every pilot already
// coordinates on, and the one in the header.
export function eveInputToIso(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return null;
  const t = Date.parse(`${value.slice(0, 16)}:00Z`);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

export function isoToEveInput(iso) {
  const t = ms(iso);
  return t === null ? "" : new Date(t).toISOString().slice(0, 16);
}

/** Now + `addMin`, rounded up to the next five minutes, as an EVE-time input value. */
export function quickFormUp(addMin, now = Date.now()) {
  const step = 5 * 60_000;
  const t = Math.ceil((now + addMin * 60_000) / step) * step;
  return new Date(t).toISOString().slice(0, 16);
}

// ── Roles and targets ────────────────────────────────────────────────────────

/** Slots bucketed by role, every role present, in board order. */
export function groupByRole(slots) {
  const out = Object.fromEntries(ROLES.map((r) => [r, []]));
  for (const s of slots ?? []) if (out[s.role]) out[s.role].push(s);
  return out;
}

/**
 * What a role's header says. No target → a bare count and no "need"; a target
 * → "2 / 3" with how many are still wanted. A role over target is fine, not a
 * warning: nobody turns away a sixth logi.
 */
export function roleStatus(count, target) {
  const n = Number(count) || 0;
  const t = Number(target);
  if (!Number.isInteger(t) || t <= 0) return { text: String(n), need: null, met: null };
  return { text: `${n} / ${t}`, need: Math.max(0, t - n), met: n >= t };
}

/**
 * The few things worth saying about a comp at a glance. Facts, not advice:
 * "need 1 more logi" only when the FC asked for logi, and "no logi yet" only
 * once a handful of pilots are in with none — a three-man frigate gang is not
 * missing anything.
 */
export function compHints(counts, targets = {}) {
  const hints = [];
  for (const role of ROLES) {
    const st = roleStatus(counts?.[role], targets?.[role]);
    if (st.need) hints.push({ tone: "warn", text: `Need ${st.need} more ${ROLE_META[role].label}` });
  }
  if (!targets?.logi && (counts?.total ?? 0) >= 5 && !(counts?.logi > 0)) {
    hints.push({ tone: "dim", text: "No logi yet" });
  }
  return hints;
}

// ── Ownership ────────────────────────────────────────────────────────────────

/** True when this caller may take the pilot off the sheet. Mirrors the server. */
export function canRemoveSlot(slot, { meId, myIds = [], fleet, canManage = false }) {
  const me = Number(meId);
  if (canManage) return true;
  if (Number(slot.characterId) === me || Number(slot.addedById) === me) return true;
  if (Number(fleet?.createdById) === me) return true;
  return myIds.map(Number).includes(Number(slot.characterId));
}

/**
 * Whether the viewer gets a "✎ fit" button on someone ELSE's slot (0.125.0):
 * the sheet says they may edit fittings (`canEditFits` — creator, leadership
 * or a Fleet Comp editor) and the slot isn't one of their own characters,
 * whose ship they change from the Your slot panel instead. The server decides;
 * this only decides what to draw.
 */
export function canEditSlotFit(slot, { meId, myIds = [], canEditFits = false }) {
  if (!canEditFits || !slot) return false;
  const mine = new Set([Number(meId), ...myIds.map(Number)]);
  return !mine.has(Number(slot.characterId));
}

// ── Fits ─────────────────────────────────────────────────────────────────────

/**
 * A fit's identity for "is this the doctrine fit": the hull plus the sorted
 * list of fitted modules. Loaded charges ("Module, Charge"), drones and cargo
 * (`Name xN`) are left out — a pilot carrying a different ammo type or a spare
 * paste is still flying the doctrine fit. Null when there's no usable header.
 */
export function fitSignature(text) {
  if (typeof text !== "string") return null;
  const lines = text.replace(/\r\n?/g, "\n").trim().split("\n");
  const head = lines[0]?.trim() ?? "";
  if (!head.startsWith("[") || !head.includes(",")) return null;
  const ship = head.slice(1, head.indexOf(",")).trim().toLowerCase();
  if (!ship) return null;
  const mods = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith("[") || line.startsWith("//") || line.startsWith("#")) continue;
    if (/\sx\d+$/i.test(line)) continue;
    if (/^empty\s+(high|med|mid|low|rig|subsystem)\s+slot$/i.test(line)) continue;
    mods.push(line.split(",")[0].trim().toLowerCase());
  }
  mods.sort();
  return `${ship}\n${mods.join("\n")}`;
}

/**
 * The doctrine entry this fit IS, or null. Exact on hull + modules (see
 * fitSignature) — "close to a doctrine fit" is not a claim this makes.
 */
export function matchDoctrineFit(fit, entries) {
  const sig = fitSignature(fit);
  if (!sig) return null;
  for (const e of entries ?? []) {
    if (e?.fitting && fitSignature(e.fitting) === sig) return e;
  }
  return null;
}

/**
 * Doctrine entries with a fit, for the "From doctrine" picker: the fleet's own
 * doctrine first, then the rest, each group by name.
 */
export function doctrineFitOptions(entries, preferred = null) {
  const withFit = (entries ?? []).filter((e) => e?.fitting && e?.doctrine);
  const groups = new Map();
  for (const e of withFit) {
    if (!groups.has(e.doctrine)) groups.set(e.doctrine, []);
    groups.get(e.doctrine).push(e);
  }
  const tags = [...groups.keys()].sort((a, b) =>
    (b === preferred) - (a === preferred) || a.localeCompare(b));
  return tags.map((tag) => ({
    doctrine: tag,
    entries: groups.get(tag).slice().sort((a, b) => String(a.name ?? "").localeCompare(String(b.name ?? ""))),
  }));
}

/** Distinct doctrine tags in the library, sorted — the create form's picker. */
export function doctrineTags(entries) {
  return [...new Set((entries ?? []).map((e) => e?.doctrine).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

// ── What a fit brings ────────────────────────────────────────────────────────

// Module-name evidence for each capability. Names, not dogma: EVE's module
// names are stable and say what the module does, and the alternative (the SDE's
// dogma attributes) would be a generated table bigger than the rest of the
// feature put together. Charges ("Module, Charge") never vote, and `Name xN`
// lines are drones or cargo, which EFT can't tell apart — so neither counts.
const CAPABILITY_RES = {
  scrams: /\bwarp scrambler\b/i,
  disruptors: /\bwarp disruptor\b/i,
  webs: /\bstasis (webifier|grappler)\b/i,
  bubbles: /\binterdiction sphere launcher\b|\bwarp disruption field generator\b/i,
  damps: /\bsensor dampener\b/i,
  jams: /\becm\b|\bburst jammer\b/i,
  painters: /\btarget painter\b/i,
  weaponDisruptors: /\b(tracking|guidance|weapon) disruptor\b/i,
  neuts: /\benergy (neutralizer|nosferatu)\b/i,
  armorReps: /\bremote armor repairer\b/i,
  shieldReps: /\bremote shield booster\b/i,
  capTransfers: /\bremote capacitor transmitter\b/i,
};
// Turrets by family name, and damage launchers — but not the launchers that
// fire probes or bubbles.
const TURRET_RE = /\b(blaster|railgun|autocannon|artillery|howitzer|pulse laser|beam laser|disintegrator|vorton projector)\b/i;
const LAUNCHER_RE = /\blauncher\b/i;
const NOT_A_WEAPON_RE = /\b(probe|interdiction|cynosural|festival|snowball)\b/i;

/**
 * Counts of what one EFT fit carries. Every key present; all zero for null.
 * `points` is scrams + disruptors, the number tackle actually turns on.
 */
export function fitCapabilities(fit) {
  const out = {
    weapons: 0, points: 0, scrams: 0, disruptors: 0, webs: 0, bubbles: 0,
    damps: 0, jams: 0, painters: 0, weaponDisruptors: 0, neuts: 0,
    armorReps: 0, shieldReps: 0, capTransfers: 0,
  };
  if (typeof fit !== "string" || !fit) return out;
  const lines = fit.replace(/\r\n?/g, "\n").split("\n");
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith("[") || line.startsWith("//") || line.startsWith("#")) continue;
    if (/\sx\d+$/i.test(line)) continue;
    const mod = line.split(",")[0];
    let matched = false;
    for (const [key, re] of Object.entries(CAPABILITY_RES)) {
      if (re.test(mod)) { out[key]++; matched = true; break; }
    }
    if (!matched && (TURRET_RE.test(mod) || (LAUNCHER_RE.test(mod) && !NOT_A_WEAPON_RE.test(mod)))) {
      out.weapons++;
    }
  }
  out.points = out.scrams + out.disruptors;
  return out;
}

const ewarCount = (c) => c.damps + c.jams + c.painters + c.weaponDisruptors + c.neuts;
const tackleCount = (c) => c.points + c.webs + c.bubbles;
const repCount = (c) => c.armorReps + c.shieldReps;

/**
 * The fleet's estimated coverage, per capability.
 *
 * A pilot COVERS a capability when they signed up for that role or their
 * pasted fit carries it — so a brawler with a scram counts toward tackle, and
 * a logi pilot who pasted no fit still counts toward logi. That is the
 * estimate: a pilot with no fit is counted by role alone, and `fits` says how
 * many of the pilots the module counts are actually read from. `share` is
 * covering pilots / all pilots — the bar on each card.
 *
 * Module totals (`modules`) come from fits only and are never extrapolated to
 * the pilots who didn't paste one — that would be inventing modules.
 *
 * Damage has no module total: a gun count is not a damage figure (eight large
 * artillery and three small autocannons are not 8 : 3, and drones aren't
 * counted at all), and the real DPS is the Firepower panel's job. It carries
 * the HULLS doing damage instead — `hulls` by count, and `unnamed` for pilots
 * with no hull to name (none named, or a theory row whose hull didn't resolve).
 */
export function fleetCoverage(slots, fleet) {
  const list = slots ?? [];
  const total = list.length;
  const cap = {
    damage: { pilots: 0, hulls: [], unnamed: 0 },
    tackle: { pilots: 0, modules: { points: 0, scrams: 0, webs: 0, bubbles: 0 } },
    ewar: { pilots: 0, modules: { damps: 0, jams: 0, painters: 0, weaponDisruptors: 0, neuts: 0 } },
    logi: { pilots: 0, modules: { armorReps: 0, shieldReps: 0, capTransfers: 0 } },
  };
  let fits = 0;
  let offTankReps = 0;
  // Keyed case-insensitively: a theory row typed "thorax" reads as the draft
  // until its save comes back spelled "Thorax", and that is one hull.
  const damageHulls = new Map();
  for (const s of list) {
    const c = fitCapabilities(s.fit);
    if (s.fit) fits++;
    if (s.role === "dps" || c.weapons > 0) {
      cap.damage.pilots++;
      // A theory row whose hull didn't resolve keeps what was typed — "Thorx",
      // "Warp Scrambler II" — which is not a hull doing damage.
      const name = s.shipCheck === "not_ship" || s.shipCheck === "unknown"
        ? ""
        : (s.shipName ?? readShipBox(s.fit).shipName ?? "").trim();
      if (!name) cap.damage.unnamed++;
      else {
        const key = name.toLowerCase();
        const h = damageHulls.get(key) ?? { name, count: 0 };
        h.count++;
        damageHulls.set(key, h);
      }
    }
    if (s.role === "tackle" || tackleCount(c) > 0) cap.tackle.pilots++;
    if (s.role === "ewar" || ewarCount(c) > 0) cap.ewar.pilots++;
    if (s.role === "logi" || repCount(c) > 0) cap.logi.pilots++;
    for (const k of Object.keys(cap.tackle.modules)) cap.tackle.modules[k] += c[k];
    for (const k of Object.keys(cap.ewar.modules)) cap.ewar.modules[k] += c[k];
    for (const k of Object.keys(cap.logi.modules)) cap.logi.modules[k] += c[k];
    // Reps of the other tank type can't help this fleet.
    if (fleet?.tank === "armor") offTankReps += c.shieldReps;
    if (fleet?.tank === "shield") offTankReps += c.armorReps;
  }
  cap.damage.hulls = [...damageHulls.values()]
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  for (const k of Object.keys(cap)) cap[k].share = total ? cap[k].pilots / total : 0;
  return { total, fits, offTankReps, ...cap };
}

/**
 * The Damage card's line: which hulls bring the damage, most first — "3 Ferox ·
 * 2 Thorax · +4 more". `max` caps the names shown (Infinity for the full list,
 * which the card puts in its tooltip); ships with no known hull come last.
 * Empty string when there's nothing to name.
 */
export function hullDetail(hulls, { unnamed = 0, max = 3 } = {}) {
  const list = hulls ?? [];
  const shown = list.slice(0, max).map((h) => `${h.count} ${h.name}`);
  const rest = list.slice(max).reduce((n, h) => n + h.count, 0);
  if (rest) shown.push(`+${rest} more`);
  if (unnamed) shown.push(`${unnamed} with no known hull`);
  return shown.join(" · ");
}

/**
 * One line per module-counted capability (tackle, EWAR, logi): what the pasted
 * fits carry, in plain words. Empty string when no fit carries anything for it.
 * Damage is worded by `hullDetail` instead.
 */
export function coverageDetail(key, modules) {
  const m = modules ?? {};
  const parts = {
    tackle: [[m.points, "point", "points"], [m.webs, "web", "webs"], [m.bubbles, "bubble", "bubbles"]],
    ewar: [[m.damps, "damp", "damps"], [m.jams, "jammer", "jammers"], [m.painters, "painter", "painters"],
      [m.weaponDisruptors, "disruptor", "disruptors"], [m.neuts, "neut", "neuts"]],
    logi: [[m.armorReps, "armor rep", "armor reps"], [m.shieldReps, "shield rep", "shield reps"],
      [m.capTransfers, "cap transfer", "cap transfers"]],
  }[key] ?? [];
  return parts.filter(([n]) => n > 0).map(([n, one, many]) => `${n} ${n === 1 ? one : many}`).join(" · ");
}

/**
 * The stat strip: how ready the sheet looks. Every figure is a count of
 * something on the sheet; `null` means "nothing to measure", which renders as a
 * dash rather than a zero that would read like a finding.
 */
export function fleetStats(slots, fleet, doctrineEntries) {
  const list = slots ?? [];
  const fitted = list.filter((s) => s.fit);
  const wanted = ROLES.reduce((n, r) => n + (Number(fleet?.targets?.[r]) || 0), 0);
  const logi = list.filter((s) => s.role === "logi").length;
  const others = list.length - logi;
  const sized = list.filter((s) => s.shipClass);
  const tanked = list.filter((s) => s.fitTank);
  const hulls = new Map();
  for (const s of list) {
    if (!s.shipClass) continue;
    hulls.set(s.shipClass, (hulls.get(s.shipClass) ?? 0) + 1);
  }
  return {
    pilots: list.length,
    wanted: wanted || null,
    fitsShared: list.length ? fitted.length : null,
    onDoctrine: fitted.length && doctrineEntries?.length
      ? fitted.filter((s) => matchDoctrineFit(s.fit, doctrineEntries)).length
      : null,
    // Each judged only over the pilots it can be judged for: a pilot with no
    // known hull is not "within the cap", and one whose fit reads as neither
    // tank (or who pasted none) is not "on tank". Null when nobody qualifies.
    overSize: sized.length ? sized.filter((s) => s.overSize).length : null,
    sized: sized.length,
    offTank: tanked.length && fleet?.tank
      ? tanked.filter((s) => s.fitTank !== fleet.tank).length
      : null,
    tanked: tanked.length,
    // "1 : 5" — one logi per five others. Null with no logi, or nobody else.
    logiRatio: logi && others ? Math.round((others / logi) * 10) / 10 : null,
    hullMix: [...hulls.entries()]
      .map(([cls, count]) => ({ cls, count }))
      .sort((a, b) => HULL_ORDER.indexOf(a.cls) - HULL_ORDER.indexOf(b.cls)),
  };
}

const HULL_ORDER = ["Capsule", "Shuttle", "Frigate", "Destroyer", "Cruiser", "Battlecruiser", "Battleship", "Industrial", "Capital", "Supercapital"];

// A short link code, as the server issues it (mirror of functions/
// _shortlinks.js's SHORT_CODE_RE, held together by fleetCompLogic.test.js).
export const SHORT_CODE_RE = /^[abcdefghijkmnpqrstuvwxyz23456789]{8}$/;

/**
 * The link the ⧉ Link and Ping text buttons hand out: `<origin>/f/<code>`
 * when the sheet has a short code, else the full `?tab=fleets&fleet=<id>`
 * link, which keeps working regardless (a sheet read before the short-code
 * migration has no code).
 */
export function fleetShareUrl(origin, fleet) {
  const base = origin ?? "";
  if (SHORT_CODE_RE.test(fleet?.shortCode ?? "")) return `${base}/f/${fleet.shortCode}`;
  return `${base}/?tab=fleets&fleet=${encodeURIComponent(fleet?.id ?? "")}`;
}

/**
 * What the list says when a short link didn't open a sheet — the Worker's
 * redirect carries `link=missing`, or `link=failed&linkCode=<code>`
 * (functions/_shortlinks.js's shortLinkTarget). The two are kept apart on
 * purpose: a failed lookup offers a retry and says the sheet may well still
 * exist, where "missing" means no sheet has that code. Null for anything else,
 * and a code that isn't a code is never put in the retry link.
 */
export function shortLinkNotice(link, linkCode) {
  if (link === "missing") {
    return {
      kind: "missing",
      text: "That link doesn't match any fleet or theory comp. It may have been deleted, or mistyped.",
      retryHref: null,
    };
  }
  if (link === "failed" && SHORT_CODE_RE.test(linkCode ?? "")) {
    return {
      kind: "failed",
      text: "Couldn't open that link just now. The fleet is probably still there, so try it again.",
      retryHref: `/f/${linkCode}`,
    };
  }
  return null;
}

/**
 * The text an FC pastes into Discord: what, when, what's still wanted, and the
 * link. Markdown bold for the name since Discord renders it.
 */
export function buildPingText(fleet, counts, { url = "" } = {}) {
  if (!fleet) return "";
  const lines = [];
  lines.push(`**${fleet.name}** — ${TANK_META[fleet.tank]?.label ?? fleet.tank} · ≤ ${SIZE_META[fleet.maxSize]?.label ?? fleet.maxSize} · ${STYLE_META[fleet.style]?.label ?? fleet.style}`);
  // The EVE time in words (the clock pilots coordinate on, and what reads
  // right if the paste lands somewhere that isn't Discord), then Discord's
  // timestamps, which each reader sees in their own time zone. The relative
  // one counts down live, so no static "forms up in 1h" to go stale.
  const when = fleet.formUpAt
    ? `Form-up ${fmtEveTime(fleet.formUpAt)} · your time ${discordTime(fleet.formUpAt, "f")} (${discordTime(fleet.formUpAt, "R")})`
    : "Forming now";
  lines.push(`${when} · FC ${fleet.createdByName}`);
  lines.push(ROLES.map((r) => `${ROLE_META[r].label} ${roleStatus(counts?.[r], fleet.targets?.[r]).text}`).join(" · "));
  const need = ROLES
    .map((r) => [r, roleStatus(counts?.[r], fleet.targets?.[r]).need])
    .filter(([, n]) => n)
    .map(([r, n]) => `${n} more ${ROLE_META[r].label}`);
  if (need.length) lines.push(`Need: ${need.join(", ")}`);
  if (fleet.doctrine) lines.push(`Doctrine: ${fleet.doctrine}`);
  if (url) lines.push(url);
  return lines.join("\n");
}

// ── The fleet form ───────────────────────────────────────────────────────────

/** Form state from a fleet (edit) or the defaults (create). */
export function formFromFleet(fleet) {
  return {
    name: fleet?.name ?? "",
    tank: fleet?.tank ?? "armor",
    maxSize: fleet?.maxSize ?? "cruiser",
    style: fleet?.style ?? "brawl",
    formUp: isoToEveInput(fleet?.formUpAt),
    doctrine: fleet?.doctrine ?? "",
    notes: fleet?.notes ?? "",
    targets: Object.fromEntries(ROLES.map((r) => [r, fleet?.targets?.[r] ? String(fleet.targets[r]) : ""])),
  };
}

/** Form state → the API body (camelCase, as the endpoints take it). */
export function bodyFromForm(form) {
  const targets = {};
  for (const r of ROLES) {
    const n = Number(String(form.targets?.[r] ?? "").trim());
    if (Number.isInteger(n) && n > 0) targets[r] = n;
  }
  return {
    name: form.name.trim(),
    tank: form.tank,
    maxSize: form.maxSize,
    style: form.style,
    formUpAt: form.formUp ? eveInputToIso(form.formUp) : null,
    doctrine: form.doctrine || null,
    notes: form.notes.trim() || null,
    targets,
  };
}

/**
 * Only what changed, for a PATCH — so editing a fleet whose form-up was
 * yesterday doesn't re-send that time and trip the create-only "a day ago"
 * bound, and two FCs editing different fields don't undo each other.
 */
export function changedFields(fleet, form) {
  const next = bodyFromForm(form);
  const prev = bodyFromForm(formFromFleet(fleet));
  const out = {};
  for (const k of Object.keys(next)) {
    if (JSON.stringify(next[k]) !== JSON.stringify(prev[k])) out[k] = next[k];
  }
  return out;
}

// ── Theory comps ─────────────────────────────────────────────────────────────
//
// A theory comp is the same three knobs with rows of "N × this ship or fit"
// instead of pilots. Everything the stats panels know about pilots is reused
// by turning each row into stand-in pilots (`expandRows`) — a comp of twelve
// Thoraxes IS twelve pilots as far as fleet DPS, the slowest ship or the logi
// ratio are concerned, so no stat needs a "weighted" twin.

// Mirrors of fleetcomp/_fleet.js's bounds — the editor stops at them rather
// than letting a save fail. fleetCompLogic.test.js holds them together.
export const MAX_LINES = 30;
export const MAX_LINE_COUNT = 50;
export const MAX_THEORY_SHIPS = 200;
export const MAX_FIT_LEN = 6000;

/** A fresh row id — the editor's handle for matching a saved row to a typed one. */
export function newLineId(rand = Math.random) {
  return rand().toString(36).slice(2, 10) || "r0";
}

const normText = (t) => String(t ?? "").replace(/\r\n?/g, "\n").trim();

/**
 * What a row's "ship or fit" box says, without validating it: the hull (from a
 * bare name or the fit's first line) and the fit, if it is one. The server is
 * the one that validates; this only lets the stats react while typing.
 */
export function readShipBox(text) {
  const t = normText(text);
  if (!t) return { shipName: null, fit: null };
  if (t.startsWith("[")) {
    const first = t.split("\n")[0];
    const comma = first.indexOf(",");
    const ship = comma > 1 ? first.slice(1, comma).trim() : "";
    return { shipName: ship || null, fit: t };
  }
  return { shipName: t.includes("\n") ? null : t, fit: null };
}

/** Saved rows (as the API serves them) → the editor's draft rows. */
export function draftFromLines(lines) {
  return (lines ?? []).map((l) => ({
    id: l.id,
    role: l.role,
    count: l.count,
    ship: l.fit ?? l.shipName ?? "",
  }));
}

/** The editor's draft → the PATCH body's `lines`. */
export function linesBody(draft) {
  return (draft ?? []).map((r) => ({ id: r.id, role: r.role, count: Number(r.count) || 1, ship: r.ship ?? "" }));
}

/**
 * The rows with the one whose id is `id` moved to index `to` (clamped), for
 * drag-to-reorder. The same array back when nothing moves or the id is gone,
 * so a no-op drop is recognisable. Order is all a reorder changes — the server
 * stores rows in the order they're sent.
 */
export function moveRow(list, id, to) {
  const rows = list ?? [];
  const from = rows.findIndex((r) => r.id === id);
  if (from < 0) return rows;
  const at = Math.max(0, Math.min(rows.length - 1, Number.isFinite(to) ? Math.trunc(to) : from));
  if (at === from) return rows;
  const out = rows.slice();
  const [row] = out.splice(from, 1);
  out.splice(at, 0, row);
  return out;
}

/**
 * Where a dragged row lands: how many of the OTHER rows have their vertical
 * midpoint above the pointer. `otherMids` are those rows' midpoints as drawn
 * (screen y, top to bottom), the dragged row left out.
 *
 * Leaving it out is what makes the drag settle. Measured with the dragged row
 * in the list, a short row crossing a tall one flipped slot on every pointer
 * move across a band half their height difference wide — the drop then
 * depended on the last pixel — and a row moved down as soon as the pointer
 * passed its OWN middle, so grabbing the lower half of the handle and
 * twitching 1px moved it. Counted against the others only, a row moves when
 * the pointer passes a neighbour's middle, and moving back needs the pointer
 * to pass that neighbour's new middle: hysteresis by construction.
 */
export function dropIndex(otherMids, y) {
  let n = 0;
  for (const m of otherMids ?? []) if (m < y) n++;
  return n;
}

/** Ships per role (+ total) across draft rows — the RoleStrip's numbers. */
export function draftCounts(draft) {
  const out = { dps: 0, tackle: 0, ewar: 0, logi: 0, total: 0 };
  for (const r of draft ?? []) {
    const n = Number(r.count);
    if (!ROLES.includes(r.role) || !Number.isInteger(n) || n < 1) continue;
    out[r.role] += n;
    out.total += n;
  }
  return out;
}

/**
 * One stand-in "pilot" per row, shaped like a serialized slot so every panel
 * takes it as-is. The verdicts (hull class, size, tank) come from the server's
 * copy of the row — but only while that copy says the same thing as the draft:
 * a verdict about the hull someone typed before their last keystroke is a
 * verdict about a different ship. `pending` says the save hasn't caught up.
 */
export function rowSlots(draft, saved) {
  const byId = new Map((saved ?? []).map((l) => [l.id, l]));
  return (draft ?? []).map((r) => {
    const box = readShipBox(r.ship);
    const s = byId.get(r.id);
    // A fit is stored as pasted, so it must match exactly. A bare hull comes
    // back spelled the way EVE spells it ("thorax" → "Thorax"), so case
    // doesn't count — or a row typed in lower case would read "checking…"
    // for ever and never get its verdicts.
    const same = !!s && (box.fit
      ? normText(s.fit ?? "") === box.fit
      : !s.fit && (s.shipName ?? "").toLowerCase() === (box.shipName ?? "").toLowerCase());
    return {
      characterId: r.id,
      characterName: (same ? s.shipName : box.shipName) || "Any ship",
      role: r.role,
      count: Math.max(1, Number(r.count) || 1),
      fit: box.fit,
      shipName: same ? s.shipName : box.shipName,
      shipTypeId: same ? s.shipTypeId : null,
      shipClass: same ? s.shipClass : null,
      overSize: same ? !!s.overSize : false,
      fitTank: same ? s.fitTank : null,
      shipCheck: same ? s.shipCheck : null,
      pending: !same && !!box.shipName,
    };
  });
}

/**
 * Rows → one stand-in per ship, for the fleet-wide numbers. Copies share their
 * row's id, which is what lets the fit calculator's per-row result serve all of
 * them (the engine runs once per row, not once per ship).
 */
export function expandRows(slots) {
  const out = [];
  for (const s of slots ?? []) for (let i = 0; i < (s.count ?? 1); i++) out.push(s);
  return out;
}

/** What a plan row puts in the ship box: its fit, else its hull, else nothing. */
export function planShipText(row) {
  return row?.fit ?? row?.shipName ?? "";
}

/**
 * A scheduled fleet's plan — the rows of the comp it was scheduled from — with
 * who on the sheet is flying each row. Every pilot counts toward at most ONE
 * row of their own role: the row whose fit they brought exactly, else one
 * naming their hull, else a row that names no ship ("4 × tackle, whatever");
 * a row stops taking pilots at its count, and a pilot no row fits counts
 * toward none. So "2 / 3" on a row means two pilots are flying that ship —
 * never the same pilot counted under two rows. Rows keep the comp's order.
 */
export function planFill(lines, slots) {
  const rows = (lines ?? [])
    .filter((l) => ROLES.includes(l?.role))
    .map((l) => ({ ...l, count: Math.max(1, Number(l.count) || 1), pilots: [] }));
  const left = [...(slots ?? [])];
  const pass = (fits) => {
    for (let i = 0; i < left.length;) {
      const s = left[i];
      const row = rows.find((r) => r.role === s.role && r.pilots.length < r.count && fits(r, s));
      if (row) { row.pilots.push(s); left.splice(i, 1); } else i++;
    }
  };
  const lower = (t) => String(t ?? "").trim().toLowerCase();
  pass((r, s) => !!r.fit && !!s.fit && normText(r.fit) === normText(s.fit));
  pass((r, s) => !!r.shipName && !!s.shipName && lower(r.shipName) === lower(s.shipName));
  pass((r) => !r.shipName && !r.fit);
  return rows.map((r) => ({ ...r, taken: r.pilots.length, full: r.pilots.length >= r.count }));
}

/**
 * Role targets for "Schedule this": the comp's own counts, so the sheet it
 * becomes says "need 2 more logi" against the comp that was planned.
 */
export function targetsFromCounts(counts) {
  const out = {};
  for (const r of ROLES) {
    const n = Math.min(99, Number(counts?.[r]) || 0);
    if (n > 0) out[r] = n;
  }
  return out;
}

/**
 * A scheduled sheet → theory rows ("Save as theory"): pilots grouped by role
 * and what they brought, so twelve identical Thorax fits become one row of 12.
 * Bounded like any comp — a row past MAX_LINE_COUNT splits, and rows past
 * MAX_LINES are dropped smallest-first and counted in `dropped` so the caller
 * can say so rather than quietly save a smaller comp.
 */
export function linesFromSlots(slots, rand = Math.random) {
  const groups = new Map();
  for (const s of slots ?? []) {
    if (!ROLES.includes(s.role)) continue;
    const ship = s.fit ?? s.shipName ?? "";
    const key = `${s.role}\n${normText(ship)}`;
    const g = groups.get(key) ?? { role: s.role, ship, count: 0 };
    g.count++;
    groups.set(key, g);
  }
  const rows = [];
  for (const g of groups.values()) {
    for (let left = g.count; left > 0; left -= MAX_LINE_COUNT) {
      rows.push({ id: newLineId(rand), role: g.role, count: Math.min(left, MAX_LINE_COUNT), ship: g.ship });
    }
  }
  rows.sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role) || b.count - a.count);
  if (rows.length <= MAX_LINES) return { lines: rows, dropped: 0 };
  const kept = [...rows].sort((a, b) => b.count - a.count).slice(0, MAX_LINES);
  const keep = new Set(kept);
  return {
    lines: rows.filter((r) => keep.has(r)),
    dropped: rows.filter((r) => !keep.has(r)).reduce((n, r) => n + r.count, 0),
  };
}

/**
 * A role for a fit dropped in from the doctrine library, read from what it
 * carries: reps → logi, two or more EWAR modules on a light gun rack → EWAR,
 * tackle on a frigate-sized gun rack (a point with up to three guns, or point
 * and web with up to four) → tackle, anything else → DPS — so a brawling
 * Thorax's scram doesn't make it tackle, and an Atron's does. Only a starting
 * point: the row's role picker is right next to it.
 */
export function guessRole(fit) {
  const c = fitCapabilities(fit);
  const tackle = tackleCount(c);
  if (repCount(c) > 0) return "logi";
  if (ewarCount(c) >= 2 && c.weapons <= 2) return "ewar";
  if ((tackle >= 1 && c.weapons <= 3) || (tackle >= 2 && c.weapons <= 4)) return "tackle";
  return "dps";
}

/**
 * The price-fit request for a comp: one entry per distinct thing to price
 * (rows with the same fit share one), keyed by costKey so the result can be
 * cached across edits. A row naming only a hull is priced as the bare hull; a
 * row naming nothing has nothing to price.
 */
export function costRequest(slots, parseFit) {
  const fits = new Map();
  for (const s of slots ?? []) {
    const key = costKey(s);
    // A type that isn't a ship isn't priced as one: "12 × Tritanium" would
    // otherwise cost a few ISK and read as a cheap comp.
    if (!key || fits.has(key) || s.shipCheck === "not_ship") continue;
    const items = s.fit ? fittedItems(parseFit(s.fit)) : [{ name: s.shipName, qty: 1 }];
    if (items.length) fits.set(key, { key, items });
  }
  return [...fits.values()];
}

/**
 * EFT writes a loaded charge on its module's line ("Heavy Neutron Blaster II,
 * Void M"). As one name that matches no type, so every armed fit would read
 * "priced in part". The module is what's fitted and what is priced; how many
 * charges are loaded isn't on the line, so they aren't guessed at.
 */
function fittedItems(parsed) {
  const out = new Map();
  for (const { name, qty } of parsed ?? []) {
    const comma = name.lastIndexOf(", ");
    const item = comma > 0 ? name.slice(0, comma).trim() : name;
    out.set(item, (out.get(item) ?? 0) + qty);
  }
  return [...out].map(([name, qty]) => ({ name, qty }));
}

/**
 * The key costRequest gives a row — a hash of its fit, or its hull's name —
 * or null for one with nothing to price. Hashed so a 6,000-character fit
 * isn't sent back and forth as its own key.
 */
export function costKey(slot) {
  if (slot?.fit) return `fit:${textHash(normText(slot.fit))}`;
  return slot?.shipName ? `hull:${slot.shipName.trim().toLowerCase()}` : null;
}

/**
 * What the comp costs to field: Σ (row price × count) over rows we could
 * price. Never a guess for the rest — `unpriced` counts the SHIPS whose row
 * had no price at all (a type that isn't a ship among them), `partial` the
 * ships whose fit priced only in part, `hullOnly` the ships priced as a bare
 * hull because no fit was given — modules not included — and `total` is null
 * when nothing priced, so "0 ISK" can't appear for a comp we know nothing
 * about.
 */
export function compCost(slots, prices) {
  let total = 0;
  let priced = 0;
  let unpriced = 0;
  let partial = 0;
  let hullOnly = 0;
  let noShip = 0;
  for (const s of slots ?? []) {
    const n = s.count ?? 1;
    const key = costKey(s);
    if (!key) { noShip += n; continue; }
    const p = s.shipCheck === "not_ship" ? null : prices?.[key];
    if (p?.total == null) { unpriced += n; continue; }
    total += p.total * n;
    priced += n;
    if (p.missing > 0) partial += n;
    if (!s.fit) hullOnly += n;
  }
  return { total: priced ? total : null, priced, unpriced, partial, hullOnly, noShip };
}

/**
 * A short hash of a text — the fit calculator's effect key, so a fit that
 * changes is recalculated and one that didn't (a poll, a role switch) isn't.
 */
export function textHash(text) {
  let h = 5381;
  const t = String(text ?? "");
  for (let i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0;
  return h.toString(36);
}
