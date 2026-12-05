// The Jump Planner's route search (0.118.0) — React-free and unit-tested.
//
// Runs in the browser on purpose: a 10 LY neighbourhood holds ~500 systems, so
// a search over the ~4,000 places a cyno can be lit is millions of distance
// checks — far past a Worker's ~10 ms of CPU. Here it is a few milliseconds,
// and changing a skill, avoiding a system or pinning a stop re-plans with no
// request at all.
//
// The search, per leg (From → To):
//   1. A level-by-level BFS from From, over allowed midpoints, finds N — the
//      fewest jumps — and every system's distance-in-jumps from From (dS).
//      A BFS from To gives dE. Both stop at depth N.
//   2. The best route is a DP over the layers {x : dS(x) = k, dE(x) = N − k}:
//      exactly the systems that sit on SOME shortest route. Its cost is
//      lexicographic — midpoints that aren't the corp's cyno spots (when
//      preferred), then risk (jumpLogic's stopRisk), then light years — and a
//      lexicographic order on summed vectors is compatible with addition, so
//      the DP is exact.
//   3. A stop's alternatives are every allowed system in range of BOTH its
//      neighbours on the chosen route — each swap keeps the jump count.
//   4. The quieter routes (0.120.0, `quietestByLength` / `quieterTrips`) are
//      the quietest way with N, N + 1, … N + MAX_EXTRA_JUMPS jumps, to one end
//      or — for a high-sec destination — to any landing, each landing
//      carrying what its gates in cost. They replaced a +1-only search that
//      could never offer a two- or three-jump detour around a camp, and never
//      weighed the landing at all.
//
// Allowed midpoints are decided by the caller (`allowedMid`): by default NPC
// stations or the corp's cyno spots, always somewhere a cyno can be lit, and
// never an avoided system. The destination only needs a cyno.

import { cynoLegal, isHighsecEnd, inRange, lyBetween, compareRisk, stopRisk } from "./jumpLogic.js";

const MAX_JUMPS = 60;

// Systems a gate route may never pass through: Zarzakh. A pilot who gates in
// is locked to the gate they arrived by, so it is no way through — though
// EVE's own route API routes through it (Huola → Eruka is 27 jumps there,
// 28 here).
export const GATE_LOCKED = new Set([30100000]);

/** jumpUniverse.js's tables → arrays the search can run over. */
export function buildUniverse({ SYSTEMS, REGIONS, STATIONS, GATES = [], GATE_BASE = 30000000 }) {
  const ids = Object.keys(SYSTEMS).map(Number).sort((a, b) => a - b);
  const n = ids.length;
  const u = {
    n,
    ids: new Int32Array(ids),
    x: new Float64Array(n),
    y: new Float64Array(n),
    z: new Float64Array(n),
    sec: new Float64Array(n),
    name: new Array(n),
    region: new Array(n),
    stations: new Array(n),
    cyno: new Uint8Array(n),
    // High-sec k-space a jump freighter may gate through (isHighsecEnd's rule).
    hs: new Uint8Array(n),
    index: new Map(),
    byName: new Map(),
    grid: null,
  };
  ids.forEach((id, i) => {
    const [name, sec, regionId, x, y, z] = SYSTEMS[id];
    u.x[i] = x;
    u.y[i] = y;
    u.z[i] = z;
    u.sec[i] = sec;
    u.name[i] = name;
    u.region[i] = REGIONS[regionId] ?? String(regionId);
    u.stations[i] = STATIONS[id] ?? [];
    u.index.set(id, i);
    u.byName.set(name.toLowerCase(), i);
    u.cyno[i] = cynoLegal({ id, sec, region: u.region[i] }) ? 1 : 0;
    u.hs[i] = isHighsecEnd({ id, sec, region: u.region[i] }) ? 1 : 0;
  });
  buildGates(u, GATES, GATE_BASE);
  return u;
}

/**
 * The stargates: `gateA`/`gateB` (each gate once, universe indices — what the
 * map draws) and `gateOff`/`gateNbr`, the same both ways as an adjacency list
 * (what `gateJumps` walks). A gate naming a system not in the universe is
 * dropped. `gateLocked` marks Zarzakh.
 */
function buildGates(u, GATES, base) {
  const a = [];
  const b = [];
  for (let k = 0; k + 1 < GATES.length; k += 2) {
    const ia = u.index.get(GATES[k] + base);
    const ib = u.index.get(GATES[k + 1] + base);
    if (ia == null || ib == null || ia === ib) continue;
    a.push(ia);
    b.push(ib);
  }
  u.gateA = Int32Array.from(a);
  u.gateB = Int32Array.from(b);
  const off = new Int32Array(u.n + 1);
  for (let k = 0; k < a.length; k++) {
    off[a[k] + 1]++;
    off[b[k] + 1]++;
  }
  for (let i = 0; i < u.n; i++) off[i + 1] += off[i];
  const at = off.slice(0, u.n);
  const nbr = new Int32Array(a.length * 2);
  for (let k = 0; k < a.length; k++) {
    nbr[at[a[k]]++] = b[k];
    nbr[at[b[k]]++] = a[k];
  }
  u.gateOff = off;
  u.gateNbr = nbr;
  u.gateLocked = new Uint8Array(u.n);
  for (const id of GATE_LOCKED) {
    const i = u.index.get(id);
    if (i != null) u.gateLocked[i] = 1;
  }
}

/**
 * Stargate jumps from a to b by the shortest gate route — what a scout or a
 * subcap escort would fly, and Dotlan's "(9 jumps)" — or null when no gate
 * route exists (the gateless Jove regions, Pochven, a universe built without
 * gates). Never through Zarzakh (`GATE_LOCKED`). A breadth-first search with
 * an early exit: ~5,500 systems at worst, well under a millisecond.
 */
export function gateJumps(u, a, b) {
  if (a == null || b == null || a < 0 || b < 0 || !u.gateOff) return null;
  if (a === b) return 0;
  const dist = new Int32Array(u.n).fill(-1);
  const queue = new Int32Array(u.n);
  let head = 0;
  let tail = 0;
  dist[a] = 0;
  queue[tail++] = a;
  while (head < tail) {
    const s = queue[head++];
    if (s !== a && u.gateLocked[s]) continue; // arrived in Zarzakh: no way on
    for (let k = u.gateOff[s]; k < u.gateOff[s + 1]; k++) {
      const t = u.gateNbr[k];
      if (dist[t] >= 0) continue;
      dist[t] = dist[s] + 1;
      if (t === b) return dist[t];
      queue[tail++] = t;
    }
  }
  return null;
}

// ── Finishing by gate (0.119.0) ──────────────────────────────────────────────

// How far a high-sec destination may be from the low-sec system the trip
// lands in. 20 since 0.120.0 (was 12): the gate stretch now stays in high-sec,
// which makes it longer — the members' own Huola → Jita run lands in Maila (10
// high-sec gates) or Eruka (17), and at 12 Eruka could never be offered.
export const MAX_GATE_IN = 20;

/**
 * Stargate distance to `dest` from every system within `maxDepth` gates, and
 * each one's next system toward it — a breadth-first search from `dest`. Never
 * through Zarzakh (`GATE_LOCKED`): it may be reached, but nothing is reached
 * through it, so no path in the tree passes it.
 *
 * opts (0.120.0):
 *   blocked     — a Set of systems the tree never enters: the pilot's avoid
 *                 list. Before 0.120.0 an avoided system was only kept from
 *                 being the LANDING, and the gates in walked straight through
 *                 it (avoiding Ahbazon landed in Vecamia and gated back
 *                 through Ahbazon).
 *   highsecOnly — pass only through high-sec (`u.hs`): a low or null-sec
 *                 system is reached as a leaf (a landing) and never gated
 *                 through. A jump freighter lands in low-sec because it must;
 *                 gating on through more low-sec is the risk the cyno was
 *                 meant to skip, and is where gate camps and Lancers wait.
 * → { dest, dist: Int16Array (−1 = beyond), parent: Int32Array (−1 = none) }
 */
export function gateTree(u, dest, { maxDepth = MAX_GATE_IN, blocked = null, highsecOnly = false } = {}) {
  const dist = new Int16Array(u.n).fill(-1);
  const parent = new Int32Array(u.n).fill(-1);
  if (dest == null || dest < 0 || !u.gateOff) return { dest, dist, parent };
  const queue = new Int32Array(u.n);
  let head = 0;
  let tail = 0;
  dist[dest] = 0;
  queue[tail++] = dest;
  while (head < tail) {
    const s = queue[head++];
    if (dist[s] >= maxDepth) continue;
    if (s !== dest && u.gateLocked[s]) continue;
    if (s !== dest && highsecOnly && !u.hs[s]) continue; // a landing, not a way through
    for (let k = u.gateOff[s]; k < u.gateOff[s + 1]; k++) {
      const t = u.gateNbr[k];
      if (dist[t] >= 0 || blocked?.has(t)) continue;
      dist[t] = dist[s] + 1;
      parent[t] = s;
      queue[tail++] = t;
    }
  }
  return { dest, dist, parent };
}

/** The gate path from `i` to the tree's destination, both ends included — or null. */
export function gatePathFrom(tree, i) {
  if (i == null || i < 0 || tree.dist[i] < 0) return null;
  const out = [i];
  let s = i;
  while (s !== tree.dest) {
    s = tree.parent[s];
    if (s < 0) return null;
    out.push(s);
  }
  return out;
}

/**
 * Jumps from `start` to every system it reaches, through allowed midpoints
 * only — the multi-target form of a leg's BFS. A target is labelled but only
 * expanded if it is also a midpoint. Stops `extra` levels past the first
 * target it reaches, so the caller can offer a landing one or two jumps
 * further that is fewer gates out.
 */
export function jumpsFrom(u, start, range, isMid, isTarget, { extra = 1, maxDepth = MAX_JUMPS } = {}) {
  const d = new Int16Array(u.n).fill(-1);
  d[start] = 0;
  let frontier = [start];
  let hit = -1;
  for (let depth = 0; depth < maxDepth && frontier.length; depth++) {
    if (hit >= 0 && depth >= hit + extra) break;
    const next = [];
    for (const a of frontier) {
      for (const b of neighbours(u, a, range)) {
        if (d[b] !== -1) continue;
        const target = isTarget(b);
        const mid = isMid(b);
        if (!target && !mid) continue;
        d[b] = depth + 1;
        if (target && hit < 0) hit = depth + 1;
        if (mid) next.push(b);
      }
    }
    frontier = next;
  }
  return d;
}

/**
 * Where a trip to a high-sec `dest` could land before gating in: every
 * low/null system (a cyno can be lit there) within MAX_GATE_IN gates of
 * `dest` by high-sec gates only, never through an avoided system, reachable
 * from `origin` by jumps. Ranked by fewest jumps, then a landing whose way in
 * had no Lancer sighting (`flagged`), then fewest gates, then the quietest
 * approach — the landing system and every system the gates pass through, the
 * destination left out since it is the same for all of them.
 * opts: { range, allowedMid(i), act(i) → activity, risk(i) → number|null,
 *         flagged(i) → boolean, avoided: Set, includeOrigin }
 * `risk` defaults to stopRisk(act(i)); the planner passes its own, which
 * weighs a Lancer sighting. `includeOrigin` lets the origin itself be the
 * landing (0 jumps) — for a trip whose last via already sits by the
 * destination.
 * → { tree, candidates, list }
 *   candidates — every possible landing, reachable by jumps or not (what the
 *                quieter-route search finishes at): [{ index, gates, path,
 *                approach, risk, kills24, killsLastHour, hot, flagged }]
 *   list       — the candidates the jumps reach, each with `jumps`, ranked.
 */
export function landingOptions(u, origin, dest, { range, allowedMid, act, risk = null, flagged = () => false, avoided = new Set(), includeOrigin = false }) {
  const tree = gateTree(u, dest, { blocked: avoided, highsecOnly: true });
  const isTarget = (i) => i !== dest && !!u.cyno[i] && tree.dist[i] > 0 && !avoided.has(i);
  const isMid = (i) => i !== origin && !!u.cyno[i] && allowedMid(i);
  const riskAt = risk ?? ((i) => stopRisk(act(i)));
  const candidates = [];
  for (let i = 0; i < u.n; i++) {
    if (!isTarget(i)) continue;
    const path = gatePathFrom(tree, i);
    if (!path) continue;
    const approach = path.slice(0, -1);
    let r = 0;
    let kills24 = 0;
    let killsLastHour = 0;
    let flag = false;
    for (const s of approach) {
      const a = act(s);
      const sr = riskAt(s);
      r = r == null || sr == null ? null : r + sr;
      kills24 = kills24 == null || a.kills24 == null ? null : kills24 + a.kills24;
      killsLastHour = killsLastHour == null || a.killsLastHour == null ? null : killsLastHour + a.killsLastHour;
      if (flagged(s)) flag = true;
    }
    candidates.push({ index: i, gates: tree.dist[i], path, approach, risk: r, kills24, killsLastHour, hot: (killsLastHour ?? 0) > 0, flagged: flag });
  }
  const d = jumpsFrom(u, origin, range, isMid, isTarget, { extra: 2 });
  const list = [];
  for (const c of candidates) {
    const jumps = c.index === origin ? (includeOrigin ? 0 : -1) : d[c.index];
    if (jumps < 0 || (jumps === 0 && !includeOrigin)) continue;
    list.push({ ...c, jumps });
  }
  list.sort(
    (a, b) =>
      a.jumps - b.jumps || Number(a.flagged) - Number(b.flagged) || a.gates - b.gates || compareRisk(a.risk, b.risk) || u.ids[a.index] - u.ids[b.index],
  );
  return { tree, candidates, list };
}

/**
 * One system as the page shows it. `stationsListed` is false in high-sec: the
 * generator keeps station names only below 0.5 (no cyno can be lit above), so
 * an empty list there means "not listed", never "no stations".
 */
export function systemAt(u, i) {
  if (i == null || i < 0) return null;
  return {
    id: u.ids[i], name: u.name[i], sec: u.sec[i], region: u.region[i],
    stations: u.stations[i], stationsListed: u.sec[i] < 0.5, cyno: !!u.cyno[i],
  };
}

export const indexOfName = (u, name) => u.byName.get(String(name ?? "").trim().toLowerCase()) ?? -1;
export const indexOfId = (u, id) => u.index.get(Number(id)) ?? -1;
/** A name → system ID lookup over `u`, for packing a share link (lib/shareLink.js). */
export const systemIdOf = (u) => (name) => {
  const i = indexOfName(u, name);
  return i < 0 ? null : u.ids[i];
};

/** Up to `limit` names for a type-ahead: prefix matches first, then the rest. */
export function searchNames(u, q, { limit = 8, filter = null } = {}) {
  const s = String(q ?? "").trim().toLowerCase();
  if (s.length < 2) return [];
  const pre = [];
  const sub = [];
  for (let i = 0; i < u.n; i++) {
    if (filter && !filter(i)) continue;
    const nm = u.name[i].toLowerCase();
    if (nm.startsWith(s)) pre.push(i);
    else if (nm.includes(s)) sub.push(i);
  }
  const by = (a, b) => u.name[a].localeCompare(u.name[b]);
  return [...pre.sort(by), ...sub.sort(by)].slice(0, limit).map((i) => u.name[i]);
}

/**
 * What a system box commits when the pilot leaves it (blur / Enter): the
 * system's own spelling when the text names one, else the text as typed — so
 * the plan can say "isn't a system we know" — or, for a box that adds to a
 * list and then clears (vias, avoid, spots), nothing at all: a half-typed name
 * must not be added to the list.
 */
export function fieldCommit(u, raw, { exactOnly = false } = {}) {
  const t = String(raw ?? "").trim();
  const i = indexOfName(u, t);
  if (i >= 0) return u.name[i];
  return exactOnly ? null : t;
}

/**
 * Whether a change event is a pick from the suggestions rather than typing.
 * A datalist pick arrives as "insertReplacementText" (or, in older browsers,
 * with no inputType); typing is "insertText". Committing on typing would commit
 * a shorter system name the moment it is spelled out, mid-way through a longer one.
 */
export const isPickEvent = (inputType) => !inputType || inputType === "insertReplacementText";

export const distance = (u, a, b) => lyBetween({ x: u.x[a], y: u.y[a], z: u.z[a] }, { x: u.x[b], y: u.y[b], z: u.z[b] });

// ── Neighbours ───────────────────────────────────────────────────────────────

const cellKey = (cx, cy, cz) => ((cx + 512) * 1024 + (cy + 512)) * 1024 + (cz + 512);

/** Cyno-legal systems bucketed by a grid with cell = range, built once per range. */
function gridFor(u, range) {
  if (u.grid?.range === range) return u.grid;
  const cells = new Map();
  for (let i = 0; i < u.n; i++) {
    if (!u.cyno[i]) continue;
    const k = cellKey(Math.floor(u.x[i] / range), Math.floor(u.y[i] / range), Math.floor(u.z[i] / range));
    let list = cells.get(k);
    if (!list) cells.set(k, (list = []));
    list.push(i);
  }
  u.grid = { range, cells, nbrs: new Map() };
  return u.grid;
}

/** Every cyno-legal system within jump range of system `i` (memoised per range). */
export function neighbours(u, i, range) {
  const g = gridFor(u, range);
  const cached = g.nbrs.get(i);
  if (cached) return cached;
  const cx = Math.floor(u.x[i] / range);
  const cy = Math.floor(u.y[i] / range);
  const cz = Math.floor(u.z[i] / range);
  const out = [];
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dz = -1; dz <= 1; dz++) {
        const list = g.cells.get(cellKey(cx + dx, cy + dy, cz + dz));
        if (!list) continue;
        for (const j of list) {
          if (j !== i && inRange(distance(u, i, j), range)) out.push(j);
        }
      }
    }
  }
  out.sort((a, b) => a - b);
  g.nbrs.set(i, out);
  return out;
}

// ── One leg ──────────────────────────────────────────────────────────────────

/**
 * Jumps-from-`start` for every reachable allowed midpoint, level by level, to
 * depth `maxDepth`; `target` (not a midpoint) is recorded but never expanded.
 * → Int16Array, −1 = not reached within maxDepth.
 */
function bfs(u, start, target, range, allowedMid, maxDepth) {
  const d = new Int16Array(u.n).fill(-1);
  d[start] = 0;
  let frontier = [start];
  // Stops after the level that reaches `target`: every system up to that depth
  // is labelled, which is all the layered DP needs (dS ≤ N).
  for (let depth = 0; depth < maxDepth && frontier.length && d[target] === -1; depth++) {
    const next = [];
    for (const a of frontier) {
      for (const b of neighbours(u, a, range)) {
        if (d[b] !== -1) continue;
        if (b === target) {
          d[b] = depth + 1;
        } else if (allowedMid(b)) {
          d[b] = depth + 1;
          next.push(b);
        }
      }
    }
    frontier = next;
  }
  return d;
}

/** a < b for cost vectors [nonSpot, risk, ly]. */
function less(a, b) {
  if (a[0] !== b[0]) return a[0] < b[0];
  if (Math.abs(a[1] - b[1]) > 1e-9) return a[1] < b[1];
  return a[2] < b[2] - 1e-9;
}

/**
 * Best path through `layers` (each an ascending list of indices), From alone
 * in the first and To alone in the last. One map per layer.
 */
function bestThrough(u, layers, range, stopCost) {
  const dp = [new Map([[layers[0][0], { cost: [0, 0, 0], prev: -1 }]])];
  const last = layers.length - 1;
  for (let k = 1; k <= last; k++) {
    const here = new Map();
    const prevLayer = dp[k - 1];
    for (const x of layers[k]) {
      const c = k === last ? [0, 0, 0] : stopCost(x);
      let pick = null;
      for (const [y, by] of prevLayer) {
        if (y === x) continue; // never jump in place
        const ly = distance(u, y, x);
        if (!inRange(ly, range)) continue;
        const cost = [by.cost[0] + c[0], by.cost[1] + c[1], by.cost[2] + ly];
        if (!pick || less(cost, pick.cost)) pick = { cost, prev: y };
      }
      if (pick) here.set(x, pick);
    }
    dp.push(here);
    if (!here.size) return null;
  }
  const end = dp[last].get(layers[last][0]);
  if (!end) return null;
  const path = [layers[last][0]];
  let prev = end.prev;
  for (let k = last - 1; k >= 0; k--) {
    path.unshift(prev);
    prev = dp[k].get(prev)?.prev ?? -1;
  }
  return { path, cost: end.cost };
}

/**
 * Plan one leg. `from`/`to` are universe indices; `to` must be cyno-legal.
 * opts: { range, allowedMid(i), risk(i) → number|null, isSpot(i), preferSpots }
 * → { ok: true, jumps, path }
 *   | { ok: false }  (no route within MAX_JUMPS)
 */
export function planLeg(u, from, to, { range, allowedMid, risk = () => null, isSpot = () => false, preferSpots = true }) {
  if (from === to) return { ok: false, same: true };
  const isMid = (i) => i !== from && i !== to && !!u.cyno[i] && allowedMid(i);
  const dS = bfs(u, from, to, range, isMid, MAX_JUMPS);
  const n = dS[to];
  if (n < 1) return { ok: false };
  const dE = bfs(u, to, from, range, isMid, n);

  const stopCost = (i) => [preferSpots && !isSpot(i) ? 1 : 0, risk(i) ?? 0, 0];

  const exact = [[from]];
  for (let k = 1; k < n; k++) {
    const e = [];
    for (let i = 0; i < u.n; i++) {
      if (isMid(i) && dS[i] === k && dE[i] === n - k) e.push(i);
    }
    exact.push(e);
  }
  exact.push([to]);

  const best = bestThrough(u, exact, range, stopCost);
  return { ok: !!best, jumps: n, path: best?.path ?? null };
}

// ── Quieter routes (0.120.0) ─────────────────────────────────────────────────

// How many jumps more than the fewest the quieter-route search will spend.
// Three covers the members' own Huola → Auner → Maila → Eruka run against the
// planner's one-jump Huola → Ahbazon.
export const MAX_EXTRA_JUMPS = 3;

const lighter = (a, b) => (Math.abs(a[0] - b[0]) > 1e-9 ? a[0] < b[0] : a[1] < b[1] - 1e-9);

/**
 * The quietest way from `origin` to any of `ends` with exactly N, N + 1, …,
 * N + maxExtra jumps, where N is the fewest that reach any end.
 *
 * `ends` is a Map of end → what finishing there costs: 0 for a fixed To (its
 * own risk is the same for every route to it), or a landing's approach risk
 * (the landing and its gates in) — which is what lets a longer route to a
 * quiet landing beat a short one to a camped one. Risk is `risk(i) ?? 0` per
 * midpoint; the light years break ties.
 *
 * Layers: a midpoint x can stand k jumps in only if dS(x) ≤ k (BFS from the
 * origin) and dL(x) ≤ N + maxExtra − k (BFS back from every end), so the DP
 * runs over a tube around the routes, never over New Eden. The DP is over
 * walks of exactly k jumps, never jumping in place; a walk that loops is
 * never quieter than the shorter route with the loop cut out, and the caller
 * prefers fewer jumps on a tie, so a loop is never offered.
 *
 * opts: { range, isMid(i), risk(i), maxExtra, originEnds } — `originEnds`
 * lets the origin finish at once (0 jumps) when it is itself an end.
 * → { min, byExtra: [{ path, risk, ly, end } | null] } | null when no end is
 *   reachable.
 */
export function quietestByLength(u, origin, ends, { range, isMid, risk = () => null, maxExtra = MAX_EXTRA_JUMPS, originEnds = false }) {
  const isEnd = (i) => i !== origin && ends.has(i);
  const dS = new Int16Array(u.n).fill(-1);
  dS[origin] = 0;
  let n = originEnds && ends.has(origin) ? 0 : -1;
  let frontier = [origin];
  for (let depth = 0; frontier.length && depth < MAX_JUMPS; depth++) {
    if (n >= 0 && depth >= n + maxExtra - 1) break; // labelled to N + maxExtra − 1
    const next = [];
    for (const a of frontier) {
      for (const b of neighbours(u, a, range)) {
        if (dS[b] !== -1) continue;
        const end = isEnd(b);
        const mid = isMid(b);
        if (!end && !mid) continue;
        dS[b] = depth + 1;
        if (end && n < 0) n = depth + 1;
        if (mid) next.push(b);
      }
    }
    frontier = next;
  }
  if (n < 0) return null;
  const total = n + maxExtra;

  // Back from every end, through midpoints only.
  const dL = new Int16Array(u.n).fill(-1);
  let back = [];
  for (const e of [...ends.keys()].sort((a, b) => a - b)) {
    if (e === origin) continue;
    dL[e] = 0;
    back.push(e);
  }
  for (let depth = 0; depth < total - 1 && back.length; depth++) {
    const next = [];
    for (const a of back) {
      for (const b of neighbours(u, a, range)) {
        if (dL[b] !== -1 || b === origin || !isMid(b)) continue;
        dL[b] = depth + 1;
        next.push(b);
      }
    }
    back = next;
  }

  // Each midpoint's risk, read once (the planner's risk() builds objects), and
  // each end's cost in a typed array — the inner loop below runs ~100k times.
  const tubeRisk = new Float64Array(u.n);
  const inTube = new Uint8Array(u.n);
  for (let i = 0; i < u.n; i++) {
    if (i !== origin && dS[i] > 0 && dL[i] >= 0 && isMid(i)) {
      inTube[i] = 1;
      tubeRisk[i] = risk(i) ?? 0;
    }
  }
  const endMask = new Uint8Array(u.n);
  const endCost = new Float64Array(u.n);
  for (const [e, c] of ends) {
    if (e === origin) continue;
    endMask[e] = 1;
    endCost[e] = c;
  }
  // a < b for (risk, ly) pairs, without allocating.
  const below = (r0, l0, r1, l1) => (Math.abs(r0 - r1) > 1e-9 ? r0 < r1 : l0 < l1 - 1e-9);

  // The DP pushes forward from each layer's systems (ascending, so ties go to
  // the lowest index, as everywhere else in this file); a layer is a list of
  // the systems in it plus typed arrays of cost and predecessor.
  const layer = (list) => ({ list, r: new Float64Array(u.n), ly: new Float64Array(u.n), prev: new Int32Array(u.n).fill(-2) });
  const first = layer([origin]);
  first.prev[origin] = -1;
  const layers = [first];
  const byExtra = new Array(maxExtra + 1).fill(null);
  if (n === 0) byExtra[0] = { path: [origin], risk: ends.get(origin), ly: 0, end: origin };
  for (let k = 1; k <= total; k++) {
    const p = layers[k - 1];
    if (!p.list.length) break;
    const extra = k - n;
    const here = k < total ? layer([]) : null;
    const slack = total - k;
    let bestR = 0;
    let bestLy = 0;
    let bestPrev = -1;
    let bestEnd = -1;
    for (const y of p.list) {
      const ry = p.r[y];
      const lyy = p.ly[y];
      for (const x of neighbours(u, y, range)) {
        // neighbours() never lists y itself — no jump in place — and only
        // systems in range.
        const asEnd = extra >= 0 && endMask[x] === 1;
        const asMid = here !== null && inTube[x] === 1 && dS[x] <= k && dL[x] <= slack;
        if (!asEnd && !asMid) continue;
        const l = lyy + distance(u, y, x);
        if (asEnd) {
          const r = ry + endCost[x];
          if (bestEnd < 0 || below(r, l, bestR, bestLy)) {
            bestR = r;
            bestLy = l;
            bestPrev = y;
            bestEnd = x;
          }
        }
        if (asMid) {
          const r = ry + tubeRisk[x];
          if (here.prev[x] === -2) {
            here.list.push(x);
            here.r[x] = r;
            here.ly[x] = l;
            here.prev[x] = y;
          } else if (below(r, l, here.r[x], here.ly[x])) {
            here.r[x] = r;
            here.ly[x] = l;
            here.prev[x] = y;
          }
        }
      }
    }
    if (bestEnd >= 0) {
      const path = [bestEnd];
      let q = bestPrev;
      for (let j = k - 1; j >= 0; j--) {
        path.unshift(q);
        q = layers[j].prev[q];
      }
      byExtra[extra] = { path, risk: bestR, ly: bestLy, end: bestEnd };
    }
    if (!here) break;
    here.list.sort((a, b) => a - b);
    layers.push(here);
  }
  return { min: n, byExtra };
}

/**
 * The quietest whole trip with every total jump count from the fewest up to
 * `maxExtra` more, over several legs: each leg's `quietestByLength`, and the
 * extra jumps shared out between the legs whichever way is quietest.
 * legs: [{ origin, ends: Map, originEnds? }], the last one's ends possibly
 * many (landings); opts as quietestByLength's, with `isMidFor(leg)` giving
 * each leg its own midpoint rule.
 * → [{ extra, jumps, path, risk, ly, end } | null] (index = extra), or null
 *   when a leg has no route at all.
 */
export function quieterTrips(u, legs, { range, isMidFor, risk, maxExtra = MAX_EXTRA_JUMPS }) {
  let comb = [{ risk: 0, ly: 0, parts: [], jumps: 0 }];
  for (const leg of legs) {
    const r = quietestByLength(u, leg.origin, leg.ends, { range, isMid: isMidFor(leg), risk, maxExtra, originEnds: !!leg.originEnds });
    if (!r) return null;
    const next = new Array(maxExtra + 1).fill(null);
    comb.forEach((c, a) => {
      if (!c) return;
      for (let e = 0; a + e <= maxExtra; e++) {
        const o = r.byExtra[e];
        if (!o) continue;
        const risk2 = c.risk + o.risk;
        const ly2 = c.ly + o.ly;
        const cur = next[a + e];
        if (!cur || lighter([risk2, ly2], [cur.risk, cur.ly])) {
          next[a + e] = { risk: risk2, ly: ly2, parts: [...c.parts, o], jumps: c.jumps + r.min + e };
        }
      }
    });
    comb = next;
  }
  return comb.map((c, extra) => {
    if (!c) return null;
    const path = [legs[0].origin];
    for (const part of c.parts) path.push(...part.path.slice(1));
    return { extra, jumps: c.jumps, path, risk: c.risk, ly: c.ly, end: c.parts[c.parts.length - 1].end };
  });
}

/**
 * Systems that could replace the stop at `path[k]` (0 < k < path.length − 1)
 * without changing the jump count: allowed, and in range of both neighbours.
 * Sorted spots first (when preferred), then by risk (unknown last), then by
 * the two hops' light years. The current stop is included, flagged.
 */
export function alternatives(u, path, k, { range, allowedMid, risk = () => null, isSpot = () => false, preferSpots = true }) {
  const prev = path[k - 1];
  const next = path[k + 1];
  const out = [];
  for (const i of neighbours(u, prev, range)) {
    if (i === prev || i === next || !u.cyno[i] || !allowedMid(i)) continue;
    const lyOut = distance(u, i, next);
    if (!inRange(lyOut, range)) continue;
    out.push({ index: i, lyIn: distance(u, prev, i), lyOut, risk: risk(i), spot: isSpot(i), current: i === path[k] });
  }
  out.sort(
    (a, b) =>
      (preferSpots ? Number(b.spot) - Number(a.spot) : 0) ||
      compareRisk(a.risk, b.risk) ||
      a.lyIn + a.lyOut - (b.lyIn + b.lyOut) ||
      u.ids[a.index] - u.ids[b.index],
  );
  return out;
}

// ── A whole route ────────────────────────────────────────────────────────────

/** Sum of the midpoints' risk along a path, and whether any had a kill in the last hour. */
export function pathRisk(path, risk, hotAt = () => false) {
  let total = 0;
  let hot = false;
  for (let k = 1; k < path.length - 1; k++) {
    const r = risk(path[k]);
    if (r == null) return { risk: null, hot: false };
    total += r;
    if (hotAt(path[k])) hot = true;
  }
  return { risk: total, hot };
}

/**
 * Plan From → vias… → To. Each consecutive pair is one leg.
 * → { ok: true, path, legs: [{ from, to, path }] }
 *   | { ok: false, leg: k, from, to }   (the first leg with no route)
 */
export function planRoute(u, points, opts) {
  const legs = [];
  for (let k = 0; k < points.length - 1; k++) {
    const res = planLeg(u, points[k], points[k + 1], opts);
    if (!res.ok) return { ok: false, leg: k, from: points[k], to: points[k + 1], same: !!res.same };
    legs.push({ from: points[k], to: points[k + 1], path: res.path });
  }
  const path = [points[0]];
  for (const l of legs) path.push(...l.path.slice(1));
  return { ok: true, path, legs };
}

/**
 * Why there is no route, in words a pilot can act on: re-plans the broken leg
 * with any low/null stop allowed, then with nothing avoided.
 * ctx: { range, stationsOnly, stationMid(i) (stations or spots), avoided: Set }
 */
export function explainNoRoute(u, failed, { range, stationsOnly, stationMid, avoided }) {
  const { from, to } = failed;
  const legName = `${u.name[from]} → ${u.name[to]}`;
  const tryWith = (allowedMid) => planLeg(u, from, to, { range, allowedMid, preferSpots: false }).ok;
  if (stationsOnly && tryWith((i) => !avoided.has(i))) {
    return `No route ${legName} stops only at NPC stations or cyno spots. Switch Midpoints to "Any low/null" to allow a stop at a citadel or a tether.`;
  }
  if (avoided.size && tryWith(stationsOnly ? stationMid : () => true)) {
    return `No route ${legName} without the systems you're avoiding — take one off the avoid list.`;
  }
  if (stationsOnly && avoided.size && tryWith(() => true)) {
    return `No route ${legName} stops only at NPC stations or cyno spots while avoiding those systems. Switch Midpoints to "Any low/null" and take one off the avoid list.`;
  }
  return `${u.name[to]} is out of reach from ${u.name[from]} at ${range.toFixed(2)} LY, even through any low/null system.`;
}
