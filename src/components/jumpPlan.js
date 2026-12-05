// The Jump Planner's view model (0.118.0) — React-free and unit-tested.
//
// Turns the page's inputs (names, hull, skills, switches, the activity read
// and the corp's cyno spots) into everything the sections draw: the route's
// stops and legs with fuel and timers, the swap-in alternatives per stop, and
// the +1-jump route when it is worth showing. Errors come back as sentences
// the page can print as they are.

import {
  maxRange, fuelForJump, isBorderline, reasonCannotStart, reasonNotDestination, simulateFatigue,
  activityOf, activityCovered, lastHourStale, stopRisk, saferWorthShowing, dotlanLink, routeText,
  canEnterHighsec, isHighsecEnd, lancerOf, lancerRisk,
} from "./jumpLogic.js";
import {
  planRoute, alternatives, pathRisk, explainNoRoute, indexOfName, systemAt, distance, gateJumps,
  landingOptions, quieterTrips, MAX_GATE_IN, MAX_EXTRA_JUMPS,
} from "./jumpRoute.js";

export const MAX_ALTERNATIVES = 12;
export const MAX_LANDING_OPTIONS = 8;
// The time spent at the destination before the trip back (docking, loading,
// gating in and out), which fatigue decays through. Minutes.
export const DEFAULT_TURNAROUND_MIN = 30;
export const MAX_TURNAROUND_MIN = 24 * 60;

// A name the planner can't find is usually a typo — or a wormhole, which the
// bundled data doesn't hold. Say both rather than guess which.
const unknownSystem = (name) =>
  `"${name}" isn't a k-space system we know — check the spelling (jump drives don't work in wormhole space).`;

/**
 * input: { hull, skills, from, vias: [names], to, avoid: [names], stationsOnly,
 *          preferSpots, spots: Set<systemId>, activity (payload | null),
 *          startFatigue (minutes), isotopes ({ typeId: [name, m³] }),
 *          isotopePrice (ISK per unit | null) }
 * → { ok: false, error, hint? } | { ok: true, ... } | { ok: false, empty: true }
 */
export function buildPlan(u, input) {
  const { hull, skills } = input;
  if (!input.from || !input.to) return { ok: false, empty: true };
  if (!hull) return { ok: false, error: "Pick a ship." };

  const lookup = (name) => {
    const i = indexOfName(u, name);
    return i < 0 ? null : i;
  };
  const from = lookup(input.from);
  if (from == null) return { ok: false, error: unknownSystem(input.from) };
  const to = lookup(input.to);
  if (to == null) return { ok: false, error: unknownSystem(input.to) };
  const vias = [];
  for (const name of input.vias || []) {
    const i = lookup(name);
    if (i == null) return { ok: false, error: `Via ${unknownSystem(name)}` };
    vias.push(i);
  }
  const startWhy = reasonCannotStart(systemAt(u, from), hull);
  if (startWhy) return { ok: false, error: startWhy };
  for (const i of vias) {
    const why = reasonNotDestination(systemAt(u, i));
    if (why) return { ok: false, error: why };
  }
  // A high-sec destination (0.119.0): no cyno can be lit there, so the trip
  // lands in low-sec and gates the rest of the way — for a hull allowed in
  // high-sec at all (a jump freighter or a Black Ops).
  const toSys = systemAt(u, to);
  const highsecEnd = isHighsecEnd(toSys);
  if (highsecEnd) {
    if (!canEnterHighsec(hull)) {
      return { ok: false, error: `A ${hull.group.toLowerCase()} can't enter high-sec, so it can't go to ${toSys.name} — pick a low or null-sec destination.` };
    }
  } else {
    const why = reasonNotDestination(toSys);
    if (why) return { ok: false, error: why };
  }

  const asked = [from, ...vias, to];
  for (let k = 1; k < asked.length; k++) {
    if (asked[k] === asked[k - 1]) return { ok: false, error: `${u.name[asked[k]]} is listed twice in a row.` };
  }

  const range = maxRange(hull, skills.jdc);
  const fixed = new Set(asked);
  // The vias the PILOT chose, shown with a "via" tag. The way back reuses the
  // outbound's stops as fixed points (`shownVias` names only the pilot's).
  const shown = new Set((input.shownVias ?? input.vias ?? []).map((n) => lookup(n)).filter((i) => i != null));
  const avoided = new Set();
  for (const name of input.avoid || []) {
    const i = lookup(name);
    if (i != null && !fixed.has(i)) avoided.add(i);
  }
  const spots = input.spots || new Set();
  const isSpot = (i) => spots.has(u.ids[i]);
  const nowMs = input.nowMs ?? Date.now();
  const stale = lastHourStale(input.activity, nowMs);
  const act = (i) => activityOf(u.ids[i], input.activity, { covered: activityCovered(systemAt(u, i), input.activity), lastHourStale: stale });
  // A Lancer sighting (0.120.0) is flagged on the row and weighs in every
  // route choice — but only on top of a known kill reading: with no reading
  // the risk stays unknown, and the flag still shows.
  const lancerAt = (i) => lancerOf(u.ids[i], input.lancers, nowMs);
  const risk = (i) => {
    const r = stopRisk(act(i));
    return r == null ? null : r + lancerRisk(lancerAt(i));
  };
  const hot = (i) => (act(i).killsLastHour ?? 0) > 0;
  const ctx = { isSpot, act, risk, lancerAt };
  const stationMid = (i) => u.stations[i].length > 0 || isSpot(i);
  const allowedMid = (i) => !avoided.has(i) && (input.stationsOnly ? stationMid(i) : true);
  const opts = { range, allowedMid, risk, isSpot, preferSpots: !!input.preferSpots };

  // Where to land before gating in: the pilot's pick when it is one of the
  // options, else the best — fewest jumps, then no Lancer on the way in, then
  // fewest gates, then quietest.
  let landing = null;
  let landingList = [];
  let landingCandidates = [];
  let landingIgnored = null;
  let points = asked;
  if (highsecEnd) {
    const origin = vias.length ? vias[vias.length - 1] : from;
    const found = landingOptions(u, origin, to, {
      range, allowedMid, act, risk, flagged: (i) => !!lancerAt(i), avoided, includeOrigin: vias.length > 0,
    });
    landingList = found.list;
    landingCandidates = found.candidates;
    if (!landingList.length) {
      // Blame the avoid list only when dropping it would actually find a
      // landing — the list is remembered per browser, so most pilots carry
      // one, and naming it for a trip it has nothing to do with sends them
      // after the wrong fix (explainNoRoute's rule, for the landing).
      // In explainNoRoute's order: Midpoints alone, then the avoid list alone,
      // then both — so the hint names the smallest change that works.
      const reaches = (allowed, avoidSet) =>
        landingOptions(u, origin, to, { range, allowedMid: allowed, act, risk, avoided: avoidSet, includeOrigin: vias.length > 0 }).list.length > 0;
      const none = new Set();
      const keepAvoid = (i) => !avoided.has(i);
      const stationsMid = (i) => (input.stationsOnly ? stationMid(i) : true);
      let hint = input.stationsOnly ? "" : "Try a via closer to it.";
      if (input.stationsOnly && reaches(keepAvoid, avoided)) {
        hint = `Switch Midpoints to "Any low/null" to allow stops at citadels or tethers on the way.`;
      } else if (avoided.size && reaches(stationsMid, none)) {
        hint = "The gates in stay in high-sec and never pass a system you're avoiding — take one off the avoid list.";
      } else if (input.stationsOnly && avoided.size && reaches(() => true, none)) {
        hint = `Switch Midpoints to "Any low/null" and take a system off the avoid list.`;
      } else if (input.stationsOnly) {
        hint = "Try a via closer to it, or a ship with more range.";
      }
      return {
        ok: false,
        error: `No low or null-sec system within ${MAX_GATE_IN} high-sec gates of ${toSys.name} is in reach of ${u.name[origin]}.`,
        hint,
      };
    }
    landing = landingList[0];
    if (input.landing) {
      const want = lookup(input.landing);
      const pick = landingList.find((o) => o.index === want);
      if (pick) landing = pick;
      else landingIgnored = input.landing;
    }
    points = landing.index === origin ? [from, ...vias] : [from, ...vias, landing.index];
  }

  const route = planRoute(u, points, opts);
  if (!route.ok) {
    if (route.same) return { ok: false, error: "From and To are the same system." };
    return {
      ok: false,
      error: `No route from ${u.name[route.from]} to ${u.name[route.to]}.`,
      hint: explainNoRoute(u, route, { range, stationsOnly: !!input.stationsOnly, stationMid, avoided }),
    };
  }

  const describe = (path) => describePath(u, path, { hull, skills, range, input, ctx, fixed, shown });
  const main = describe(route.path);
  const mainRisk = pathRisk(route.path, risk, hot);

  let gateEnd = null;
  if (landing) {
    const last = main.stops[main.stops.length - 1];
    last.land = true;
    // The landing is the jumps' last stop; it keeps its via tag when the pilot
    // put it there (their last via already sat by the destination).
    if (last.role === "to") last.role = route.path.length > 1 && shown.has(landing.index) ? "via" : "land";
    const stops = landing.path.slice(1).map((i) => ({
      ...systemRow(u, i, ctx),
      role: i === to ? "to" : "gate",
    }));
    gateEnd = {
      landing: last.name,
      gates: landing.gates,
      stops,
      kills24: landing.kills24,
      killsLastHour: landing.killsLastHour,
      ignored: landingIgnored,
      // Each option's jumps for the WHOLE trip: the jumps before the last via
      // (the chosen route's, less its landing leg) plus the option's own.
      options: landingList
        .slice(0, MAX_LANDING_OPTIONS)
        .map((o) => landingRow(u, o, ctx, { current: o.index === landing.index, before: main.totals.jumps - landing.jumps })),
      more: Math.max(0, landingList.length - MAX_LANDING_OPTIONS),
    };
    main.totals.gates = landing.gates;
    // The trip by stargate is From to the DESTINATION — the jumps' path stops
    // at the landing, and counting to it would undercount the gate route.
    main.totals.byGate = gateJumps(u, from, to);
  }

  // Every system on the trip a Lancer was seen in, in trip order — the route's
  // alert line. The pilot's own points (From, To, a via) can't be avoided from
  // here; everything else can.
  const lancers = [...main.stops, ...(gateEnd?.stops ?? [])]
    .filter((s) => s.lancer)
    .map((s) => ({ id: s.id, name: s.name, role: s.role, lancer: s.lancer, avoidable: s.role === "stop" || s.role === "land" || s.role === "gate" }));

  const common = {
    ok: true,
    range,
    ...main,
    gateEnd,
    lancers,
    risk: mainRisk.risk,
    hot: mainRisk.hot,
    dotlan: dotlanLink(hull, skills, main.stops.map((s) => s.name)),
    text: routeText({ hull, skills, stops: main.stops, legs: main.legs, fuelName: input.isotopes?.[hull.fuelType]?.[0], gateEnd }),
  };
  if (input.lite) return { ...common, alternatives: [], safer: { status: "skipped" } };

  // Alternatives for every stop the planner chose (a via is the pilot's choice).
  const alts = [];
  for (let k = 1; k < route.path.length - 1; k++) {
    if (fixed.has(route.path[k])) continue;
    const list = alternatives(u, route.path, k, opts).map((a) => ({
      ...systemRow(u, a.index, ctx),
      lyIn: a.lyIn,
      lyOut: a.lyOut,
      current: a.current,
    }));
    alts.push({ k, stop: main.stops[k], total: list.length, list: list.slice(0, MAX_ALTERNATIVES), more: Math.max(0, list.length - MAX_ALTERNATIVES), leg: legOf(points, route.path, k) });
  }

  const known = (input.activity?.window?.killHours ?? 0) > 0;
  const safer = known
    ? quieterRoutes(u, {
        from, vias, to, highsecEnd, fixed, range, allowedMid, risk, hot, lancerAt, describe, ctx,
        route, main, gateEnd, landing, candidates: landingCandidates,
      })
    : { status: "unknown" };

  return { ...common, alternatives: alts, safer };
}

/**
 * The quieter routes (0.120.0): the quietest trip with every jump count from
 * the fewest up to MAX_EXTRA_JUMPS more, shown when it is clearly quieter than
 * every shorter one (saferWorthShowing) — a ladder, never a longer route that
 * buys nothing over a shorter one already on it. For a high-sec destination
 * the landing is part of the search: each landing carries its approach risk
 * (the landing and its gates in), so a three-jump trip to a quiet landing can
 * beat a one-jump trip to a camped one — and a same-jumps trip that only
 * lands somewhere quieter is offered too.
 *
 * Judged against the QUIETEST trip with the fewest jumps (risk alone, spots
 * ignored), as the old +1 route was: a quieter swap of the same length is in
 * the alternatives already. Trip risk counts the planner's stops and the
 * landing's approach, never the pilot's own points (From, vias), which every
 * option shares.
 */
function quieterRoutes(u, a) {
  const { from, vias, to, highsecEnd, fixed, range, allowedMid, risk, hot, lancerAt, describe, ctx, main, gateEnd, landing, candidates } = a;
  const anchors = [from, ...vias];
  if (!highsecEnd) anchors.push(to);
  const legs = [];
  for (let k = 0; k + 1 < anchors.length; k++) legs.push({ origin: anchors[k], ends: new Map([[anchors[k + 1], 0]]), fixedEnd: anchors[k + 1] });
  const byIndex = new Map();
  if (highsecEnd) {
    const ends = new Map();
    for (const c of candidates) {
      if (c.risk == null) continue; // an unknown way in is never ranked quiet
      ends.set(c.index, c.risk);
      byIndex.set(c.index, c);
    }
    legs.push({ origin: anchors[anchors.length - 1], ends, originEnds: vias.length > 0 });
  }
  const trips = quieterTrips(u, legs, {
    range,
    risk,
    isMidFor: (leg) => (i) => i !== leg.origin && i !== leg.fixedEnd && !!u.cyno[i] && allowedMid(i),
  });
  if (!trips?.[0]) return { status: "none", options: [] };

  // What a trip passes through that could hurt: the planner's stops, and the
  // landing's way in. The pilot's own points are the same in every option.
  const systemsOf = (path, end) => {
    const out = path.slice(1).filter((i) => !fixed.has(i) || (highsecEnd && i === end));
    if (highsecEnd) for (const s of byIndex.get(end)?.approach ?? []) if (!out.includes(s)) out.push(s);
    return out;
  };
  const judge = (trip) => {
    const sys = systemsOf(trip.path, trip.end);
    const midsKnown = trip.path.slice(1, highsecEnd ? undefined : -1).every((i) => fixed.has(i) || risk(i) != null);
    return { ...trip, systems: sys, risk: midsKnown ? trip.risk : null, hot: sys.some(hot), lancer: sys.some((i) => !!lancerAt(i)) };
  };

  // The trip on screen, judged the same way.
  const shownPath = main.stops.map((s) => u.index.get(s.id));
  const shownSys = shownPath.slice(1).filter((i) => !fixed.has(i) || (landing && i === landing.index));
  if (gateEnd) for (const s of landing.approach) if (!shownSys.includes(s)) shownSys.push(s);
  const shownRiskParts = shownPath.slice(1, highsecEnd ? undefined : -1).filter((i) => !fixed.has(i) && !(landing && i === landing.index));
  const shownMid = shownRiskParts.reduce((s, i) => (s == null || risk(i) == null ? null : s + risk(i)), 0);
  const shownRisk = shownMid == null || (landing && landing.risk == null) ? null : shownMid + (landing ? landing.risk : 0);
  const shownTrip = { risk: shownRisk, hot: shownSys.some(hot), lancer: shownSys.some((i) => !!lancerAt(i)) };

  const baseline = judge(trips[0]);
  const options = [];
  // The fewest-jumps trip itself, when it only lands somewhere else (a
  // quieter landing at the same jumps — or fewer, when the pilot pinned one
  // further out).
  if (highsecEnd && landing && baseline.end !== landing.index && saferWorthShowing(shownTrip, baseline)) {
    options.push(baseline);
  }
  // The ladder's floor is the best trip so far: lower risk, or — on a tie —
  // one that has shed a last-hour kill or a Lancer, so a longer trip that only
  // repeats that shortcut is never offered a second time.
  const beats = (t, f) =>
    t.risk != null &&
    (f.risk == null ||
      t.risk < f.risk - 1e-9 ||
      (Math.abs(t.risk - f.risk) <= 1e-9 && ((f.hot && !t.hot) || (f.lancer && !t.lancer))));
  let floor = baseline.risk != null && !beats(shownTrip, baseline) ? baseline : shownTrip;
  for (let x = 1; x < trips.length; x++) {
    if (!trips[x]) continue;
    const t = judge(trips[x]);
    if (t.risk == null) continue;
    if (saferWorthShowing(floor, t)) options.push(t);
    if (beats(t, floor)) floor = t;
  }
  if (!options.length) return { status: "none", options: [], baselineRisk: baseline.risk, maxExtra: MAX_EXTRA_JUMPS };

  const shownNames = new Map(shownSys.map((i) => [i, risk(i) ?? 0]));
  const shaped = options.map((t) => {
    const route = describe(t.path);
    const land = highsecEnd ? byIndex.get(t.end) : null;
    if (land) {
      const last = route.stops[route.stops.length - 1];
      last.land = true;
      if (last.role === "to") last.role = "land";
    }
    const kept = new Set(t.systems);
    const avoids = [...shownNames]
      .filter(([i]) => !kept.has(i))
      .sort((p, q) => q[1] - p[1])
      .map(([i]) => u.name[i]);
    // "Use this route": every stop as a via, and the landing pinned. A landing
    // that is the pilot's own last via stays a via.
    const endFixed = fixed.has(t.end);
    const useVias = t.path.slice(1, land && endFixed ? undefined : -1).map((i) => u.name[i]);
    // Labelled against the route ON SCREEN, which a pinned landing can take
    // past the fewest jumps — `extra` stays the count past the fewest.
    const delta = t.jumps - main.totals.jumps;
    return {
      extra: t.extra,
      delta,
      jumps: t.jumps,
      sameJumps: delta === 0,
      risk: t.risk,
      hot: t.hot,
      lancer: t.lancer,
      route,
      landing: land ? u.name[t.end] : null,
      gates: land ? land.gates : null,
      gateStops: land ? land.path.slice(1).map((i) => ({ ...systemRow(u, i, ctx), role: i === to ? "to" : "gate" })) : [],
      avoids,
      use: { vias: useVias, landing: land ? u.name[t.end] : null },
    };
  });
  const first = shaped[0];
  return {
    status: "shown",
    options: shaped,
    maxExtra: MAX_EXTRA_JUMPS,
    shownRisk,
    baselineRisk: baseline.risk,
    baselineHot: shownTrip.hot,
    // The first option, as the map and the callout draw it.
    route: first.route,
    extra: first.extra,
    delta: first.delta,
    risk: first.risk,
    hot: first.hot,
    avoids: first.avoids,
  };
}

function landingRow(u, o, ctx, { current, before = 0 }) {
  return {
    ...systemRow(u, o.index, ctx),
    jumps: before + o.jumps,
    gates: o.gates,
    approachKills24: o.kills24,
    approachKillsLastHour: o.killsLastHour,
    approachRisk: o.risk,
    approachLancer: o.flagged,
    current,
  };
}

/**
 * The trip, both ways (0.119.0). The way back is always worked out — the
 * hauling quote can charge for it even when the page shows one direction —
 * and flies the outbound's own cyno stops in reverse: the corp's cyno alts are
 * already sitting there, and a hop is the same light years either way. Only
 * its ends are re-planned: it starts where the outbound finished (a jump
 * freighter can jump straight out of high-sec, so a trip that gated into Jita
 * jumps out of Jita) and, when home is in high-sec, lands and gates in too.
 * Fatigue carries over: what the outbound left, less the turnaround (or the
 * last jump's reactivation, if that is longer).
 * input: buildPlan's, plus turnaroundMin and landingBack.
 * → { out, back, round } — back null when the outbound has no route; back may
 *   be { ok: false, error } on its own; round is the combined totals, null
 *   unless both ways planned.
 */
export function buildTrip(u, input) {
  const out = buildPlan(u, input);
  if (!out.ok) return { out, back: null, round: null };
  const turnaround = clampTurnaround(input.turnaroundMin);
  const lastLeg = out.legs[out.legs.length - 1];
  const waitBack = Math.max(turnaround, lastLeg?.reactivationMin ?? 0);
  const carried = Math.max(0, out.totals.arrivalFatigueMin - waitBack);
  const mids = out.stops.slice(1).filter((s) => (s.role === "stop" || s.role === "via") && !s.land).map((s) => s.name);
  const back = buildPlan(u, {
    ...input,
    from: input.to,
    to: input.from,
    vias: mids.reverse(),
    shownVias: [...(input.vias || [])].reverse(),
    landing: input.landingBack ?? null,
    startFatigue: carried,
    lite: true,
  });
  return { out, back, round: back.ok ? roundTotals(out, back, waitBack, input.hull) : null };
}

export function clampTurnaround(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return DEFAULT_TURNAROUND_MIN;
  return Math.min(MAX_TURNAROUND_MIN, Math.round(n));
}

/** There and back, added up. ISK is null unless both ways were priced. */
export function roundTotals(out, back, turnaroundMin, hull) {
  const o = out.totals;
  const b = back.totals;
  const m3 = o.m3 != null && b.m3 != null ? o.m3 + b.m3 : null;
  return {
    jumps: o.jumps + b.jumps,
    gates: (o.gates ?? 0) + (b.gates ?? 0),
    ly: o.ly + b.ly,
    fuel: o.fuel + b.fuel,
    m3,
    fitsBay: m3 != null && hull?.fuelBay > 0 ? m3 <= hull.fuelBay : null,
    isk: o.isk != null && b.isk != null ? o.isk + b.isk : null,
    waitMin: o.waitMin + b.waitMin,
    turnaroundMin,
    longestWaitMin: Math.max(o.longestWaitMin, b.longestWaitMin),
    arrivalFatigueMin: b.arrivalFatigueMin,
    peakFatigueMin: Math.max(o.peakFatigueMin, b.peakFatigueMin),
  };
}

/** Which leg (0-based, between the pilot's points) path[k] belongs to. */
export function legOf(points, path, k) {
  let leg = 0;
  for (let j = 1; j < k; j++) if (path[j] === points[leg + 1]) leg++;
  return leg;
}

function systemRow(u, i, { isSpot, act, risk, lancerAt }) {
  const s = systemAt(u, i);
  const a = act(i);
  return { ...s, spot: isSpot(i), activity: a, risk: risk(i), hot: (a.killsLastHour ?? 0) > 0, lancer: lancerAt(i) };
}

/** Stops, legs and totals for one path. */
function describePath(u, path, { hull, skills, range, input, ctx, fixed, shown }) {
  const stops = path.map((i, k) => ({
    ...systemRow(u, i, ctx),
    role: k === 0 ? "from" : k === path.length - 1 ? "to" : fixed.has(i) && (!shown || shown.has(i)) ? "via" : "stop",
  }));
  const lys = path.slice(1).map((i, k) => distance(u, path[k], i));
  const timers = simulateFatigue(lys, hull, input.startFatigue);
  const legs = lys.map((ly, k) => ({
    ly,
    gates: gateJumps(u, path[k], path[k + 1]),
    fuel: fuelForJump(hull, ly, skills),
    borderline: isBorderline(ly, range),
    ...timers.jumps[k],
  }));
  const fuel = legs.reduce((s, l) => s + l.fuel, 0);
  const vol = input.isotopes?.[hull.fuelType]?.[1] ?? null;
  const m3 = vol != null ? fuel * vol : null;
  const price = input.isotopePrice;
  return {
    stops,
    legs,
    totals: {
      jumps: legs.length,
      ly: lys.reduce((s, l) => s + l, 0),
      // The whole trip by stargate, From to To directly — not the sum of the
      // legs, which would route through every cyno stop.
      byGate: gateJumps(u, path[0], path[path.length - 1]),
      fuel,
      m3,
      fitsBay: m3 != null && hull.fuelBay > 0 ? m3 <= hull.fuelBay : null,
      isk: price != null && Number.isFinite(price) ? fuel * price : null,
      gates: 0,
      waitMin: timers.waitMin,
      // The gauges' readings: the longest single wait (against the 30-minute
      // cap) and the most fatigue at any point (against the 5-hour one).
      longestWaitMin: legs.slice(0, -1).reduce((m, l) => Math.max(m, l.reactivationMin), 0),
      arrivalFatigueMin: timers.arrivalFatigueMin,
      peakFatigueMin: legs.reduce((m, l) => Math.max(m, l.fatigueAfterMin), 0),
    },
  };
}
