// The Route Planner's search (0.151.0) — React-free and unit-tested
// (gateRoute.test.js).
//
// A gate route for ships without a jump drive — a PvP fleet, a cruiser roam, a
// hauler in a blockade runner — that may cut through EVE-Scout's live Thera and
// Turnur wormholes. It runs in the browser on the Jump Planner's bundled
// universe (jumpUniverse.js → jumpRoute.js's buildUniverse: every k-space
// system and stargate) with one extra node for Thera, which has no gates.
//
// The graph:
//   - every stargate, both ways, never THROUGH Zarzakh (`gateLocked`: a pilot
//     who gates in is locked to the gate they came by — the Jump Planner's rule);
//   - one edge per usable wormhole: the hub (Thera, or Turnur — a k-space
//     system with gates of its own) to the k-space system on the far side.
//     J-space exits are dropped: a fleet route through a C3 is not a route.
//
// A wormhole counts as one jump, like a gate. "Usable" is the fleet's call:
// big enough for the fleet's largest hull (`minSize` — an unknown size fails
// any filter above the smallest step, the Thera watch's rule: "we couldn't
// tell" is not a yes) and alive for at least `minHours`. EVE-Scout does not
// report a hole's remaining mass, which the page says next to the result.
//
// The search is Dijkstra over ~5,500 nodes with small integer-ish weights, a
// few milliseconds. Ties go to fewer wormholes (a gate is the same jump with
// nothing to scan and nothing to collapse) — `WH_TIE`. "Prefer safer" makes
// entering a low/null system (or Thera) cost `SAFER_PENALTY` extra, EVE's own
// autopilot setting: as few insecure systems as possible, then fewest jumps.

import { secBand } from "./hunterLogic.js";

export const THERA_ID = 31000005;
export const TURNUR_ID = 30002086;
export const THERA_SYSTEM = Object.freeze({ id: THERA_ID, name: "Thera", sec: -1, region: "G-R00031" });

// Hole sizes, smallest first — the server's SHIP_SIZES (thera/_match.js and
// theraLogic.js) with what a member actually flies through each.
export const SIZE_CHOICES = [
  { value: "frigate", label: "Frigates & destroyers" },
  { value: "medium", label: "Up to battlecruisers" },
  { value: "large", label: "Up to battleships" },
  { value: "xlarge", label: "Freighters (XL holes)" },
];
export const SIZE_LABELS = { frigate: "S", medium: "M", large: "L", xlarge: "XL" };
export const DEFAULT_SIZE = "medium";

// Holes about to collapse aren't worth planning around: by the time a fleet
// forms up and flies there, they may be gone.
export const HOURS_CHOICES = [0.5, 1, 2, 4, 8];
export const DEFAULT_MIN_HOURS = 1;

// Seconds a jump takes, gate or hole, align and warp included. A fleet moves
// at its slowest member's pace, so the choice is the fleet's, not ours.
export const PACE_CHOICES = [
  { value: 30, label: "Fast (~30 s / jump)" },
  { value: 60, label: "Cruisers (~1 min / jump)" },
  { value: 90, label: "Battleships (~1.5 min / jump)" },
];
export const DEFAULT_PACE = 60;

// A hole is "tight" when the fleet would reach it with less than this left.
export const TIGHT_MARGIN_H = 0.5;

export const MAX_AVOID = 50;

export const WH_TIE = 1e-3;
export const SAFER_PENALTY = 1000;

const SIZES = ["frigate", "medium", "large", "xlarge"];
const SIZE_ALIASES = { small: "frigate", frigate: "frigate", medium: "medium", large: "large", xl: "xlarge", xlarge: "xlarge", capital: "xlarge", freighter: "xlarge" };

/** The size ladder's step for an upstream size, or null when unknown. */
export function sizeRank(size) {
  const s = SIZE_ALIASES[String(size ?? "").trim().toLowerCase()];
  return s ? SIZES.indexOf(s) : null;
}

export function normalizeSize(v) {
  return SIZES.includes(v) ? v : DEFAULT_SIZE;
}

export function normalizeHours(v) {
  const n = Number(v);
  return HOURS_CHOICES.includes(n) ? n : DEFAULT_MIN_HOURS;
}

export function normalizePace(v) {
  const n = Number(v);
  return PACE_CHOICES.some((p) => p.value === n) ? n : DEFAULT_PACE;
}

/** Does this hole let the fleet through? The smallest step passes every hole. */
export function sizeFits(holeSize, minSize) {
  const want = SIZES.indexOf(minSize);
  if (want <= 0) return true;
  const got = sizeRank(holeSize);
  return got != null && got >= want;
}

/** Hours a hole has left from its `expiresAt` (the snapshot's hoursLeft as a fallback), or null. */
export function holeHoursLeft(sig, nowMs = Date.now()) {
  const t = Date.parse(sig?.expiresAt ?? "");
  if (Number.isFinite(t)) return Math.max(0, (t - nowMs) / 3_600_000);
  const h = Number(sig?.hoursLeft);
  return sig?.hoursLeft != null && Number.isFinite(h) ? Math.max(0, h) : null;
}

/**
 * The live connections a fleet can use, as graph edges. `u` is the universe;
 * Thera is node `u.n`.
 * → { edges: [{ a, b, sig }], skipped: { size, hours, jspace } }
 * A hub ↔ system pair reported twice (two signatures for one pair) keeps the
 * longer-lived hole.
 */
export function usableHoles(u, signatures, { minSize = DEFAULT_SIZE, minHours = DEFAULT_MIN_HOURS, nowMs = Date.now() } = {}) {
  const skipped = { size: 0, hours: 0, jspace: 0 };
  const best = new Map();
  for (const s of signatures ?? []) {
    if (!s) continue;
    const hubId = Number(s.hubSystemId) || (s.hub === "turnur" ? TURNUR_ID : s.hub === "thera" ? THERA_ID : null);
    const a = hubId === THERA_ID ? u.n : u.index.get(hubId);
    const b = u.index.get(Number(s.systemId));
    if (a == null || b == null || a === b) {
      skipped.jspace++;
      continue;
    }
    const hours = holeHoursLeft(s, nowMs);
    if (hours == null || hours < minHours) {
      skipped.hours++;
      continue;
    }
    if (!sizeFits(s.shipSize, minSize)) {
      skipped.size++;
      continue;
    }
    const key = `${a}:${b}`;
    const prev = best.get(key);
    if (!prev || hours > prev.hours) best.set(key, { a, b, hours, sig: s });
  }
  const edges = [...best.values()].map(({ a, b, hours, sig }) => ({ a, b, hours, sig }));
  return { edges, skipped };
}

/** Is node `i` high-sec? Thera (node u.n) is not. */
function secure(u, i) {
  return i < u.n && u.sec[i] >= 0.45;
}

/**
 * The cheapest route from `from` to `to` (universe indices) over gates plus
 * `edges`. `avoid` is a Set of indices never entered (the two ends excepted).
 * → { path: [node], links: [null | edge] } — links[k] is how path[k] was
 *   reached: null for a gate, the edge for a wormhole — or null for no route.
 */
export function searchRoute(u, from, to, { edges = [], avoid = null, safer = false } = {}) {
  if (from == null || to == null || from < 0 || to < 0 || !u.gateOff) return null;
  if (from === to) return { path: [from], links: [null] };
  const N = u.n + 1;
  const wh = new Map();
  const addWh = (x, y, e) => {
    if (!wh.has(x)) wh.set(x, []);
    wh.get(x).push({ to: y, e });
  };
  for (const e of edges) {
    addWh(e.a, e.b, e);
    addWh(e.b, e.a, e);
  }
  const dist = new Float64Array(N).fill(Infinity);
  const prev = new Int32Array(N).fill(-1);
  const via = new Array(N).fill(null);
  const done = new Uint8Array(N);
  const heap = new MinHeap();
  dist[from] = 0;
  heap.push(0, from);
  const enterCost = (t) => (safer && !secure(u, t) ? SAFER_PENALTY : 0);
  const relax = (s, t, w, e) => {
    if (done[t] || (avoid?.has(t) && t !== to)) return;
    const d = dist[s] + w + enterCost(t);
    if (d < dist[t]) {
      dist[t] = d;
      prev[t] = s;
      via[t] = e;
      heap.push(d, t);
    }
  };
  while (heap.size) {
    const [d, s] = heap.pop();
    if (done[s] || d > dist[s]) continue;
    done[s] = 1;
    if (s === to) break;
    if (s < u.n && !(s !== from && u.gateLocked[s])) {
      for (let k = u.gateOff[s]; k < u.gateOff[s + 1]; k++) relax(s, u.gateNbr[k], 1, null);
    }
    for (const { to: t, e } of wh.get(s) ?? []) relax(s, t, 1 + WH_TIE, e);
  }
  if (!Number.isFinite(dist[to])) return null;
  const path = [];
  const links = [];
  for (let s = to; s !== -1; s = prev[s]) {
    path.push(s);
    links.push(via[s]);
  }
  path.reverse();
  links.reverse();
  return { path, links };
}

/** One node as the page shows it. */
export function nodeSystem(u, i) {
  if (i === u.n) return { ...THERA_SYSTEM };
  return { id: u.ids[i], name: u.name[i], sec: u.sec[i], region: u.region[i] };
}

/**
 * A searched route as rows: one per system, with how it was reached. A
 * wormhole row carries the signature to scan for on the near side (`sigHere`
 * — the one in the system you're leaving) and what's known about the hole,
 * plus `tight` when, at `pace` seconds a jump, the fleet would arrive with
 * under TIGHT_MARGIN_H left on it.
 */
export function routeRows(u, found, { pace = DEFAULT_PACE, nowMs = Date.now() } = {}) {
  if (!found) return [];
  return found.path.map((node, k) => {
    const sys = nodeSystem(u, node);
    const e = found.links[k];
    if (!e) return { k, node, sys, how: k === 0 ? "start" : "gate" };
    const from = found.path[k - 1];
    // The signature in the system being left: the hub's side when leaving the hub.
    const leavingHub = from === e.a;
    const sigHere = leavingHub ? e.sig.hubSignature ?? null : e.sig.signature ?? null;
    const hours = holeHoursLeft(e.sig, nowMs);
    const arriveH = ((k - 1) * pace) / 3600;
    return {
      k, node, sys, how: "wh",
      hole: {
        sigHere,
        fromName: nodeSystem(u, from).name,
        sigThere: leavingHub ? e.sig.signature ?? null : e.sig.hubSignature ?? null,
        size: e.sig.shipSize ?? null,
        type: e.sig.whType ?? null,
        hours,
        tight: hours != null && hours - arriveH < TIGHT_MARGIN_H,
        hub: e.sig.hub ?? null,
      },
    };
  });
}

/** Jumps, wormholes, and the insecure systems a route enters (start excluded). */
export function routeStats(u, found) {
  if (!found) return null;
  let holes = 0;
  let insecure = 0;
  for (let k = 1; k < found.path.length; k++) {
    if (found.links[k]) holes++;
    if (!secure(u, found.path[k])) insecure++;
  }
  return { jumps: found.path.length - 1, holes, insecure };
}

/**
 * The whole plan for the page: the gate-only route, the best route with the
 * usable holes, and the best through each hub alone.
 * opts: { from, to (names), signatures, minSize, minHours, avoid: [names],
 *         safer, pace, nowMs }
 * `signatures: null` means the hole list wasn't read (failed, or still
 * loading): the plan is gates only and `saved` is null — "not checked",
 * never "no hole beats the gates".
 * → { error } | { from, to, holes: { usable, skipped }, gates, best, hubs:
 *     { thera, turnur }, saved, savedMin, avoidUnknown: [names] }
 *   each route: { rows, stats } | null
 */
export function planGateRoute(u, opts) {
  const { from, to, signatures = null, minSize = DEFAULT_SIZE, minHours = DEFAULT_MIN_HOURS, avoid = [], safer = false, pace = DEFAULT_PACE, nowMs = Date.now() } = opts ?? {};
  const fromName = String(from ?? "").trim();
  const toName = String(to ?? "").trim();
  if (!fromName || !toName) return { error: null, empty: true };
  const a = u.byName.get(fromName.toLowerCase()) ?? (fromName.toLowerCase() === "thera" ? u.n : -1);
  const b = u.byName.get(toName.toLowerCase()) ?? (toName.toLowerCase() === "thera" ? u.n : -1);
  if (a < 0) return { error: `“${fromName}” isn't a k-space system we know.` };
  if (b < 0) return { error: `“${toName}” isn't a k-space system we know.` };
  if (a === b) return { error: "From and To are the same system." };

  const avoidSet = new Set();
  const avoidUnknown = [];
  for (const n of avoid) {
    const i = u.byName.get(String(n).trim().toLowerCase());
    if (i == null) avoidUnknown.push(n);
    else if (i !== a && i !== b) avoidSet.add(i);
  }
  const holesKnown = Array.isArray(signatures);
  const holes = usableHoles(u, holesKnown ? signatures : [], { minSize, minHours, nowMs });
  const run = (edges) => {
    const found = searchRoute(u, a, b, { edges, avoid: avoidSet, safer });
    return found ? { rows: routeRows(u, found, { pace, nowMs }), stats: routeStats(u, found) } : null;
  };
  const theraNode = u.n;
  const turnur = u.index.get(TURNUR_ID);
  const gates = run([]);
  const best = holes.edges.length ? run(holes.edges) : gates;
  const hubOnly = (hub) => holes.edges.filter((e) => e.a === hub || e.b === hub);
  const theraEdges = hubOnly(theraNode);
  const turnurEdges = turnur == null ? [] : hubOnly(turnur);
  const hubs = {
    thera: theraEdges.length ? run(theraEdges) : null,
    turnur: turnurEdges.length ? run(turnurEdges) : null,
  };
  // Negative under "prefer high-sec": a longer route that enters fewer
  // low/null systems. The page says so rather than calling it a saving.
  const saved = holesKnown && gates && best ? gates.stats.jumps - best.stats.jumps : null;
  return {
    from: nodeSystem(u, a),
    to: nodeSystem(u, b),
    holesKnown,
    holes: holesKnown ? { usable: holes.edges.length, skipped: holes.skipped } : null,
    gates,
    best,
    hubs,
    saved,
    savedMin: saved == null || saved < 0 ? null : (saved * pace) / 60,
    avoidUnknown,
  };
}

/**
 * A route as text for a fleet ping: a headline, then one line per system, a
 * wormhole line naming the signature to scan in the system before it.
 */
export function routeText(route) {
  if (!route?.rows?.length) return "";
  const rows = route.rows;
  const head = `${rows[0].sys.name} → ${rows[rows.length - 1].sys.name}: ${plural(route.stats.jumps, "jump")}${route.stats.holes ? `, ${plural(route.stats.holes, "wormhole")}` : ""}`;
  const lines = rows.map((r) => {
    const name = `${r.k}. ${r.sys.name} (${Number(r.sys.sec).toFixed(1)})`;
    if (r.how !== "wh") return name;
    const h = r.hole;
    const size = h.size ? `, ${SIZE_LABELS[h.size] ?? h.size}` : "";
    const left = h.hours == null ? "" : `, ${h.hours < 1 ? `${Math.round(h.hours * 60)}m` : `${h.hours.toFixed(1)}h`} left`;
    return `${name} ← wormhole${h.sigHere ? ` ${h.sigHere}` : ""} in ${rows[r.k - 1].sys.name}${size}${left}`;
  });
  return [head, ...lines].join("\n");
}

/** A short verdict for the summary line. */
export function verdict(plan) {
  if (!plan || plan.error || plan.empty) return null;
  if (!plan.best) return { tone: "bad", text: "No route — the avoid list or a gateless region cuts it off." };
  if (!plan.holesKnown) return { tone: "flat", text: "Gates only — the wormhole list isn't loaded, so no shortcut was checked." };
  if (!plan.gates) {
    return { tone: "good", text: `Only reachable through a wormhole: ${plural(plan.best.stats.jumps, "jump")}.` };
  }
  if (plan.best.stats.holes && plan.saved < 0) {
    const fewer = plan.gates.stats.insecure - plan.best.stats.insecure;
    return { tone: "flat", text: `Wormholes keep you in high-sec longer: ${plural(fewer, "fewer low/null system")}, for ${plural(-plan.saved, "more jump")} (${plan.gates.stats.jumps} → ${plan.best.stats.jumps}).` };
  }
  if (!plan.best.stats.holes || !plan.saved) return { tone: "flat", text: "No live wormhole beats the gates — fly the gate route." };
  return { tone: "good", text: `Wormholes save ${plural(plan.saved, "jump")} (${plan.gates.stats.jumps} → ${plan.best.stats.jumps}).` };
}

export function plural(n, word) {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** "45m", "1h 05m" — minutes, rounded to the minute. */
export function fmtDuration(min) {
  if (min == null || !Number.isFinite(min)) return "—";
  const m = Math.max(0, Math.round(min));
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

/** The band a system sits in, Thera included. */
export function bandOf(sys) {
  if (sys?.id === THERA_ID) return "wormhole";
  return secBand(sys?.sec);
}

// A binary min-heap of [priority, value] — the Dijkstra queue.
class MinHeap {
  constructor() {
    this.p = [];
    this.v = [];
  }
  get size() {
    return this.p.length;
  }
  push(p, v) {
    const P = this.p;
    const V = this.v;
    let i = P.length;
    P.push(p);
    V.push(v);
    while (i > 0) {
      const j = (i - 1) >> 1;
      if (P[j] <= p) break;
      P[i] = P[j];
      V[i] = V[j];
      i = j;
    }
    P[i] = p;
    V[i] = v;
  }
  pop() {
    const P = this.p;
    const V = this.v;
    const top = [P[0], V[0]];
    const lp = P.pop();
    const lv = V.pop();
    if (P.length) {
      let i = 0;
      const n = P.length;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && P[c + 1] < P[c]) c++;
        if (P[c] >= lp) break;
        P[i] = P[c];
        V[i] = V[c];
        i = c;
      }
      P[i] = lp;
      V[i] = lv;
    }
    return top;
  }
}
