// The Hunter tab's React-free logic (the markdownTokens.js split): what counts
// as rising, how the list groups, what the Quick look numbers are, where the
// radar draws each system, when to refetch, and which systems an alert names.
//
// Classification lives HERE rather than in the endpoint because it depends on
// the hunter's own sensitivity setting; the endpoint serves raw numbers.
//
// Two views read the same rows (0.116.0): "Near me" (a radius around the
// pilot — every system has `jumps` and a `parent`) and "Whole region" (every
// system in one region — no home, so `jumps`/`parent` are null and each system
// carries its `constellation` and region-local `x`/`y` instead). Every helper
// here takes either; `areaOf` / `placeText` say which wording a view needs.
//
// Data honesty, the rules every helper below keeps:
//   • a number we don't have is null and reads "—", never 0;
//   • no change is worked out across a missing hour (last or prev null →
//     state "unknown");
//   • a tiny base says "was 19", not "+684%";
//   • an identical count two hours running is flagged as a possible repeated
//     ESI value (about 4% of busy systems every hour), not called "steady".

// ── Rising rule ──────────────────────────────────────────────────────────────

// minRise: kills more than the hour before; minPct: and by at least this share;
// minNow: and at least this many this hour. Falling mirrors the rise at 80% of
// the share (Normal: down ≥50 and ≥20%), since a ratter docking up halves a
// system's count without any hunter needing a sensitivity for it.
export const SENSITIVITY = {
  high:   { key: "high",   label: "High",   minRise: 25,  minPct: 0.15, minNow: 25 },
  normal: { key: "normal", label: "Normal", minRise: 50,  minPct: 0.25, minNow: 50 },
  low:    { key: "low",    label: "Low",    minRise: 150, minPct: 0.5,  minNow: 150 },
};
export const SENSITIVITY_ORDER = ["low", "normal", "high"];
export const DEFAULT_SENSITIVITY = "normal";

export function normalizeSensitivity(v) {
  return Object.prototype.hasOwnProperty.call(SENSITIVITY, v) ? v : DEFAULT_SENSITIVITY;
}

/** One line describing a preset, for its tooltip and the group header. */
export function sensitivityRule(key) {
  const s = SENSITIVITY[normalizeSensitivity(key)];
  return `up ≥${s.minRise} kills and ≥${Math.round(s.minPct * 100)}% on the hour before, ≥${s.minNow}/h now`;
}

export function deltaOf(sys) {
  return sys?.last == null || sys?.prev == null ? null : sys.last - sys.prev;
}

/** "rising" | "steady" | "falling" | "unknown" */
export function classify(sys, sensKey = DEFAULT_SENSITIVITY) {
  const s = SENSITIVITY[normalizeSensitivity(sensKey)];
  const d = deltaOf(sys);
  if (d == null) return "unknown";
  const { last, prev } = sys;
  if (d >= s.minRise && last >= s.minNow && (prev === 0 || last >= prev * (1 + s.minPct))) return "rising";
  if (-d >= s.minRise && prev > 0 && -d / prev >= s.minPct * 0.8) return "falling";
  return "steady";
}

/** Same non-zero count two hours running — possibly a repeated ESI value. */
export function isRepeat(sys) {
  return sys?.last != null && sys.last > 0 && sys.last === sys.prev;
}

// ── Formatting ───────────────────────────────────────────────────────────────

export function fmtInt(n) {
  return n == null || !Number.isFinite(n) ? "—" : Math.round(n).toLocaleString("en-US");
}

/** "+292", "−205", "0"; "—" for unknown. U+2212 minus, matching the mockups. */
export function signed(n) {
  if (n == null || !Number.isFinite(n)) return "—";
  if (n > 0) return `+${fmtInt(n)}`;
  if (n < 0) return `−${fmtInt(-n)}`;
  return "0";
}

/** The relative change beside a delta: "+32%", "was 19" under 20, "new" from 0. */
export function pctText(sys) {
  const d = deltaOf(sys);
  if (d == null) return "";
  if (sys.prev === 0) return sys.last > 0 ? "new" : "";
  if (sys.prev < 20) return `was ${sys.prev}`;
  const pct = Math.round((d / sys.prev) * 100);
  if (pct === 0) return "0%";
  return `${pct > 0 ? "+" : "−"}${Math.abs(pct)}%`;
}

/** "21:00" from an ISO hour (EVE time is UTC). "—" when absent. */
export function hourLabel(iso) {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return "—";
  const d = new Date(t);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

// The EVE client's security colours (PvP Discovery's table, verbatim).
const SEC_COLORS = {
  "1.0": "#2fefef", "0.9": "#48f0c0", "0.8": "#00ef47", "0.7": "#00f000",
  "0.6": "#8fef2f", "0.5": "#efef00", "0.4": "#d77700", "0.3": "#f06000",
  "0.2": "#f04800", "0.1": "#d73000", "0.0": "#f00000",
};
export function secColor(sec) {
  if (!(sec > 0)) return SEC_COLORS["0.0"];
  return SEC_COLORS[(Math.round(sec * 10) / 10).toFixed(1)] ?? SEC_COLORS["0.0"];
}
export function fmtSec(sec) {
  return sec == null || !Number.isFinite(Number(sec)) ? "—" : Number(sec).toFixed(1);
}
export function secBand(sec) {
  if (sec == null) return null;
  if (sec >= 0.45) return "high-sec";
  if (sec > 0) return "low-sec";
  return "null-sec";
}

const FW_SHORT = { 500001: "CAL", 500002: "MIN", 500003: "AMA", 500004: "GAL" };

/**
 * What the Sov column says. Never claims NPC space it can't see, and never says
 * "no holder" for a system someone holds: `sovHeld` with no name is "Held", and
 * with no sovereignty reading at all (`sovKnown` false) a null-sec system is
 * "—", since "no holder" there would be a guess.
 */
export function holderLabel(sys, sovKnown = true) {
  if (sys?.sov) return sys.sov;
  if (sys?.sovHeld) return "Held (name unknown)";
  if (sys?.fw?.occupierFactionId) {
    const pct = sys.fw.contestedAmount != null ? ` ${Math.round(sys.fw.contestedAmount * 100)}%` : "";
    return `FW · ${FW_SHORT[sys.fw.occupierFactionId] ?? "?"}${pct}`;
  }
  if (sys?.sec > 0) return "Empire";
  return sovKnown ? "No sov holder" : "—";
}

// ── Grouping ─────────────────────────────────────────────────────────────────

/**
 * The Hunting grounds list, grouped.
 *   opts: { sens, minNpc, risingOnly, hidePvp }
 * Returns { rising, steady, falling, unknown, hidden, shown } — each row is the
 * system plus { state, delta, repeat, pvp }. Home is always shown.
 */
export function groupRows(systems, { sens = DEFAULT_SENSITIVITY, minNpc = 0, risingOnly = false, hidePvp = false } = {}) {
  const out = { rising: [], steady: [], falling: [], unknown: [], hidden: 0, shown: 0 };
  for (const sys of systems || []) {
    const state = classify(sys, sens);
    const pvp = (sys.ship || 0) + (sys.pod || 0) > 0;
    const row = { ...sys, state, delta: deltaOf(sys), repeat: isRepeat(sys), pvp };
    const isHome = sys.jumps === 0;
    const busyEnough = (sys.last ?? 0) >= minNpc || (sys.prev ?? 0) >= minNpc;
    const keep = isHome || ((busyEnough || state === "rising")
      && !(risingOnly && state !== "rising")
      && !(hidePvp && pvp));
    if (!keep) { out.hidden += 1; continue; }
    out[state].push(row);
    out.shown += 1;
  }
  out.rising.sort((a, b) => b.delta - a.delta || nearerFirst(a, b));
  out.steady.sort((a, b) => (b.last ?? -1) - (a.last ?? -1) || nearerFirst(a, b));
  out.falling.sort((a, b) => a.delta - b.delta || nearerFirst(a, b));
  out.unknown.sort(nearerFirst);
  return out;
}

// Ties go to the nearer system, then by name. A region view has no distances
// (`jumps` null), so there it is by name alone.
function nearerFirst(a, b) {
  const d = (a.jumps ?? 0) - (b.jumps ?? 0);
  return d || String(a.name).localeCompare(String(b.name));
}

/** Section 01's numbers, over EVERY system in range (filters don't hide threats). */
export function situation(systems, sens = DEFAULT_SENSITIVITY) {
  const all = systems || [];
  const rising = all.filter((s) => classify(s, sens) === "rising").sort((a, b) => deltaOf(b) - deltaOf(a));
  const busiest = [...all].filter((s) => s.last != null).sort((a, b) => b.last - a.last)[0] ?? null;
  const pvp = all.filter((s) => (s.ship || 0) + (s.pod || 0) > 0);
  return {
    total: all.length,
    rising: rising.length,
    risingIds: rising.map((s) => s.id),
    top: rising[0] ?? null,
    busiest,
    busiestState: busiest ? classify(busiest, sens) : null,
    pvpSystems: pvp.length,
    ships: pvp.reduce((n, s) => n + (s.ship || 0), 0),
    pods: pvp.reduce((n, s) => n + (s.pod || 0), 0),
  };
}

/** Rising systems counted per jump distance, for the phone's strip. */
export function risingByDistance(systems, radius, sens = DEFAULT_SENSITIVITY) {
  const out = [];
  for (let d = 1; d <= radius; d++) {
    const ring = (systems || []).filter((s) => s.jumps === d);
    out.push({ d, n: ring.filter((s) => classify(s, sens) === "rising").length, all: ring.length });
  }
  return out;
}

/** Home → `id`, as system rows, by walking `parent`. [] when unreachable. */
export function routeTo(systems, id) {
  const byId = new Map((systems || []).map((s) => [s.id, s]));
  const out = [];
  const seen = new Set();
  for (let cur = byId.get(id); cur; cur = cur.parent == null ? null : byId.get(cur.parent)) {
    if (seen.has(cur.id)) return []; // a corrupt parent chain must not loop
    seen.add(cur.id);
    out.unshift(cur);
  }
  return out[0]?.jumps === 0 ? out : [];
}

/**
 * Section 05: every system in range where ships or pods died this hour —
 * nearest first around a pilot; in a region view, which has no "nearest",
 * the most deaths first.
 */
export function hostileRows(systems, selectedId) {
  const onRoute = new Set(selectedId != null ? routeTo(systems, selectedId).map((s) => s.id) : []);
  const deaths = (s) => (s.ship || 0) + (s.pod || 0);
  return (systems || [])
    .filter((s) => deaths(s) > 0)
    .map((s) => ({ ...s, onRoute: onRoute.has(s.id) && s.id !== selectedId }))
    .sort((a, b) => (a.jumps == null || b.jumps == null ? deaths(b) - deaths(a) : 0) || nearerFirst(a, b));
}

// ── Radar ────────────────────────────────────────────────────────────────────

/**
 * A radial tree: home in the middle, ring N = N jumps, each system placed in
 * the angular share its subtree's leaves earn. Positions are by JUMPS, not by
 * the in-game map — two regions' coordinate boxes don't compose (see
 * killboardMap.js), so geography would be invented. Returns Map id → { x, y }.
 */
export function layoutRadar(systems, { size = 360, radius = 5, pad = 24 } = {}) {
  const pos = new Map();
  const home = (systems || []).find((s) => s.jumps === 0);
  if (!home) return pos;
  const children = new Map();
  for (const s of systems) {
    if (s.parent == null) continue;
    if (!children.has(s.parent)) children.set(s.parent, []);
    children.get(s.parent).push(s.id);
  }
  for (const list of children.values()) list.sort((a, b) => a - b);
  const leafMemo = new Map();
  const leaves = (id) => {
    if (leafMemo.has(id)) return leafMemo.get(id);
    const kids = children.get(id);
    const n = kids?.length ? kids.reduce((t, c) => t + leaves(c), 0) : 1;
    leafMemo.set(id, n);
    return n;
  };
  const byId = new Map(systems.map((s) => [s.id, s]));
  const c = size / 2;
  const step = (size / 2 - pad) / Math.max(1, radius);
  const place = (id, a0, a1) => {
    const s = byId.get(id);
    const a = (a0 + a1) / 2 - Math.PI / 2;
    const r = (s?.jumps ?? 0) * step;
    pos.set(id, { x: c + r * Math.cos(a), y: c + r * Math.sin(a) });
    let at = a0;
    const total = leaves(id);
    for (const k of children.get(id) || []) {
      const span = ((a1 - a0) * leaves(k)) / total;
      place(k, at, at + span);
      at += span;
    }
  };
  place(home.id, -Math.PI, Math.PI);
  return pos;
}

/**
 * Dot radius for a last-hour NPC count, against the busiest in range. The
 * region map passes a smaller range: it draws up to 189 systems in the space
 * the radar gives a few dozen.
 */
export function dotRadius(last, maxLast, { min = 3, span = 11 } = {}) {
  if (!(maxLast > 0) || last == null) return min;
  return min + Math.sqrt(Math.max(0, last) / maxLast) * span;
}

/**
 * The region map's positions: the bundled region-local coordinates (the Map
 * tab's, north up), scaled uniformly to `width` and at most `maxHeight`, and
 * centred. A system without coordinates is left out — the list still has it.
 * Returns { pos: Map id → { x, y }, width, height }.
 */
export function layoutRegionMap(systems, { width = 372, maxHeight = 440, pad = 18 } = {}) {
  const placed = (systems || []).filter((s) => Number.isFinite(s.x) && Number.isFinite(s.y));
  const pos = new Map();
  if (!placed.length) return { pos, width, height: 2 * pad };
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of placed) {
    minX = Math.min(minX, s.x); maxX = Math.max(maxX, s.x);
    minY = Math.min(minY, s.y); maxY = Math.max(maxY, s.y);
  }
  // A zero extent (one system, or a region laid out in a line) scales by the
  // other axis alone and is centred on this one — never divided by.
  const w = maxX - minX;
  const h = maxY - minY;
  const sx = w > 0 ? (width - 2 * pad) / w : Infinity;
  const sy = h > 0 ? (maxHeight - 2 * pad) / h : Infinity;
  const fit = Math.min(sx, sy);
  const scale = Number.isFinite(fit) ? fit : 1;
  const height = Math.round(Math.min(maxHeight, h * scale + 2 * pad));
  const offX = (width - w * scale) / 2;
  const offY = (height - h * scale) / 2;
  for (const s of placed) pos.set(s.id, { x: offX + (s.x - minX) * scale, y: offY + (s.y - minY) * scale });
  return { pos, width, height };
}

/**
 * Greedy, collision-free label placement (the idea behind mapOverlays.js's
 * placeLabels): each name tries right, left, below, above; a spot that hits a
 * dot, a placed label, a reserved box or the frame is skipped, and a name with
 * no free spot is left out — it is in the table, never drawn over something.
 *   wanted   [{ id, name, x, y, r }] in priority order
 *   obstacles [[x0,y0,x1,y1]] — every dot (and anything else) to avoid
 * The frame is `size` square (the radar), or `width` × `height` (the region map).
 * Returns Map id → { x, y, anchor }.
 */
export function placeRadarLabels(wanted, obstacles, { size = 360, width = size, height = size, charW = 6.1, h = 11, gap = 5 } = {}) {
  const boxes = [...obstacles];
  const hits = (b) => b[0] < 2 || b[2] > width - 2 || b[1] < 2 || b[3] > height - 2
    || boxes.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]);
  const out = new Map();
  for (const w of wanted) {
    const width = w.name.length * charW;
    const off = w.r + gap;
    const cands = [
      ["start", w.x + off, w.y + 3.5],
      ["end", w.x - off, w.y + 3.5],
      ["middle", w.x, w.y + off + h - 1],
      ["middle", w.x, w.y - off - 3],
    ];
    const box = ([a, x, y]) => (a === "start" ? [x, y - h + 2, x + width, y + 2]
      : a === "end" ? [x - width, y - h + 2, x, y + 2]
        : [x - width / 2, y - h + 2, x + width / 2, y + 2]);
    const pick = cands.find((c) => !hits(box(c)));
    if (!pick) continue;
    boxes.push(box(pick));
    out.set(w.id, { anchor: pick[0], x: pick[1], y: pick[2] });
  }
  return out;
}

// ── Alerts ───────────────────────────────────────────────────────────────────

/**
 * Which rising systems an alert should name. Fires only for an hour NEWER than
 * the one on screen when alerts were switched on (`baselineHour`) — turning
 * alerts on, loading the page, or jumping into a busy area must not ring — and
 * never twice for the same system in the same hour (`alerted`, a Set of
 * "<hour>|<id>").
 */
export function alertsFor({ hour, baselineHour, risingIds, alerted }) {
  if (!hour || !baselineHour || hour <= baselineHour) return [];
  return (risingIds || []).filter((id) => !alerted.has(`${hour}|${id}`));
}

/**
 * One step of the alert state machine, pure so the rules are testable.
 *   state   — { baselineHour, context } or null (alerts just switched on)
 *   context — what the reading is OF: home, radius, sensitivity. When it
 *             changes, the reading is of somewhere else, and its risers are
 *             new to the pilot only because they moved — so the baseline
 *             re-arms on the hour now on screen instead of ringing.
 * Returns { ids, state }: the systems to ring for and the next state.
 */
export function planAlerts({ hour, context, risingIds, state, alerted }) {
  if (!hour) return { ids: [], state };
  if (!state || state.context !== context) return { ids: [], state: { baselineHour: hour, context } };
  return { ids: alertsFor({ hour, baselineHour: state.baselineHour, risingIds, alerted }), state };
}

export const ALERT_MODES = ["off", "sound", "desktop", "both"];
export function normalizeAlertMode(v) {
  return ALERT_MODES.includes(v) ? v : "off";
}

// ── Refetch timing ───────────────────────────────────────────────────────────

const MIN = 60_000;
/**
 * How long until the next background refetch.
 *   • after a failure: back off 15s, 30s, 1m … capped at 5m
 *   • the data looks stuck (isDataStale — the job is behind): every 15m; the
 *     page already says so, and polling harder won't make it land
 *   • while EVE's newest hour is still missing its kills: every 2m — or 5m
 *     once the kills are late (killsStalled: past their expected moment, or
 *     more than an hour behind the traffic — not the usual few minutes)
 *   • otherwise: shortly after ESI's next hour is due (nextExpected + 6m, i.e.
 *     past the cron tick that reads it), never sooner than 30s, never later
 *     than 15m — and once that moment has passed with no new hour (ESI late,
 *     downtime), every 5m, the cron's own cadence, rather than every 30s
 */
export function nextFetchDelay({ hours, nowMs = Date.now(), failures = 0 } = {}) {
  if (failures > 0) return Math.min(5 * MIN, 15_000 * 2 ** (failures - 1));
  if (isDataStale(hours, nowMs)) return 15 * MIN;
  if (hours?.waitingOnKills) return killsStalled(hours, nowMs) ? 5 * MIN : 2 * MIN;
  const next = hours?.nextExpected ? Date.parse(hours.nextExpected) : NaN;
  if (Number.isFinite(next)) {
    const due = next + 6 * MIN - nowMs;
    if (due <= 0) return 5 * MIN;
    return Math.max(30_000, Math.min(15 * MIN, due));
  }
  return 5 * MIN;
}

/**
 * Is the kills feed late enough that "a few minutes" is untrue? Either it is
 * more than an hour behind the traffic, or ESI's moment for the next kills
 * hour (`nextExpected`) is more than one cron tick past. The lag alone is a
 * whole number of hours, so a one-hour lag never tripped it and the page
 * polled every two minutes for up to an hour (2026-10-27 review).
 */
export function killsStalled(hours, nowMs = Date.now()) {
  if (!hours?.waitingOnKills) return false;
  const lag = Date.parse(hours.newestTraffic) - Date.parse(hours.last);
  if (Number.isFinite(lag) && lag > 60 * MIN) return true;
  const next = hours.nextExpected ? Date.parse(hours.nextExpected) : NaN;
  return Number.isFinite(next) && nowMs > next + 6 * MIN;
}

/** Is the newest kills reading old enough that the background job looks behind? */
export function isDataStale(hours, nowMs = Date.now()) {
  const last = hours?.last ? Date.parse(hours.last) : NaN;
  // A complete hour is published ~10 min after it ends and read within a
  // tick; 2.5h since the hour's start means a whole hour has gone missing.
  return Number.isFinite(last) && nowMs - last > 150 * MIN;
}

// ── Views: near me, or a whole region (0.116.0) ─────────────────────────────

// The region view is the default (leadership's call, 0.116.0): it needs no
// tracking and no typed system, so it works the moment the page opens.
export const HUNTER_VIEWS = ["region", "near"];
export function normalizeView(v) {
  return v === "near" ? "near" : "region";
}

/**
 * Which view a visit opens in. A link decides when it says: `view=region` or a
 * `reg` is the region view, `view=near` or a `sys` is somebody showing you a
 * place near them. With neither, the view this browser used last — and, the
 * first time, the region view.
 */
export function initialView({ view, reg, sys, saved } = {}) {
  if (view === "region" || reg) return "region";
  if (view === "near" || sys) return "near";
  return normalizeView(saved);
}

/**
 * Which region the region view opens on when no link names one: the region
 * chosen last, else the system last hunted from in Near me (the endpoint
 * resolves a system to its region, with that system picked), else none — the
 * picker. Names only; the server decides what they mean, and a name it doesn't
 * know (a wormhole system saved before 0.116.0) lands back on the picker.
 * → { name, guessed } — `guessed` when it came from Near me's system alone, so
 * the system on screen wins over it when the pilot switches views.
 */
export function initialRegion({ reg, savedRegion, savedHome } = {}) {
  const chosen = String(reg || savedRegion || "").trim();
  if (chosen) return { name: chosen, guessed: false };
  const home = String(savedHome || "").trim();
  return { name: home, guessed: !!home };
}

/**
 * The region a switch to the region view opens on: the one asked for (a
 * Closer look link) — no longer a guess — else the one already chosen, else
 * the region of the system on screen; a region only guessed from last visit's
 * system yields to the system on screen. `onScreen` is the Near me payload's
 * home region, null for a wormhole/gateless reply (no region to open).
 * → { name, guessed } — `name` "" means the picker.
 */
export function regionForSwitch({ asked = null, current = "", guessed = false, onScreen = null } = {}) {
  if (asked) return { name: asked, guessed: false };
  if (onScreen && (guessed || !current)) return { name: onScreen, guessed };
  return { name: current || "", guessed };
}

/** Is this payload the region view's? (The radius view says "radius", or — before 0.116.0 — nothing.) */
export function isRegionData(data) {
  return data?.scope === "region";
}

/**
 * How a section names the area it covers: "within 5 jumps" around a pilot,
 * "in Fountain" for a region. `kind` is "radius" | "region".
 */
export function areaOf(data) {
  if (isRegionData(data)) {
    const name = data.region?.name ?? "the region";
    return { kind: "region", name, phrase: `in ${name}` };
  }
  return { kind: "radius", name: data?.home?.name ?? null, phrase: `within ${data?.radius ?? "—"} jumps` };
}

/**
 * Where a system is, in the view's own terms: "3 jumps from you" / "you are
 * here" around a pilot; its constellation in a region (a region view has no
 * "you" to count from).
 */
export function placeText(sys) {
  if (sys?.jumps == null) return sys?.constellation ? `${sys.constellation} constellation` : sys?.region ?? "—";
  if (sys.jumps === 0) return "you are here";
  return `${sys.jumps} jump${sys.jumps === 1 ? "" : "s"} from you`;
}

/** A short "where" for a list cell or an alert line: "3j", or the constellation. */
export function placeShort(sys) {
  if (sys?.jumps == null) return sys?.constellation ?? "—";
  return `${sys.jumps}j`;
}

// The region picker's groups, in the order they're offered.
export const REGION_SPACES = [
  { key: "null", label: "Null-sec" },
  { key: "empire", label: "High & low-sec" },
  { key: "pochven", label: "Pochven" },
];
/** Regions grouped for the picker: [{ key, label, regions }], empty groups dropped. */
export function groupRegions(regions) {
  return REGION_SPACES
    .map((g) => ({ ...g, regions: (regions || []).filter((r) => (r.space ?? "empire") === g.key) }))
    .filter((g) => g.regions.length);
}

// ── Preferences (per browser) ────────────────────────────────────────────────

const PREF_PREFIX = "conduit:hunter:";
export function readPref(key, fallback) {
  try {
    const v = globalThis.localStorage?.getItem(PREF_PREFIX + key);
    return v == null ? fallback : JSON.parse(v);
  } catch {
    return fallback;
  }
}
export function writePref(key, value) {
  try { globalThis.localStorage?.setItem(PREF_PREFIX + key, JSON.stringify(value)); } catch { /* private mode */ }
}

export const HUNTER_TRACKING_KEY = `${PREF_PREFIX}tracking`;
export const MAX_RADIUS = 8;
export const DEFAULT_RADIUS = 5;
export function clampRadius(v) {
  const n = parseInt(v ?? "", 10);
  if (!Number.isFinite(n)) return DEFAULT_RADIUS;
  return Math.max(1, Math.min(MAX_RADIUS, n));
}
export function clampMinNpc(v) {
  const n = parseInt(v ?? "", 10);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(100000, n);
}
