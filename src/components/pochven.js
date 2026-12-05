// Pochven (0.176.0) — the Triglavian region as a short cut for small-scale
// logistics: filament in, cross the triangle on its internal gates, and leave
// by a C729 wormhole or a Proximity filament near the destination. The
// Routes page's fourth inner tab (Pochven.jsx) and the Route Planner's "Via
// Pochven" line both read this. See docs/features/pochven.md.
//
// React-free so it is tested in Node (pochven.test.js). Pochven's layout never
// changes, so everything here is computed from the bundled universe
// (src/lib/jumpUniverse.js, through jumpRoute.js's buildUniverse): no polling,
// no storage.
//
// The exit model (validated against a corp mate's "Logistics via Pochven"
// doc, whose per-system "jumps to Jita via Proximity" figures it reproduces
// to ±0.05 for all 27 systems):
//   - A Pochven system's EXIT AREA is every k-space system with gates within
//     EXIT_LY (2.5 ly) of it — exactly where a Proximity 'Extraction' filament
//     lands. Every Pochven system's static C729 wormhole opens within a few
//     jumps of the same neighborhood, so the area stands in for both (the
//     doc's observed C729 figures sit within about a jump of it).
//   - Every system in the area is taken as equally likely: an exit's
//     expected cost is the mean gate distance from the area to the
//     destination, and the exit itself counts as ONE jump.
//   - Inside, a landing system crosses to whichever Pochven system has the
//     cheapest (inside jumps + 1 + expected exit) — the doc's "total jumps"
//     per filament (Border 5.3, Krai Perun 5.8 … to Jita) come out exactly.
//   - Home systems' conduit gates need 6.0 Triglavian standing, so a
//     crossing never ENTERS a home system; it may start in one (a Home
//     filament lands there).

/** How far a Proximity 'Extraction' filament throws you, in light years. */
export const EXIT_LY = 2.5;

/** The three krai, in the doc's order, and each one's home system. */
export const KRAI = [
  { value: "perun", label: "Krai Perun", home: "Kino" },
  { value: "veles", label: "Krai Veles", home: "Archee" },
  { value: "svarog", label: "Krai Svarog", home: "Niarja" },
];

// The 27 systems: krai and kind. Border = the six systems where two krai meet,
// home = each krai's conduit-gated capital, internal = the rest.
const SYSTEM_ROWS = [
  ["Kino", "perun", "home"], ["Otela", "perun", "internal"], ["Nalvula", "perun", "internal"],
  ["Ignebaener", "perun", "internal"], ["Konola", "perun", "internal"], ["Komo", "perun", "internal"],
  ["Krirald", "perun", "internal"], ["Sakenta", "perun", "border"], ["Otanuomi", "perun", "border"],
  ["Archee", "veles", "home"], ["Vale", "veles", "internal"], ["Angymonne", "veles", "internal"],
  ["Ala", "veles", "internal"], ["Ichoriya", "veles", "internal"], ["Wirashoda", "veles", "internal"],
  ["Kaunokka", "veles", "internal"], ["Arvasaras", "veles", "border"], ["Senda", "veles", "border"],
  ["Niarja", "svarog", "home"], ["Harva", "svarog", "internal"], ["Raravoss", "svarog", "internal"],
  ["Tunudan", "svarog", "internal"], ["Skarkon", "svarog", "internal"], ["Kuharah", "svarog", "internal"],
  ["Nani", "svarog", "internal"], ["Urhinichi", "svarog", "border"], ["Ahtila", "svarog", "border"],
];
export const POCHVEN_SYSTEMS = SYSTEM_ROWS.map(([name, krai, kind]) => ({ name, krai, kind }));
const BY_NAME = new Map(POCHVEN_SYSTEMS.map((s) => [s.name.toLowerCase(), s]));

export const KIND_LABELS = { border: "Border", internal: "Internal", home: "Home" };

/**
 * The filaments that take you in, each landing in a random system of its set.
 * Item names as the game spells them; 5 and 15 are the ship counts.
 */
export const FILAMENTS = [
  { value: "border", label: "Border", items: "Border-5 / Border-15 'Pochven'", lands: (s) => s.kind === "border" },
  { value: "internal", label: "Internal", items: "Internal-5 / Internal-15 'Pochven'", lands: (s) => s.kind === "internal" },
  { value: "home", label: "Home", items: "Home-5 / Home-15 'Pochven'", lands: (s) => s.kind === "home", note: "needs 6.0 Triglavian standing" },
  { value: "perun", label: "Krai Perun", items: "Cladistic-5 / Cladistic-15 'Krai Perun'", lands: (s) => s.krai === "perun" },
  { value: "veles", label: "Krai Veles", items: "Cladistic-5 / Cladistic-15 'Krai Veles'", lands: (s) => s.krai === "veles" },
  { value: "svarog", label: "Krai Svarog", items: "Cladistic-5 / Cladistic-15 'Krai Svarog'", lands: (s) => s.krai === "svarog" },
];
export const DEFAULT_FILAMENT = "border";

/** Pure. A `?fil=` value we know, else the default. */
export function normalizeFilament(v) {
  return FILAMENTS.some((f) => f.value === v) ? v : DEFAULT_FILAMENT;
}

/** The trade hubs offered as one-click destinations. */
export const HUBS = ["Jita", "Amarr", "Dodixie", "Rens", "Hek"];
export const DEFAULT_TO = "Jita";

// The triangle drawn as in the doc: Kino at the top, Archee bottom-left,
// Niarja bottom-right. x/y in the map's own units (Pochven.jsx's viewBox).
export const LAYOUT = {
  Kino: [542, 44], Otela: [490, 121], Nalvula: [596, 121], Ignebaener: [435, 198], Konola: [648, 198],
  Komo: [384, 275], Krirald: [702, 275], Sakenta: [330, 352], Otanuomi: [755, 352],
  Arvasaras: [278, 429], Urhinichi: [807, 429], Kaunokka: [225, 506], Nani: [861, 506],
  Ichoriya: [171, 583], Skarkon: [914, 583], Angymonne: [117, 660], Raravoss: [968, 660],
  Archee: [64, 715], Vale: [171, 715], Ala: [277, 715], Wirashoda: [384, 715], Senda: [490, 715],
  Ahtila: [596, 715], Kuharah: [702, 715], Tunudan: [809, 715], Harva: [915, 715], Niarja: [1022, 715],
};

/** Pure. The Pochven entry (`{ name, krai, kind }`) for a system name, or null. */
export function pochvenSystem(name) {
  return BY_NAME.get(String(name ?? "").toLowerCase()) ?? null;
}

const cache = new WeakMap();

/**
 * Pure (memoized per universe). Pochven inside `u`:
 *   idx      Map name → universe index, for the 27 systems
 *   list     [{ name, krai, kind, i, nbrs: [i…], exits: [i…] }] in SYSTEM_ROWS order
 *   inside   Uint8Array over u — 1 for a Pochven system (gate routes in
 *            k-space never enter one)
 * A system missing from the universe is dropped (the list is then short,
 * never wrong).
 */
export function pochvenOf(u) {
  const hit = cache.get(u);
  if (hit) return hit;
  const inside = new Uint8Array(u.n);
  const list = [];
  const idx = new Map();
  for (const s of POCHVEN_SYSTEMS) {
    const i = u.byName.get(s.name.toLowerCase());
    if (i == null) continue;
    inside[i] = 1;
    idx.set(s.name, i);
    list.push({ ...s, i, nbrs: [], exits: [] });
  }
  for (const p of list) {
    for (let k = u.gateOff[p.i]; k < u.gateOff[p.i + 1]; k++) {
      const t = u.gateNbr[k];
      if (inside[t]) p.nbrs.push(t);
    }
  }
  // The exit area: k-space systems with at least one gate (so a route can
  // leave them), never Zarzakh (gate-locked), within EXIT_LY.
  const r2 = EXIT_LY * EXIT_LY;
  for (let i = 0; i < u.n; i++) {
    if (inside[i] || u.gateLocked?.[i]) continue;
    if (u.gateOff[i + 1] === u.gateOff[i]) continue;
    for (const p of list) {
      const dx = u.x[i] - u.x[p.i];
      const dy = u.y[i] - u.y[p.i];
      const dz = u.z[i] - u.z[p.i];
      if (dx * dx + dy * dy + dz * dz <= r2) p.exits.push(i);
    }
  }
  const pv = { idx, list, inside, byIndex: new Map(list.map((p) => [p.i, p])) };
  cache.set(u, pv);
  return pv;
}

/**
 * Pure. Gate jumps from every k-space system to `dest` (an index), Pochven
 * excluded, never through Zarzakh — Int32Array, -1 where unreachable.
 * Stargates run both ways, so one BFS from the destination serves every start.
 */
export function kspaceJumps(u, dest) {
  const pv = pochvenOf(u);
  const d = new Int32Array(u.n).fill(-1);
  if (dest == null || dest < 0 || dest >= u.n || pv.inside[dest]) return d;
  d[dest] = 0;
  const q = [dest];
  for (let h = 0; h < q.length; h++) {
    const s = q[h];
    if (s !== dest && u.gateLocked?.[s]) continue;
    for (let k = u.gateOff[s]; k < u.gateOff[s + 1]; k++) {
      const t = u.gateNbr[k];
      if (d[t] >= 0 || pv.inside[t]) continue;
      d[t] = d[s] + 1;
      q.push(t);
    }
  }
  return d;
}

/**
 * Pure. One Pochven system's exit, judged against a destination's distance
 * table `dist`: { avg, best, worst, area, reachable, highsec, bestExit }.
 * `avg` is over the exits that can reach the destination; a system whose
 * whole area can't is `avg: null` — unknown, never 0.
 */
export function exitStatsOf(u, p, dist) {
  let sum = 0;
  let n = 0;
  let best = null;
  let worst = null;
  let bestExit = null;
  let hs = 0;
  for (const i of p.exits) {
    if (u.sec[i] >= 0.45) hs++;
    const j = dist[i];
    if (j < 0) continue;
    sum += j;
    n++;
    if (best == null || j < best) {
      best = j;
      bestExit = i;
    }
    if (worst == null || j > worst) worst = j;
  }
  return {
    avg: n ? sum / n : null,
    best,
    worst,
    area: p.exits.length,
    reachable: n,
    highsec: p.exits.length ? hs / p.exits.length : null,
    bestExit,
  };
}

/** Pure. Inside jumps from Pochven index `from` to every Pochven system, never entering a home system. */
export function crossJumps(u, from) {
  const pv = pochvenOf(u);
  const d = new Map([[from, 0]]);
  const prev = new Map();
  const q = [from];
  for (let h = 0; h < q.length; h++) {
    const s = q[h];
    for (const t of pv.byIndex.get(s)?.nbrs ?? []) {
      if (d.has(t) || pv.byIndex.get(t)?.kind === "home") continue;
      d.set(t, d.get(s) + 1);
      prev.set(t, s);
      q.push(t);
    }
  }
  return { d, prev };
}

/** Pure. The Pochven systems crossed from `from` to `to` (both included), as names. */
function pathNames(u, prev, from, to) {
  const out = [];
  for (let s = to; s != null; s = s === from ? null : prev.get(s)) out.push(u.name[s]);
  return out.reverse();
}

/**
 * Pure. The whole Pochven picture for one destination:
 *   u      the universe
 *   to     destination system name
 *   from   optional start (for the gate-route comparison)
 *   filament  which filament you'd take in (FILAMENTS value)
 * → { error } | {
 *     dest: { i, name },
 *     systems: [{ name, krai, kind, i, ...exitStatsOf }] (SYSTEM_ROWS order),
 *     edges:   the internal gates, once each, as [name, name] (for the map)
 *     hints:   systems sorted by avg (best exits first, unknown last),
 *     landings: for the filament's set — [{ name, kind, exitAt, inside, path, total, best }]
 *     filaments: every filament's { value, label, expected, best, worst }
 *     plan:    the chosen filament's { expected, best, worst } (null when nothing reachable)
 *     gates:   gate jumps from→to (null without a from, or no gate route)
 *     saved:   gates − expected, one decimal (null when either is unknown)
 *   }
 */
export function planPochven(u, { to, from = "", filament = DEFAULT_FILAMENT } = {}) {
  const pv = pochvenOf(u);
  const toName = String(to ?? "").trim();
  if (!toName) return { error: "Pick a destination." };
  const dest = u.byName.get(toName.toLowerCase());
  if (dest == null) return { error: `${toName} isn't a system we know.` };
  if (pv.inside[dest]) return { error: `${u.name[dest]} is in Pochven — take a filament straight in instead.` };
  const dist = kspaceJumps(u, dest);

  const systems = pv.list.map((p) => ({ name: p.name, krai: p.krai, kind: p.kind, i: p.i, ...exitStatsOf(u, p, dist) }));
  const statOf = new Map(systems.map((s) => [s.i, s]));
  const hints = [...systems].sort((a, b) => (a.avg ?? Infinity) - (b.avg ?? Infinity) || a.name.localeCompare(b.name));

  // Each landing system's best crossing: the Pochven system with the cheapest
  // inside jumps + 1 (the exit) + expected exit cost.
  const landingOf = new Map();
  for (const p of pv.list) {
    const { d, prev } = crossJumps(u, p.i);
    let pick = null;
    for (const [t, inside] of d) {
      const st = statOf.get(t);
      if (st?.avg == null) continue;
      const total = inside + 1 + st.avg;
      if (!pick || total < pick.total - 1e-9) pick = { exitAt: t, inside, total, best: inside + 1 + st.best };
    }
    landingOf.set(p.i, pick ? {
      name: p.name, kind: p.kind, krai: p.krai,
      exitAt: u.name[pick.exitAt], inside: pick.inside, path: pathNames(u, prev, p.i, pick.exitAt),
      total: pick.total, best: pick.best,
    } : { name: p.name, kind: p.kind, krai: p.krai, exitAt: null, inside: null, path: [], total: null, best: null });
  }

  const summarize = (f) => {
    const rows = pv.list.filter((p) => f.lands(p)).map((p) => landingOf.get(p.i));
    const known = rows.filter((r) => r.total != null);
    if (!known.length) return { rows, expected: null, best: null, worst: null };
    return {
      rows,
      expected: known.reduce((t, r) => t + r.total, 0) / known.length,
      best: Math.min(...known.map((r) => r.best)),
      worst: Math.max(...known.map((r) => r.total)),
    };
  };
  const fil = FILAMENTS.find((f) => f.value === normalizeFilament(filament));
  const chosen = summarize(fil);
  const filaments = FILAMENTS.map((f) => {
    const s = f === fil ? chosen : summarize(f);
    return { value: f.value, label: f.label, items: f.items, note: f.note ?? null, expected: s.expected, best: s.best, worst: s.worst };
  });

  let gates = null;
  const fromName = String(from ?? "").trim();
  let fromError = null;
  if (fromName) {
    const a = u.byName.get(fromName.toLowerCase());
    if (a == null) fromError = `${fromName} isn't a system we know.`;
    else if (pv.inside[a]) fromError = `${u.name[a]} is already in Pochven.`;
    else gates = dist[a] >= 0 ? dist[a] : null;
  }
  const expected = chosen.expected;
  const edges = [];
  for (const p of pv.list) for (const t of p.nbrs) if (p.i < t) edges.push([p.name, u.name[t]]);
  return {
    dest: { i: dest, name: u.name[dest] },
    systems,
    edges,
    hints,
    landings: chosen.rows.slice().sort((a, b) => (a.total ?? Infinity) - (b.total ?? Infinity)),
    filaments,
    filament: fil.value,
    plan: expected == null ? null : { expected, best: chosen.best, worst: chosen.worst },
    gates,
    fromError,
    saved: gates != null && expected != null ? Math.round((gates - expected) * 10) / 10 : null,
  };
}

/**
 * Pure. The Route Planner's one-line "Via Pochven" answer for a trip: the
 * filament with the lowest expected total, and what it saves — or null when
 * Pochven doesn't come out ahead (or can't be judged).
 *
 * Compared like for like: against the SHORTEST gate route (Pochven's own
 * estimate ignores "Prefer high-sec" and the avoid list, so the planner's
 * constrained route would inflate the saving), and against `bestJumps` — the
 * planner's live-wormhole route — when that is shorter still.
 */
export function pochvenShortcut(u, { from, to, bestJumps = null }) {
  if (!from || !to) return null;
  const pv = pochvenOf(u);
  const a = u.byName.get(String(from).toLowerCase());
  if (a == null || pv.inside[a]) return null;
  const r = planPochven(u, { to, from });
  if (r.error || r.gates == null) return null;
  const baseline = bestJumps != null && bestJumps < r.gates ? bestJumps : r.gates;
  // Home needs 6.0 standing most pilots don't have: never the headline pick.
  const pick = r.filaments
    .filter((f) => f.expected != null && f.value !== "home")
    .sort((x, y) => x.expected - y.expected)[0];
  if (!pick) return null;
  const saved = Math.round((baseline - pick.expected) * 10) / 10;
  if (saved < 1) return null;
  return { filament: pick.value, label: pick.label, expected: pick.expected, saved, baseline, viaHoles: baseline < r.gates };
}

/** Pure. A jump figure to one decimal — "4.7" — or "—" for unknown. */
export function fmtJumps(n) {
  if (n == null || !Number.isFinite(n)) return "—";
  return (Math.round(n * 10) / 10).toFixed(1).replace(/\.0$/, "");
}

/**
 * Pure. Which tone band a system's expected exit sits in, for the map's fill:
 * 0 (close) … 4 (far), or null for unknown.
 */
export function exitBand(avg) {
  if (avg == null) return null;
  if (avg <= 3) return 0;
  if (avg <= 6) return 1;
  if (avg <= 10) return 2;
  if (avg <= 15) return 3;
  return 4;
}
