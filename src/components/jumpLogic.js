// The Jump Planner's rules (0.118.0) — React-free and unit-tested.
//
// Range, fuel and fatigue come from the hull's own dogma attributes (bundled
// by scripts/gen-jump-data.mjs from ESI) and three skills:
//   - Jump Drive Calibration: +20% of the base range per level (attr 870);
//   - Jump Fuel Conservation: −10% fuel per level (attr 1296);
//   - Jump Freighters, on a JF hull only: another −10% fuel per level (the
//     hull's eliteBonusJumpFreighter2). The generator refuses to run if any
//     other hull ever gains a fuel or range modifier, so nothing here guesses.
//
// Fatigue follows EVE University's published formula and is an ESTIMATE:
//   effective LY  = LY × the hull's fatigue multiplier (JF/Rorqual 0.1, Black Ops 0.25)
//   reactivation  = max(1 + effLY, fatigue before / 10) minutes, at most 30
//   fatigue after = max(fatigue before, 10) × (1 + effLY) minutes, at most 300
//   fatigue decays one minute per minute while you wait.
//
// Where a cyno can be lit mirrors functions/api/jump/_jump.js (`isCynoSystem`)
// and must stay equal to it; jumpLogic.test.js checks every k-space system.

// EVE's light year (9.46e15 m), not the IAU's 9.4607e15 — the one Dotlan's
// distances agree with. The bundled coordinates are already in these units.
export const LY_M = 9_460_000_000_000_000;

// Coordinates carry 6 decimals of a light year, so a computed distance can be
// off by ~1.7e-6 LY. "In range" is therefore conservative by 2e-6 LY, and a
// jump within BORDERLINE_LY of the limit is flagged on the page — EVE measures
// to the metre, and a pilot deserves to know a hop is that tight.
export const RANGE_EPSILON = 2e-6;
export const BORDERLINE_LY = 0.01;

// Mirror of functions/api/jump/_jump.js's NO_CYNO_REGIONS.
export const NO_CYNO_REGIONS = new Set(["Pochven", "Yasna Zakh", "UUA-F4", "J7HZ-F", "A821-A"]);
// Only these may be sitting in high-sec when they jump; every other capital is
// barred from high-sec altogether.
export const HIGHSEC_START_GROUPS = new Set(["Jump Freighter", "Black Ops"]);

export const DEFAULT_SKILLS = { jdc: 5, jfc: 4, ship: 4 };
export const FATIGUE_CAP_MIN = 300;
export const REACTIVATION_CAP_MIN = 30;
const FATIGUE_FLOOR_MIN = 10;

// ── Hulls and skills ─────────────────────────────────────────────────────────

/** A HULLS row from jumpUniverse.js → an object. */
export function hullFromRow(row) {
  const [typeId, name, group, baseLy, fuelType, fuelPerLy, fatigueMult, fuelBay, fuelBonusPct] = row;
  return { typeId, name, group, baseLy, fuelType, fuelPerLy, fatigueMult, fuelBay, fuelBonusPct };
}

export function clampLevel(v, fallback = 0) {
  const n = Number.parseInt(v, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(5, n));
}

/** Does this hull's fuel use depend on its own ship skill (JF hulls)? */
export const hasShipSkill = (hull) => hull?.fuelBonusPct != null;

/** Maximum jump range in light years. */
export function maxRange(hull, jdc) {
  if (!hull) return 0;
  return hull.baseLy * (1 + 0.2 * clampLevel(jdc));
}

/** Isotopes per light year after skills. */
export function fuelPerLy(hull, skills) {
  if (!hull) return 0;
  const jfc = 1 - 0.1 * clampLevel(skills?.jfc);
  const ship = hasShipSkill(hull) ? 1 + (hull.fuelBonusPct * clampLevel(skills?.ship)) / 100 : 1;
  return hull.fuelPerLy * jfc * ship;
}

/**
 * Isotopes for one jump, rounded up — you can't carry part of an isotope, and
 * a short fuel bay strands a freighter. Against Dotlan this reads the same or
 * one more per jump (six legs checked, 2026-11-01), never fewer.
 */
export function fuelForJump(hull, ly, skills) {
  const raw = ly * fuelPerLy(hull, skills);
  return Math.max(0, Math.ceil(raw - 1e-6));
}

/** "544" → { jdc: 5, jfc: 4, ship: 4 }; two digits keep `ship` from `fallback`. */
export function skillsFromCode(code, fallback = DEFAULT_SKILLS) {
  const s = String(code ?? "").trim();
  if (!/^[0-5]{2,3}$/.test(s)) return null;
  return {
    jdc: Number(s[0]),
    jfc: Number(s[1]),
    ship: s.length === 3 ? Number(s[2]) : fallback.ship,
  };
}

/**
 * The Dotlan-style skill code, always three digits — JDC, JFC, then the ship
 * skill. Dotlan reads nothing from a two-digit code (checked 2026-11-01), so a
 * carrier's link carries a ship digit too; only a JF hull's fuel uses it.
 */
export function skillsCode(skills) {
  return `${clampLevel(skills?.jdc)}${clampLevel(skills?.jfc)}${clampLevel(skills?.ship)}`;
}

// ── Distance, range ──────────────────────────────────────────────────────────

/** Light years between two systems ({ x, y, z } in light years). */
export function lyBetween(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

export const inRange = (ly, range) => ly <= range - RANGE_EPSILON;
export const isBorderline = (ly, range) => inRange(ly, range) && range - ly < BORDERLINE_LY;

// ── Where you can go ─────────────────────────────────────────────────────────

const isKspace = (id) => id >= 30000000 && id < 31000000;

/** Can a cyno be lit here? `sys` = { id, sec, region }. */
export function cynoLegal(sys) {
  if (!sys || !isKspace(Number(sys.id))) return false;
  return sys.sec < 0.5 && !NO_CYNO_REGIONS.has(sys.region);
}

/** Why a system can't be jumped to — null when it can. */
export function reasonNotDestination(sys) {
  if (!sys) return "Unknown system.";
  if (sys.region === "Pochven") return `${sys.name} is in Pochven — jump drives don't work there.`;
  if (sys.region === "Yasna Zakh") return `No cyno can be lit in ${sys.name}.`;
  if (NO_CYNO_REGIONS.has(sys.region)) return `${sys.name} is in ${sys.region}, which no ship can reach.`;
  if (sys.sec >= 0.5) return `${sys.name} is high-sec — no cyno can be lit there, so nothing can jump to it.`;
  return null;
}

/** Can this hull be in high-sec at all (and so finish a trip there by gate)? */
export const canEnterHighsec = (hull) => !!hull && HIGHSEC_START_GROUPS.has(hull.group);

/**
 * A high-sec destination a jump can't reach but a gate can (0.119.0): k-space,
 * 0.5 or above, outside the no-cyno regions. The trip lands in low-sec on a
 * cyno and gates the rest of the way.
 */
export function isHighsecEnd(sys) {
  return !!sys && isKspace(Number(sys.id)) && sys.sec >= 0.5 && !NO_CYNO_REGIONS.has(sys.region);
}

/** Why this hull can't start a jump here — null when it can. */
export function reasonCannotStart(sys, hull) {
  if (!sys) return "Unknown system.";
  if (sys.region === "Pochven") return `Jump drives don't work in Pochven.`;
  if (NO_CYNO_REGIONS.has(sys.region)) return `A jump drive can't be used in ${sys.name}.`;
  if (sys.sec >= 0.5 && hull && !HIGHSEC_START_GROUPS.has(hull.group)) {
    return `A ${hull.group.toLowerCase()} can't be in high-sec — start from low or null.`;
  }
  return null;
}

// ── Fatigue ──────────────────────────────────────────────────────────────────

/** One jump's timers, from the fatigue (minutes) carried into it. */
export function jumpTimers(fatigueBeforeMin, ly, hull) {
  const before = Math.max(0, fatigueBeforeMin || 0);
  const eff = ly * (hull?.fatigueMult ?? 1);
  return {
    effLy: eff,
    reactivationMin: Math.min(REACTIVATION_CAP_MIN, Math.max(1 + eff, before / 10)),
    fatigueAfterMin: Math.min(FATIGUE_CAP_MIN, Math.max(before, FATIGUE_FLOOR_MIN) * (1 + eff)),
  };
}

/**
 * Timers along a route, assuming each jump is taken the moment the
 * reactivation timer ends — the fastest pace, which is also the most fatigue.
 * Fatigue decays while you wait, so the next jump carries (after − wait).
 * → { jumps: [{ fatigueBeforeMin, reactivationMin, fatigueAfterMin }],
 *     waitMin (total time spent waiting between jumps), arrivalFatigueMin }
 */
export function simulateFatigue(legsLy, hull, startFatigueMin = 0) {
  let carried = Math.max(0, Number(startFatigueMin) || 0);
  const jumps = [];
  let waitMin = 0;
  legsLy.forEach((ly, i) => {
    const t = jumpTimers(carried, ly, hull);
    jumps.push({ fatigueBeforeMin: carried, reactivationMin: t.reactivationMin, fatigueAfterMin: t.fatigueAfterMin });
    if (i < legsLy.length - 1) {
      waitMin += t.reactivationMin;
      carried = Math.max(0, t.fatigueAfterMin - t.reactivationMin);
    }
  });
  return { jumps, waitMin, arrivalFatigueMin: jumps.length ? jumps[jumps.length - 1].fatigueAfterMin : carried };
}

// ── Activity ─────────────────────────────────────────────────────────────────

export const NO_ACTIVITY = Object.freeze({ kills24: null, pods24: null, jumps24: null, killsLastHour: null, podsLastHour: null });

// The newest kills hour stops being "the last hour" once it is this old: the
// map-activity cron has stalled, and a kill eight hours ago is not a camp now.
export const LAST_HOUR_MAX_AGE_MS = 3 * 3600_000;

/** Is the payload's newest kills hour too old to call "the last hour"? */
export function lastHourStale(payload, nowMs = Date.now()) {
  const t = Date.parse(payload?.lastHour ?? "");
  if (!Number.isFinite(t)) return false;
  return nowMs - t > LAST_HOUR_MAX_AGE_MS;
}

/**
 * One system's activity from /api/jump/activity's payload.
 * A system missing from `systems` had none in the hours read — 0, but ONLY
 * when some hours were read AND the read covered it: the server reads only
 * systems a cyno can be lit in, so for anything else (a JF's high-sec From)
 * every figure is null. With no hours read, every figure is null too:
 * unknown, never quiet. `lastHourStale` makes the last-hour figures unknown.
 */
export function activityOf(id, payload, { covered = true, lastHourStale: stale = false } = {}) {
  if (!covered || !payload) return NO_ACTIVITY;
  const w = payload.window;
  const killsKnown = (w?.killHours ?? 0) > 0;
  const jumpsKnown = (w?.jumpHours ?? 0) > 0;
  const lastKnown = killsKnown && !stale;
  const row = payload.systems?.[id];
  return {
    kills24: killsKnown ? (row?.[0] ?? 0) : null,
    pods24: killsKnown ? (row?.[1] ?? 0) : null,
    jumps24: jumpsKnown ? (row?.[2] ?? 0) : null,
    killsLastHour: lastKnown ? (row?.[3] ?? 0) : null,
    podsLastHour: lastKnown ? (row?.[4] ?? 0) : null,
  };
}

/**
 * Does the activity read cover this system? Since 0.119.0 the server reads
 * high-sec too and says so (`covers: "kspace"`); a payload without that flag
 * read only the systems a cyno can be lit in, and anything else is unknown.
 */
export function activityCovered(sys, payload) {
  if (!sys) return false;
  if (cynoLegal(sys)) return true;
  return payload?.covers === "kspace" && isKspace(Number(sys.id)) && !NO_CYNO_REGIONS.has(sys.region);
}

// The risk stripe's levels (0.119.0). "Quiet" is not "safe" — no kills in the
// hours read says nothing about the next one — so it gets no colour of its own.
export const BUSY_KILLS_24H = 10;
export const RISK_LEVELS = ["quiet", "some", "busy", "unknown"];
export const RISK_LABELS = {
  quiet: "no ship kills in 24 h",
  some: `1–${BUSY_KILLS_24H - 1} ship kills in 24 h`,
  busy: `${BUSY_KILLS_24H}+ ship kills in 24 h, or one in the last hour`,
  unknown: "no kill reading",
};

/** quiet / some / busy from a system's activity — "unknown" without a kill reading. */
export function riskLevel(act) {
  if (!act || act.kills24 == null) return "unknown";
  if ((act.killsLastHour ?? 0) > 0 || act.kills24 >= BUSY_KILLS_24H) return "busy";
  return act.kills24 > 0 ? "some" : "quiet";
}

/** The stripe's tooltip: the level and the numbers behind it. */
export function riskTitle(act) {
  const level = riskLevel(act);
  if (level === "unknown") return "No kill reading for this system";
  const last = act.killsLastHour == null ? "" : act.killsLastHour > 0 ? `, ${act.killsLastHour} in the last hour` : ", none in the last hour";
  return `${level === "quiet" ? "Quiet" : level === "some" ? "Some kills" : "Busy"}: ${act.kills24} ship kill${act.kills24 === 1 ? "" : "s"} in 24 h${last}`;
}

/**
 * How risky a stop looks: ship kills over 24h, a kill in the last hour five
 * times over (a camp now beats a fight last night), and traffic a hundredth.
 * Null when the kills are unknown — never ranked as the quietest.
 */
export function stopRisk(act) {
  if (!act || act.kills24 == null) return null;
  return act.kills24 + 5 * (act.killsLastHour ?? 0) + (act.jumps24 != null ? act.jumps24 / 100 : 0);
}

// ── Lancer Dreadnought sightings (0.120.0) ──────────────────────────────────
//
// A Lancer is what kills a freighter or a capital on its way through, so a
// system where one was on a killmail lately is flagged on every row it appears
// in, weighed in every route choice, and named in the route's alert line. The
// readings come from /api/jump/lancers (zKillboard's Lancer group, read by an
// hourly cron): `systems: { id: { seen, kills, lost, last, types } }`.

// The four Lancer hulls by type ID (ESI group 4594, "Lancer Dreadnought").
export const LANCER_TYPES = Object.freeze({ 77281: "Hubris", 77283: "Bane", 77284: "Karura", 77288: "Valravn" });
export const LANCER_WINDOW_DAYS = 7;
export const LANCER_RECENT_MS = 24 * 3600_000;
// How much a sighting weighs against ship kills in route choice: like 40 kills
// in the week, 100 within the day. Enough that a route through a Lancer system
// loses to any route without one unless that route is far busier.
export const LANCER_RISK_WEEK = 40;
export const LANCER_RISK_DAY = 100;
// The reading is a day old: past that, say so rather than call a system clear.
export const LANCER_STALE_MS = 6 * 3600_000;

/**
 * A system's Lancer sighting, or null for none in the window — and null for
 * every system when there is no reading (the page says that separately; a
 * missing reading must never flag anything, nor clear anything either).
 * `ago` is worked out here, on the plan's clock, so a row and its tooltip
 * can't disagree with `recent`.
 * → { seen, kills, lost, lastMs, recent, ago, types: [names] } | null
 */
export function lancerOf(id, payload, nowMs = Date.now()) {
  const row = payload?.systems?.[id];
  if (!row || !(row.seen > 0)) return null;
  const lastMs = Date.parse(row.last);
  const types = (row.types || []).map((t) => LANCER_TYPES[t]).filter(Boolean);
  return {
    seen: row.seen,
    kills: row.kills ?? 0,
    lost: row.lost ?? 0,
    lastMs: Number.isFinite(lastMs) ? lastMs : null,
    recent: Number.isFinite(lastMs) && nowMs - lastMs <= LANCER_RECENT_MS,
    ago: agoText(Number.isFinite(lastMs) ? lastMs : null, nowMs),
    types,
  };
}

/** What a sighting adds to a stop's risk. */
export const lancerRisk = (l) => (!l ? 0 : l.recent ? LANCER_RISK_DAY : LANCER_RISK_WEEK);

/** "5h ago" / "3d ago" — how long since the newest sighting. */
export function agoText(ms, nowMs = Date.now()) {
  if (ms == null || !Number.isFinite(ms)) return "lately";
  const min = Math.max(0, Math.round((nowMs - ms) / 60_000));
  if (min < 60) return `${min}m ago`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

/** The chip's tooltip: what was seen, how often and how lately. */
export function lancerTitle(l) {
  if (!l) return "";
  const what = l.types.length ? ` (${l.types.join(", ")})` : "";
  const parts = [];
  if (l.kills) parts.push(`on ${l.kills} kill${l.kills === 1 ? "" : "s"}`);
  if (l.lost) parts.push(`${l.lost} lost`);
  return `Lancer dreadnoughts${what} ${parts.join(", ") || "seen"} here in the last ${LANCER_WINDOW_DAYS} days — the latest ${l.ago}. From zKillboard.`;
}

/** Is the Lancer reading too old to clear a system? Null payload: not stale, just absent. */
export function lancersStale(payload, nowMs = Date.now()) {
  const at = Date.parse(payload?.fetchedAt ?? "");
  return Number.isFinite(at) ? nowMs - at > LANCER_STALE_MS : !!payload;
}

/**
 * A quieter option's jump count against the route ON SCREEN — never against
 * the fewest-jumps trip, which the pilot may have moved off by pinning a
 * landing further out. "+2 jumps" / "same jumps" / "1 fewer jump".
 */
export function jumpDeltaLabel(delta) {
  if (!Number.isFinite(delta) || delta === 0) return "same jumps";
  const n = Math.abs(delta);
  const unit = n === 1 ? "jump" : "jumps";
  return delta > 0 ? `+${n} ${unit}` : `${n} fewer ${unit}`;
}

/** Lower risk first; unknown last. */
export function compareRisk(a, b) {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return a - b;
}

/**
 * Is a longer route worth showing against a shorter one? Only with an activity
 * reading, and only when it is clearly quieter — at most three quarters of the
 * risk and at least 3 lower — or it avoids every system with a kill in the
 * last hour, or every system a Lancer was seen in.
 * `x` = { risk, hot, lancer } where hot = some system had a kill in the last
 * hour and lancer = some system had a Lancer sighting.
 */
export function saferWorthShowing(shortest, longer) {
  if (!shortest || !longer) return false;
  if (shortest.risk == null || longer.risk == null) return false;
  // Dodging a live camp or a Lancer is worth an extra jump — but not into a busier route.
  if (shortest.hot && !longer.hot && longer.risk <= shortest.risk) return true;
  if (shortest.lancer && !longer.lancer && longer.risk <= shortest.risk) return true;
  return longer.risk <= 0.75 * shortest.risk && shortest.risk - longer.risk >= 3;
}

// ── Dotlan ───────────────────────────────────────────────────────────────────

const DOTLAN_RE = /^(?:https?:\/\/)?(?:evemaps\.)?dotlan\.net\/jump\/([^/?#]+)\/([^?#]+)/i;

/**
 * Read a Dotlan jump-planner link: evemaps.dotlan.net/jump/<Hull>,<skills>[,…]/<A>:<B>:…
 * → { hullName, skills | null, systems: [names] } | null. Underscores are
 * spaces; extra fields after the skills are ignored.
 */
export function parseDotlanLink(text) {
  const m = DOTLAN_RE.exec(String(text ?? "").trim());
  if (!m) return null;
  let head;
  let tail;
  try {
    head = decodeURIComponent(m[1]);
    tail = decodeURIComponent(m[2]);
  } catch {
    return null; // a malformed %-escape is not a link we can read
  }
  const [hullPart, ...rest] = head.split(",");
  const hullName = hullPart.replace(/_/g, " ").trim();
  const skills = rest.length ? skillsFromCode(rest[0]) : null;
  const systems = tail
    .split(":")
    .map((s) => s.replace(/_/g, " ").trim())
    .filter(Boolean);
  if (!hullName || systems.length < 2) return null;
  return { hullName, skills, systems };
}

/** A Dotlan link for the same route — for a pilot to cross-check. Never fetched. */
export function dotlanLink(hull, skills, names) {
  if (!hull || !names?.length) return null;
  const seg = (s) => encodeURIComponent(String(s).replace(/ /g, "_"));
  return `https://evemaps.dotlan.net/jump/${seg(hull.name)},${skillsCode(skills)}/${names.map(seg).join(":")}`;
}

/**
 * The hull a Dotlan name means, case-insensitively — or null, in which case
 * the page keeps the hull already chosen and says so (guessing a hull would
 * plan with someone else's range).
 */
export function matchHull(hulls, name) {
  const want = String(name ?? "").trim().toLowerCase();
  if (!want) return null;
  return hulls.find((h) => h.name.toLowerCase() === want) ?? null;
}

// ── Formatting ───────────────────────────────────────────────────────────────

export const fmtLy = (ly) => (ly == null || !Number.isFinite(ly) ? "—" : ly.toFixed(2));
export const fmtInt = (n) => (n == null || !Number.isFinite(n) ? "—" : Math.round(n).toLocaleString("en-US"));

/** Minutes → "45s", "7m 30s", "1h 05m". */
export function fmtMinutes(min) {
  if (min == null || !Number.isFinite(min)) return "—";
  const totalSec = Math.round(min * 60);
  if (totalSec < 60) return `${totalSec}s`;
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h) return `${h}h ${String(m).padStart(2, "0")}m`;
  return s ? `${m}m ${String(s).padStart(2, "0")}s` : `${m}m`;
}

const ROMAN = ["0", "I", "II", "III", "IV", "V"];
export const roman = (n) => ROMAN[clampLevel(n)];

/**
 * The route as a few lines to paste into Discord. `gateEnd` (0.119.0) adds the
 * stargate stretch after the last jump: { gates, stops: [{ name }] } with the
 * destination last.
 */
export function routeText({ hull, skills, stops, legs, fuelName, gateEnd = null }) {
  if (!hull || !stops?.length) return "";
  const lvl = `JDC ${roman(skills.jdc)} · JFC ${roman(skills.jfc)}${hasShipSkill(hull) ? ` · JF ${roman(skills.ship)}` : ""}`;
  const totalLy = legs.reduce((s, l) => s + l.ly, 0);
  const totalFuel = legs.reduce((s, l) => s + l.fuel, 0);
  const end = gateEnd?.stops?.length ? gateEnd.stops[gateEnd.stops.length - 1].name : stops[stops.length - 1].name;
  const gatesTxt = gateEnd ? `, then ${gateEnd.gates} gate${gateEnd.gates === 1 ? "" : "s"}` : "";
  const head = `${hull.name} (${lvl}) — ${stops[0].name} → ${end}: ${legs.length} jump${legs.length === 1 ? "" : "s"}${gatesTxt}, ${fmtLy(totalLy)} LY, ${fmtInt(totalFuel)} ${fuelName || "isotopes"}`;
  const lines = legs.map((l, i) => `${i + 1}. ${stops[i].name} → ${stops[i + 1].name} — ${fmtLy(l.ly)} LY · ${fmtInt(l.fuel)}`);
  if (gateEnd?.stops?.length) {
    lines.push(`Then by gate: ${[stops[stops.length - 1].name, ...gateEnd.stops.map((s) => s.name)].join(" → ")}`);
  }
  return [head, ...lines].join("\n");
}

// ── URL and preferences ──────────────────────────────────────────────────────

/** "Huola:Auner" ↔ ["Huola", "Auner"] — Dotlan's separator, underscores for spaces. */
export const parseNameList = (s) =>
  String(s ?? "")
    .split(":")
    .map((x) => x.replace(/_/g, " ").trim())
    .filter(Boolean);
export const formatNameList = (names) => (names?.length ? names.map((n) => n.replace(/ /g, "_")).join(":") : "");

const PREF_PREFIX = "conduit:jump:";
// The avoid list (0.120.0) is remembered per browser — a camp like Ahbazon's
// is a standing fact, not one trip's — but a link that carries its own list
// wins, and following a link never overwrites the saved one (the page writes
// the pref only when the pilot edits the list).
export const MAX_AVOID = 50;
export function initialAvoid(urlValue, saved) {
  if (urlValue != null) return parseNameList(urlValue).slice(0, MAX_AVOID);
  if (!Array.isArray(saved)) return [];
  return [...new Set(saved.filter((x) => typeof x === "string").map((x) => x.trim()).filter(Boolean))].slice(0, MAX_AVOID);
}

export function readPref(key, fallback) {
  try {
    const v = globalThis.localStorage?.getItem(PREF_PREFIX + key);
    return v == null ? fallback : JSON.parse(v);
  } catch {
    return fallback;
  }
}
export function writePref(key, value) {
  try {
    globalThis.localStorage?.setItem(PREF_PREFIX + key, JSON.stringify(value));
  } catch {
    /* private mode */
  }
}
export const JUMP_TRACKING_KEY = `${PREF_PREFIX}tracking`;
