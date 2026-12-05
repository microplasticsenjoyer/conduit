import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import styles from "./JumpPlanner.module.css";
import InfoTip from "./InfoTip.jsx";
import SkeletonRows from "./SkeletonRows.jsx";
import ConfirmButton from "./ConfirmButton.jsx";
import { secColor, fmtSec } from "./hunterLogic.js";
import {
  hullFromRow, DEFAULT_SKILLS, skillsFromCode, skillsCode, hasShipSkill, fuelPerLy, maxRange, parseDotlanLink,
  matchHull, fmtLy, fmtInt, fmtMinutes, parseNameList, formatNameList, readPref, writePref, roman, clampLevel,
  lastHourStale, riskLevel, riskTitle, RISK_LABELS, FATIGUE_CAP_MIN, REACTIVATION_CAP_MIN,
  initialAvoid, MAX_AVOID, lancerTitle, lancersStale, agoText, LANCER_WINDOW_DAYS, jumpDeltaLabel,
} from "./jumpLogic.js";
import { buildUniverse, searchNames, indexOfId, indexOfName, systemIdOf, fieldCommit, isPickEvent, MAX_GATE_IN } from "./jumpRoute.js";
import { buildTrip, DEFAULT_TURNAROUND_MIN, MAX_TURNAROUND_MIN, clampTurnaround } from "./jumpPlan.js";
import { quoteHaul, normalizeRates, parseIsk, parseVolume, contractText, fmtIsk as fmtQuoteIsk, DEFAULT_RATES, canHaul } from "./jumpQuote.js";
import { ringDash } from "./chartGeom.js";
import RouteMap from "./JumpRouteMap.jsx";
import { readUrlParam, writeUrlParams } from "../lib/urlParams.js";
import { registerShareLookup } from "../lib/shareLink.js";
import { readLocationOnce } from "../lib/whTracking.js";
import { showToast } from "../lib/toast.js";
import { fmtIsk } from "../lib/format.js";

// Jump Planner (0.118.0) — cyno routes for jump freighters and capitals.
//
// The route is planned here in the browser, from a generated module of every
// k-space system's position, its NPC stations and every jump-capable hull
// (src/lib/jumpUniverse.js, loaded on first open as its own chunk). The server
// adds only what changes: 24h kills and jumps per system (/api/jump/activity),
// the corp's cyno spots (/api/jump/spots) and, since 0.120.0, where Lancer
// dreadnoughts were seen in the last week (/api/jump/lancers). See jumpLogic.js for the rules,
// jumpRoute.js for the search, jumpPlan.js for what the sections draw and
// jumpQuote.js for the hauling quote.
//
// The layout (0.119.0) is for a hauler who keeps it open: the trip's inputs
// in one bar, then 01 Route — totals, the stops and any gates — first, the
// quote beside the map, and everything secondary (a quieter route, swaps,
// where to land, the cyno spots) in ONE tabbed panel rather than four
// sections stacked under it.

let dataPromise = null;
/** The bundled universe, loaded once a page load (a failed load is retried). */
export function loadJumpData() {
  if (!dataPromise) {
    dataPromise = import("../lib/jumpUniverse.js")
      .then((mod) => ({ mod, u: buildUniverse(mod), hulls: mod.HULLS.map(hullFromRow) }))
      .catch((err) => {
        dataPromise = null;
        throw err;
      });
  }
  return dataPromise;
}

async function call(auth, path, init = {}) {
  const token = await auth.getAccessToken();
  const res = await fetch(path, {
    ...init,
    headers: { ...(init.body ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* empty */
  }
  if (!res.ok) {
    const err = new Error(body?.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return body;
}

const ACTIVITY_REFRESH_MS = 15 * 60 * 1000;

export default function JumpPlanner({ auth }) {
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let off = false;
    setLoadError(null);
    loadJumpData()
      .then((d) => !off && setData(d))
      .catch(() => !off && setLoadError("Couldn't load the map data — check your connection and try again."));
    return () => {
      off = true;
    };
  }, [attempt]);

  return (
    <div className={styles.page}>
      <PageHead />
      {loadError ? (
        <div className="errorBanner">
          {loadError}{" "}
          <button type="button" className={styles.btnGhost} onClick={() => setAttempt((n) => n + 1)}>
            ↻ Try again
          </button>
        </div>
      ) : !data ? (
        <SkeletonRows rows={8} label="Loading the map of New Eden" />
      ) : (
        <Planner auth={auth} data={data} />
      )}
    </div>
  );
}

// The one-line note that opens the view. Its name is the Routes inner tab
// right above it, under App's page header (0.161.0), so it carries no title.
export function PageHead() {
  return <p className={styles.pageNote}>Cyno routes for jump freighters and capitals — NPC stations and quiet systems first</p>;
}

function initialState(hulls, initial) {
  const urlShip = readUrlParam("ship");
  const shipName = initial?.ship ?? urlShip ?? readPref("ship", "Rhea");
  const hull = matchHull(hulls, shipName) ?? hulls.find((h) => h.group === "Jump Freighter") ?? hulls[0];
  const pref = readPref("skills", DEFAULT_SKILLS);
  const skills = skillsFromCode(initial?.sk ?? readUrlParam("sk"), pref) ?? {
    jdc: clampLevel(pref?.jdc, DEFAULT_SKILLS.jdc),
    jfc: clampLevel(pref?.jfc, DEFAULT_SKILLS.jfc),
    ship: clampLevel(pref?.ship, DEFAULT_SKILLS.ship),
  };
  const mid = initial?.mid ?? readUrlParam("mid") ?? readPref("mid", "stations");
  const rt = initial?.rt ?? readUrlParam("rt");
  return {
    hullName: hull?.name ?? null,
    skills,
    from: initial?.from ?? readUrlParam("from") ?? "",
    to: initial?.to ?? readUrlParam("to") ?? "",
    vias: initial?.vias ?? parseNameList(readUrlParam("via")),
    avoid: initial?.avoid ?? initialAvoid(readUrlParam("avoid"), readPref("avoid", [])),
    stationsOnly: mid !== "any",
    preferSpots: readPref("prefer", true) !== false,
    roundTrip: rt != null ? rt === "1" || rt === true : readPref("roundTrip", false) === true,
    turnaround: clampTurnaround(initial?.stay ?? readUrlParam("stay") ?? readPref("turnaround", DEFAULT_TURNAROUND_MIN)),
    landing: initial?.land ?? (readUrlParam("land") || null),
    landingBack: initial?.landb ?? (readUrlParam("landb") || null),
  };
}

const TABS = ["safer", "alts", "land", "spots"];

/** The planner once the data is loaded. `initial` overrides the URL (tests). */
export function Planner({ auth, data, initial = null }) {
  const { u, hulls, mod } = data;
  const [state, setState] = useState(() => initialState(hulls, initial));
  const [startFatigue, setStartFatigue] = useState(0);
  const [activity, setActivity] = useState({ payload: initial?.activity ?? null, error: null, loading: !initial?.activity, at: 0 });
  const [spots, setSpots] = useState({ list: initial?.spots ?? [], error: null, loading: !initial?.spots, viewer: null });
  const [lancers, setLancers] = useState({ payload: initial?.lancers ?? null, error: null, loading: !initial?.lancers });
  const [isoPrices, setIsoPrices] = useState(initial?.isoPrices ?? {});
  const [locating, setLocating] = useState(false);
  const [needsScope, setNeedsScope] = useState(false);
  const [view, setView] = useState("out");
  const [tab, setTabState] = useState(() => {
    const t = readPref("tab", "alts");
    return TABS.includes(t) ? t : "alts";
  });
  const [rates, setRatesState] = useState(() => normalizeRates(readPref("rates", null)));
  const [volumeText, setVolumeText] = useState(initial?.volume ?? "");
  const [collateralText, setCollateralText] = useState(initial?.collateral ?? "");
  const moreRef = useRef(null);

  const hull = hulls.find((h) => h.name === state.hullName) ?? null;
  // A different From or To is a different trip: a landing picked for the old
  // one would quietly steer the new one, so it is forgotten.
  const set = useCallback(
    (patch) =>
      setState((s) => {
        const p = typeof patch === "function" ? patch(s) : patch;
        const next = { ...s, ...p };
        const moved = (p.from !== undefined && p.from !== s.from) || (p.to !== undefined && p.to !== s.to);
        if (moved && !("landing" in p)) next.landing = null;
        if (moved && !("landingBack" in p)) next.landingBack = null;
        return next;
      }),
    [],
  );
  const setTab = useCallback((t) => {
    setTabState(t);
    writePref("tab", t);
  }, []);
  const setRates = useCallback((patch) => setRatesState((r) => normalizeRates({ ...r, ...patch })), []);
  useEffect(() => writePref("rates", rates), [rates]);

  // The header's Copy link packs the route into a short code (0.174.0); it
  // needs this universe to turn names into system IDs.
  useEffect(() => registerShareLookup(systemIdOf(u)), [u]);

  // URL: the route and how it was flown, so a link reproduces it.
  useEffect(() => {
    const routed = !!(state.from || state.to);
    writeUrlParams({
      from: state.from || null,
      to: state.to || null,
      via: formatNameList(state.vias) || null,
      avoid: formatNameList(state.avoid) || null,
      ship: routed && hull ? hull.name : null,
      sk: routed ? skillsCode(state.skills) : null,
      mid: state.stationsOnly ? null : "any",
      rt: state.roundTrip ? "1" : null,
      stay: state.roundTrip && state.turnaround !== DEFAULT_TURNAROUND_MIN ? state.turnaround : null,
      land: state.landing || null,
      landb: state.roundTrip && state.landingBack ? state.landingBack : null,
    });
  }, [state, hull]);

  // Per-browser preferences.
  useEffect(() => {
    if (hull) writePref("ship", hull.name);
    writePref("skills", state.skills);
    writePref("mid", state.stationsOnly ? "stations" : "any");
    writePref("prefer", state.preferSpots);
    writePref("roundTrip", state.roundTrip);
    writePref("turnaround", state.turnaround);
  }, [hull, state.skills, state.stationsOnly, state.preferSpots, state.roundTrip, state.turnaround]);

  // Activity: one read on open, again on return to the tab once it is stale.
  const loadActivity = useCallback(async () => {
    setActivity((a) => ({ ...a, loading: true }));
    try {
      const payload = await call(auth, "/api/jump/activity");
      setActivity({ payload, error: null, loading: false, at: Date.now() });
    } catch (err) {
      setActivity((a) => ({ ...a, error: err.message, loading: false, at: Date.now() }));
    }
  }, [auth]);
  // Lancer sightings (0.120.0): read with the activity, on the same clock.
  const loadLancers = useCallback(async () => {
    try {
      const payload = await call(auth, "/api/jump/lancers");
      setLancers({ payload, error: null, loading: false });
    } catch (err) {
      setLancers((l) => ({ ...l, error: err.message, loading: false }));
    }
  }, [auth]);
  const activityAt = useRef(0);
  activityAt.current = activity.at;
  useEffect(() => {
    if (initial?.activity) return undefined;
    loadActivity();
    if (!initial?.lancers) loadLancers();
    const onVisible = () => {
      if (!document.hidden && Date.now() - activityAt.current > ACTIVITY_REFRESH_MS) {
        loadActivity();
        loadLancers();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [loadActivity, loadLancers, initial]);

  // The corp's cyno spots.
  const loadSpots = useCallback(async () => {
    try {
      const body = await call(auth, "/api/jump/spots");
      setSpots({ list: body.spots || [], error: null, loading: false, viewer: body.viewer ?? null });
    } catch (err) {
      setSpots((s) => ({ ...s, error: err.message, loading: false }));
    }
  }, [auth]);
  useEffect(() => {
    if (!initial?.spots) loadSpots();
  }, [loadSpots, initial]);

  // Jita sell for the four isotopes, once — "—" when it can't be priced.
  useEffect(() => {
    if (initial) return undefined;
    let off = false;
    const ids = Object.keys(mod.ISOTOPES);
    call(auth, "/api/inventory/price-fit", {
      method: "POST",
      body: JSON.stringify({ fits: ids.map((id) => ({ key: id, items: [{ typeId: Number(id), qty: 1 }] })) }),
    })
      .then((body) => {
        if (off) return;
        const out = {};
        for (const id of ids) {
          const f = body?.fits?.[id];
          out[id] = f && !f.missing && f.total > 0 ? f.total : null;
        }
        setIsoPrices(out);
      })
      .catch(() => {});
    return () => {
      off = true;
    };
  }, [auth, mod, initial]);

  const spotIds = useMemo(() => new Set(spots.list.map((s) => s.systemId)), [spots.list]);
  const trip = useMemo(
    () =>
      buildTrip(u, {
        hull,
        skills: state.skills,
        from: state.from,
        vias: state.vias,
        to: state.to,
        avoid: state.avoid,
        stationsOnly: state.stationsOnly,
        preferSpots: state.preferSpots,
        spots: spotIds,
        activity: activity.payload,
        lancers: lancers.payload,
        startFatigue,
        isotopes: mod.ISOTOPES,
        isotopePrice: hull ? isoPrices[hull.fuelType] ?? null : null,
        turnaroundMin: state.turnaround,
        landing: state.landing,
        landingBack: state.landingBack,
        nowMs: initial?.nowMs,
      }),
    [u, hull, state, spotIds, activity.payload, lancers.payload, startFatigue, mod, isoPrices, initial],
  );
  const plan = trip.out;

  const hauling = canHaul(hull);
  const quote = useMemo(
    () =>
      plan.ok && hauling
        ? quoteHaul({
            volume: parseVolume(volumeText),
            collateral: parseIsk(collateralText),
            rates,
            out: plan.totals,
            back: trip.back?.ok ? trip.back.totals : null,
          })
        : null,
    [plan, hauling, trip.back, volumeText, collateralText, rates],
  );

  const onUse = useCallback((name, leg) => set((s) => ({ vias: [...s.vias.slice(0, leg), name, ...s.vias.slice(leg)] })), [set]);
  // The avoid list is saved for this browser only when the pilot edits it, so
  // following a link that carries its own list never replaces the saved one.
  const avoidEdited = useRef(false);
  useEffect(() => {
    if (avoidEdited.current) writePref("avoid", state.avoid);
  }, [state.avoid]);
  const editAvoid = useCallback(
    (fn) => {
      avoidEdited.current = true;
      set((s) => {
        const next = fn(s.avoid).slice(0, MAX_AVOID);
        return next.length === s.avoid.length && next.every((n, i) => n === s.avoid[i]) ? {} : { avoid: next };
      });
    },
    [set],
  );
  const onAvoid = useCallback((names) => editAvoid((list) => [...list, ...[names].flat().filter((n) => !list.includes(n))]), [editAvoid]);
  const onUnavoid = useCallback((name) => editAvoid((list) => list.filter((x) => x !== name)), [editAvoid]);
  const onTakeRoute = useCallback((use) => set({ vias: use.vias, landing: use.landing ?? null }), [set]);
  const onLand = useCallback((name, dir) => set(dir === "back" ? { landingBack: name } : { landing: name }), [set]);
  const onShowSafer = useCallback(() => {
    setTab("safer");
    moreRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  }, [setTab]);

  const onImport = useCallback(
    (text) => {
      const parsed = parseDotlanLink(text);
      if (!parsed) {
        showToast("That isn't a Dotlan jump-planner link (evemaps.dotlan.net/jump/…).");
        return false;
      }
      const h = matchHull(hulls, parsed.hullName);
      if (!h) showToast(`Dotlan's "${parsed.hullName}" isn't a hull we know — kept the ${hull?.name ?? "current ship"}.`);
      const names = parsed.systems;
      set({
        hullName: h ? h.name : state.hullName,
        skills: parsed.skills ?? state.skills,
        from: names[0],
        to: names[names.length - 1],
        vias: names.slice(1, -1),
      });
      return true;
    },
    [hulls, hull, set, state.hullName, state.skills],
  );

  const onMyLocation = useCallback(async () => {
    setLocating(true);
    const res = await readLocationOnce(auth);
    setLocating(false);
    if (res.needsScope) {
      setNeedsScope(true);
      return;
    }
    if (res.error) {
      showToast(res.error);
      return;
    }
    const i = indexOfId(u, res.systemId);
    if (i < 0) showToast("You're in wormhole space — jump drives don't work there.");
    else set({ from: u.name[i] });
  }, [auth, u, set]);

  const shown = state.roundTrip && view === "back" && trip.back?.ok ? "back" : "out";
  const viewPlan = shown === "back" ? trip.back : plan;

  const copy = useCallback((text, done) => {
    navigator.clipboard?.writeText(text).then(
      () => showToast(done),
      () => showToast("Couldn't copy — your browser blocked the clipboard."),
    );
  }, []);
  const onCopy = useCallback(() => {
    if (viewPlan.ok) copy(viewPlan.text, "Route copied — paste it into Discord.");
  }, [viewPlan, copy]);
  const onCopyContract = useCallback(
    (text) => copy(text, "Contract details copied — paste them into the contract or Discord."),
    [copy],
  );

  // Cyno spot writes.
  const onAddSpot = useCallback(
    async (system, note) => {
      try {
        await call(auth, "/api/jump/spots", { method: "POST", body: JSON.stringify({ system, note }) });
        showToast(`${system} added to the corp's cyno spots.`);
        await loadSpots();
        return true;
      } catch (err) {
        showToast(err.message);
        return false;
      }
    },
    [auth, loadSpots],
  );
  const onRemoveSpot = useCallback(
    async (spot) => {
      try {
        await call(auth, `/api/jump/spots/${spot.id}`, { method: "DELETE" });
        await loadSpots();
      } catch (err) {
        showToast(err.message);
      }
    },
    [auth, loadSpots],
  );
  const onNoteSpot = useCallback(
    async (spot, note) => {
      try {
        await call(auth, `/api/jump/spots/${spot.id}`, { method: "PATCH", body: JSON.stringify({ note }) });
        await loadSpots();
        return true;
      } catch (err) {
        showToast(err.message);
        return false;
      }
    },
    [auth, loadSpots],
  );

  const isotopeName = hull ? mod.ISOTOPES[hull.fuelType]?.[0] ?? "isotopes" : "isotopes";

  return (
    <>
      <ControlBar
        u={u}
        hulls={hulls}
        hull={hull}
        state={state}
        set={set}
        onAvoid={onAvoid}
        onUnavoid={onUnavoid}
        startFatigue={startFatigue}
        onStartFatigue={setStartFatigue}
        onMyLocation={onMyLocation}
        locating={locating}
        onImport={onImport}
        isotopeName={isotopeName}
      />
      {needsScope && (
        <div className={styles.notice}>
          Reading your location needs EVE's location permission, which this login didn't grant.{" "}
          <button type="button" className={styles.btnGhost} onClick={() => auth.login("member", { returnTab: "jump" })}>
            Log in again
          </button>
        </div>
      )}
      <ActivityLine activity={activity} />
      <LancerLine lancers={lancers} nowMs={initial?.nowMs} />
      <PlanBody
        trip={trip}
        shown={shown}
        roundTrip={state.roundTrip}
        onView={setView}
        hull={hull}
        isotopeName={isotopeName}
        onAvoid={onAvoid}
        onCopy={onCopy}
        onShowSafer={onShowSafer}
        onUse={onUse}
        u={u}
        activity={activity.payload}
        spotIds={spotIds}
        quote={quote}
        quoteInput={hauling ? { volumeText, setVolumeText, collateralText, setCollateralText, rates, setRates, onCopyContract } : null}
      />
      <MoreSection
        num={!plan.ok ? "01" : hauling ? "04" : "03"}
        refEl={moreRef}
        trip={trip}
        roundTrip={state.roundTrip}
        tab={tab}
        onTab={setTab}
        onTakeRoute={onTakeRoute}
        onUse={onUse}
        onAvoid={onAvoid}
        onLand={onLand}
        u={u}
        spots={spots}
        onAddSpot={onAddSpot}
        onRemoveSpot={onRemoveSpot}
        onNoteSpot={onNoteSpot}
      />
      <p className={styles.foot}>
        The planner sees NPC stations only — not citadels — and knows nothing of cyno jammers. Fatigue and reactivation are
        estimates from EVE University's published formula, at the fastest pace (each jump the moment the last timer ends).
        Fuel is rounded up, so it can read one isotope more than Dotlan.
      </p>
    </>
  );
}

// ── Control bar ──────────────────────────────────────────────────────────────

let fieldSeq = 0;
/**
 * A system name box with a type-ahead over the bundled names.
 *
 * It commits on a datalist pick, Enter or blur — never just because the text
 * typed so far happens to be a system's name: "Sosa" is a system, and so is
 * "Sosala", which a pilot typing the second would otherwise get the first of.
 * With `clearOnCommit` (the add-a-via box) only a real system is committed, so
 * a half-typed name left in the box never becomes a stop.
 */
export function SystemField({ u, value, onCommit, placeholder, label, clearOnCommit = false }) {
  const [text, setText] = useState(value ?? "");
  const [listId] = useState(() => `jump-sys-${++fieldSeq}`);
  useEffect(() => setText(value ?? ""), [value]);
  const suggestions = useMemo(() => searchNames(u, text), [u, text]);
  const commit = (raw) => {
    const next = fieldCommit(u, raw, { exactOnly: clearOnCommit });
    if (next == null) return;
    if (next !== (value ?? "")) onCommit(next);
    if (clearOnCommit) setText("");
  };
  return (
    <>
      <input
        className={styles.input}
        value={text}
        list={listId}
        placeholder={placeholder}
        aria-label={label}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => {
          setText(e.target.value);
          if (isPickEvent(e.nativeEvent?.inputType) && indexOfName(u, e.target.value) >= 0) commit(e.target.value);
        }}
        onBlur={() => commit(text)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit(text);
          }
        }}
      />
      <datalist id={listId}>
        {suggestions.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
    </>
  );
}

function LevelSelect({ value, onChange, label }) {
  return (
    <select className={styles.select} value={value} aria-label={label} onChange={(e) => onChange(Number(e.target.value))}>
      {[0, 1, 2, 3, 4, 5].map((n) => (
        <option key={n} value={n}>
          {roman(n)}
        </option>
      ))}
    </select>
  );
}

/**
 * The trip's inputs in two rows: WHERE (From, To, the stops) first, since it
 * changes every trip, then HOW (ship, skills, midpoints, round trip) — which a
 * hauler sets once and the page remembers.
 */
export function ControlBar({
  u, hulls, hull, state, set, onAvoid = () => {}, onUnavoid = () => {}, startFatigue, onStartFatigue, onMyLocation, locating, onImport, isotopeName,
}) {
  const groups = useMemo(() => {
    const out = new Map();
    for (const h of hulls) {
      if (!out.has(h.group)) out.set(h.group, []);
      out.get(h.group).push(h);
    }
    return [...out];
  }, [hulls]);
  const [dotlan, setDotlan] = useState("");
  const [howOpen, setHowOpen] = useState(false);
  const setSkill = (k) => (v) => set((s) => ({ skills: { ...s.skills, [k]: v } }));
  // On a phone the ship and options fold behind one line saying what they are
  // set to — they change rarely, and unfolded they fill a whole screen.
  const howSummary = [
    hull?.name ?? "no ship",
    `${roman(state.skills.jdc)}/${roman(state.skills.jfc)}${hasShipSkill(hull) ? `/${roman(state.skills.ship)}` : ""}`,
    state.stationsOnly ? "stations + spots" : "any low/null",
    state.roundTrip ? "round trip" : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className={styles.barWrap}>
      <div className={styles.bar} role="group" aria-label="Trip" data-how={howOpen ? "open" : "closed"}>
        <div className={styles.cell}>
          <span className={styles.cellLabel}>From</span>
          <span className={styles.cellValue}>
            <SystemField u={u} value={state.from} onCommit={(v) => set({ from: v })} placeholder="Where you are" label="From" />
            <button type="button" className={styles.btnGhost} onClick={onMyLocation} disabled={locating} title="Use the system your pilot is in">
              {locating ? "…" : "📍 Me"}
            </button>
          </span>
        </div>
        <div className={styles.cell}>
          <span className={styles.cellLabel}>To</span>
          <span className={styles.cellValue}>
            <SystemField u={u} value={state.to} onCommit={(v) => set({ to: v })} placeholder="Where you're going" label="To" />
            <button
              type="button"
              className={styles.btnGhost}
              title="Swap From and To"
              aria-label="Swap From and To"
              onClick={() => set((s) => ({ from: s.to, to: s.from, vias: [...s.vias].reverse() }))}
            >
              ⇄
            </button>
          </span>
        </div>
        <div className={styles.cell}>
          <span className={styles.cellLabel}>Via, in order</span>
          <span className={styles.cellValue}>
            {state.vias.map((v, i) => (
              <span key={`${v}-${i}`} className={styles.chip}>
                {v}
                <button type="button" className={styles.chipX} aria-label={`Remove ${v}`} onClick={() => set((s) => ({ vias: s.vias.filter((_, j) => j !== i) }))}>
                  ×
                </button>
              </span>
            ))}
            <SystemField
              u={u}
              value=""
              clearOnCommit
              onCommit={(v) => v && set((s) => ({ vias: [...s.vias, v] }))}
              placeholder="Add a stop"
              label="Add a via"
            />
          </span>
        </div>
        {/* 0.120.0: type a system to keep out of the trip — the jumps, the
            landing and the gates in. Remembered for this browser. */}
        <div className={styles.cell}>
          <span className={styles.cellLabel} title="Never stop, land or gate through these. Your own From, To and vias are still flown.">
            Avoid
          </span>
          <span className={styles.cellValue}>
            {state.avoid.map((a) => (
              <span key={a} className={`${styles.chip} ${styles.avoidChip}`}>
                {a}
                <button type="button" className={styles.chipX} aria-label={`Stop avoiding ${a}`} onClick={() => onUnavoid(a)}>
                  ×
                </button>
              </span>
            ))}
            <SystemField u={u} value="" clearOnCommit onCommit={(v) => v && onAvoid(v)} placeholder="A camped system" label="Avoid a system" />
          </span>
        </div>
        <button type="button" className={styles.howToggle} aria-expanded={howOpen} onClick={() => setHowOpen((v) => !v)}>
          <span className={styles.cellLabel}>Ship &amp; options</span>
          <span className={styles.howSummary}>
            {howSummary} <span aria-hidden="true">{howOpen ? "▴" : "▾"}</span>
          </span>
        </button>
        <div className={`${styles.cell} ${styles.howCell}`}>
          <span className={styles.cellLabel}>Ship</span>
          <span className={styles.cellValue}>
            <select className={styles.select} value={hull?.name ?? ""} aria-label="Ship" onChange={(e) => set({ hullName: e.target.value })}>
              {groups.map(([group, list]) => (
                <optgroup key={group} label={group}>
                  {list.map((h) => (
                    <option key={h.typeId} value={h.name}>
                      {h.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </span>
        </div>
        <div className={`${styles.cell} ${styles.howCell}`}>
          <span className={styles.cellLabel}>Skills</span>
          <span className={styles.cellValue}>
            <label className={styles.pair} title="Jump Drive Calibration — +20% range per level">
              JDC <LevelSelect value={state.skills.jdc} onChange={setSkill("jdc")} label="Jump Drive Calibration" />
            </label>
            <label className={styles.pair} title="Jump Fuel Conservation — −10% fuel per level">
              JFC <LevelSelect value={state.skills.jfc} onChange={setSkill("jfc")} label="Jump Fuel Conservation" />
            </label>
            {hasShipSkill(hull) && (
              <label className={styles.pair} title="Jump Freighters — another −10% fuel per level">
                JF <LevelSelect value={state.skills.ship} onChange={setSkill("ship")} label="Jump Freighters" />
              </label>
            )}
          </span>
        </div>
        <div className={`${styles.cell} ${styles.howCell}`}>
          <span className={styles.cellLabel}>Midpoints</span>
          <span className={styles.cellValue}>
            <span className={styles.seg} role="radiogroup" aria-label="Midpoints">
              <button type="button" role="radio" aria-checked={state.stationsOnly} className={state.stationsOnly ? styles.segOn : styles.segBtn} onClick={() => set({ stationsOnly: true })}>
                Stations + spots
              </button>
              <button type="button" role="radio" aria-checked={!state.stationsOnly} className={!state.stationsOnly ? styles.segOn : styles.segBtn} onClick={() => set({ stationsOnly: false })}>
                Any low/null
              </button>
            </span>
            <label className={styles.pair}>
              <input type="checkbox" checked={state.preferSpots} onChange={(e) => set({ preferSpots: e.target.checked })} /> Prefer our cyno spots
            </label>
          </span>
        </div>
        <div className={`${styles.cell} ${styles.howCell}`}>
          <span className={styles.cellLabel}>Trip</span>
          <span className={styles.cellValue}>
            <label className={styles.pair} title="Plan the way back too: fuel, jumps and fatigue for there and back">
              <input type="checkbox" checked={state.roundTrip} onChange={(e) => set({ roundTrip: e.target.checked })} /> ⇆ Round trip
            </label>
            {state.roundTrip ? (
              <label className={styles.pair} title="Time at the far end before the trip back — docking, loading, gating in and out. Fatigue wears off meanwhile.">
                stay
                <input
                  className={`${styles.input} ${styles.inputNum}`}
                  type="number"
                  min="0"
                  max={MAX_TURNAROUND_MIN}
                  value={state.turnaround}
                  aria-label="Minutes at the far end before the trip back"
                  onChange={(e) => set({ turnaround: clampTurnaround(e.target.value === "" ? 0 : e.target.value) })}
                />
                <span className={styles.faint}>min</span>
              </label>
            ) : null}
            <label className={styles.pair} title="Jump fatigue you already have, in minutes">
              fatigue now
              <input
                className={`${styles.input} ${styles.inputNum}`}
                type="number"
                min="0"
                max="300"
                value={startFatigue}
                aria-label="Jump fatigue you already have, in minutes"
                onChange={(e) => onStartFatigue(Math.max(0, Math.min(300, Number(e.target.value) || 0)))}
              />
              <span className={styles.faint}>min</span>
            </label>
          </span>
        </div>
      </div>
      <div className={styles.subBar}>
        <span>
          {hull ? (
            <>
              Range <b>{fmtLy(maxRange(hull, state.skills.jdc))} LY</b> · {fmtInt(fuelPerLy(hull, state.skills))} {isotopeName} per LY
              {hull.fuelBay > 0 ? <> · fuel bay {fmtInt(hull.fuelBay)} m³</> : null}
            </>
          ) : (
            "Pick a ship."
          )}
        </span>
        <form
          className={styles.importForm}
          onSubmit={(e) => {
            e.preventDefault();
            if (onImport(dotlan)) setDotlan("");
          }}
        >
          <input className={styles.input} value={dotlan} onChange={(e) => setDotlan(e.target.value)} placeholder="Paste a Dotlan jump link" aria-label="Dotlan jump link" />
          <button type="submit" className={styles.btnGhost} disabled={!dotlan.trim()}>
            Import
          </button>
        </form>
      </div>
    </div>
  );
}

// ── Notices ──────────────────────────────────────────────────────────────────

const eveHour = (iso) => (iso ? `${new Date(iso).toISOString().slice(11, 16)} EVE` : "—");

export function ActivityLine({ activity, nowMs = Date.now() }) {
  const p = activity.payload;
  if (activity.loading && !p) return <div className={styles.notice}>Reading the last 24 hours of kills and jumps…</div>;
  if (!p) {
    return (
      <div className={styles.notice}>
        <b>No activity reading</b>
        {activity.error ? ` (${activity.error})` : ""} — midpoints are ranked by distance only, and no quieter route can be judged.
      </div>
    );
  }
  const w = p.window;
  if (!w.killHours) {
    return (
      <div className={styles.notice}>
        <b>No kills hour has landed yet</b> — midpoints are ranked by distance only, and no quieter route can be judged.
      </div>
    );
  }
  if (lastHourStale(p, nowMs)) {
    const hours = Math.round((nowMs - Date.parse(p.lastHour)) / 3600_000);
    return (
      <div className={styles.notice}>
        <b>The activity reading is {hours} hours behind</b> — ship kills over {w.killHours} of 24 hours to {eveHour(w.to)}. "Last h"
        is left blank rather than called the last hour, and no stop is flagged for a recent kill.
      </div>
    );
  }
  return (
    <div className={styles.notice}>
      Activity: ship kills over the last <b>{w.killHours} of 24</b> hours EVE published and jumps over <b>{w.jumpHours}</b>, to{" "}
      {eveHour(w.to)}. "Last h" is that newest hour.
    </div>
  );
}

/**
 * Where the Lancer reading stands (0.120.0). Never silent: a planner that
 * shows no Lancer flags must say whether that is "none seen" or "not known".
 */
export function LancerLine({ lancers, nowMs = Date.now() }) {
  const p = lancers?.payload;
  // Loading is said in words, like the activity line: a route drawn before the
  // reading lands must not look like one with nothing flagged.
  if (lancers?.loading && !p) return <div className={styles.notice}>Reading where Lancer dreadnoughts were seen this week…</div>;
  if (!p) {
    return (
      <div className={styles.notice}>
        <b>No Lancer reading</b>
        {lancers?.error ? ` (${lancers.error})` : ""} — systems where Lancer dreadnoughts were seen aren't flagged.
      </div>
    );
  }
  const count = Object.keys(p.systems || {}).length;
  // No marker and no rows: the watch has never run. No marker but rows: a run
  // stored sightings and failed to record itself — the rows are still flagged.
  if (!p.fetchedAt && !count) {
    return <div className={styles.notice}>The Lancer watch hasn't run yet — no system is flagged until it has.</div>;
  }
  const behind = lancersStale(p, nowMs);
  return (
    <div className={styles.notice} data-stale={behind ? "1" : undefined}>
      <span className={styles.lancerKey}>⚠ Lancer</span> dreadnoughts seen in <b>{count}</b> system{count === 1 ? "" : "s"} over the last{" "}
      {p.windowDays ?? LANCER_WINDOW_DAYS} days (zKillboard, {p.fetchedAt ? `read ${agoText(Date.parse(p.fetchedAt), nowMs)}` : "last read time unknown"})
      {behind ? <b> — the reading is behind, so an unflagged system isn't cleared</b> : null}. Flagged systems weigh heavily in
      every route choice.
    </div>
  );
}

// ── The plan ─────────────────────────────────────────────────────────────────

/**
 * Everything the trip draws: 01 Route, then the hauling quote beside the map.
 * `shown` is the direction on screen ("out" | "back"); the way back exists
 * only with Round trip on.
 */
export function PlanBody({
  trip, shown = "out", roundTrip = false, onView = () => {}, hull, isotopeName, onAvoid, onCopy, onShowSafer = () => {}, onUse,
  u = null, activity = null, spotIds = null, quote = null, quoteInput = null,
}) {
  const plan = trip.out;
  if (plan.empty) {
    return (
      <div className={styles.empty}>
        Pick where you are and where you're going — or paste a Dotlan jump link — and the planner finds the fewest jumps,
        stopping at NPC stations and the corp's cyno spots, quietest first. A high-sec destination is fine for a jump
        freighter: it lands in low-sec and gates in.
      </div>
    );
  }
  if (!plan.ok) {
    return (
      <div className="errorBanner">
        {plan.error}
        {plan.hint ? <div className={styles.hint}>{plan.hint}</div> : null}
      </div>
    );
  }
  const viewPlan = shown === "back" && trip.back?.ok ? trip.back : plan;
  return (
    <div className={styles.body}>
      <RouteSection
        plan={viewPlan}
        out={plan}
        back={roundTrip ? trip.back : null}
        round={roundTrip ? trip.round : null}
        shown={shown}
        onView={onView}
        hull={hull}
        isotopeName={isotopeName}
        onAvoid={onAvoid}
        onCopy={onCopy}
        onShowSafer={onShowSafer}
      />
      {/* The quote is a jump freighter's (canHaul); for any other hull the map
          takes the whole row and the sections number on without a gap. */}
      <div className={quoteInput ? styles.duo : styles.solo}>
        {quoteInput ? <QuoteSection trip={trip} hull={hull} quote={quote} {...quoteInput} /> : null}
        {u ? <MapSection num={quoteInput ? "03" : "02"} plan={viewPlan} u={u} activity={activity} spotIds={spotIds} onUse={onUse} back={shown === "back"} /> : null}
      </div>
    </div>
  );
}

export function MapSection({ num = "03", plan, u, activity, spotIds, onUse, back = false }) {
  const names = [...plan.stops, ...(plan.gateEnd?.stops ?? [])].map((s) => s.name);
  return (
    <section className={`${styles.secBox} ${styles.mapSec}`} aria-label="Route map">
      <SectionHead num={num} title="Route map" meta={`${back ? "the way back · " : ""}${names[0]} → ${names[names.length - 1]}`} />
      <RouteMap u={u} plan={plan} range={plan.range} activity={activity} spots={spotIds} onUse={onUse} />
    </section>
  );
}

function SectionHead({ num, title, meta, aside, children }) {
  return (
    <div className={styles.secHead}>
      <span className={styles.secNum}>{num}</span>
      <h2 className={styles.secTitle}>{title}</h2>
      {meta ? <span className={styles.secMeta}>{meta}</span> : null}
      {aside ? <span className={styles.secAside}>{aside}</span> : null}
      {children ? <span className={styles.secActions}>{children}</span> : null}
    </div>
  );
}

// `children` (the via tag) goes inside the flex box, so it wraps with the name
// on a narrow table — a tag after it ran over the next column on a phone.
function SysName({ s, children = null }) {
  return (
    <span className={styles.sys}>
      <b>{s.name}</b>{" "}
      <span className={styles.sec} style={{ color: secColor(s.sec) }}>
        {fmtSec(s.sec)}
      </span>
      {s.spot ? (
        <span className={styles.spotTag} title="One of the corp's cyno spots">
          ◆ spot
        </span>
      ) : null}
      <span className={styles.region}>{s.region}</span>
      {s.lancer ? <LancerTag l={s.lancer} /> : null}
      {children}
    </span>
  );
}

/** The ⚠ Lancer chip: a word, a glyph and an age — never colour alone. */
export function LancerTag({ l }) {
  return (
    <span className={styles.lancerTag} data-recent={l.recent ? "1" : undefined} title={lancerTitle(l)}>
      ⚠ Lancer {l.ago}
    </span>
  );
}

function Stations({ list, listed = true }) {
  if (!listed) {
    return (
      <span className={styles.dim} title="High-sec stations aren't listed — no cyno can be lit there">
        —
      </span>
    );
  }
  if (!list?.length) return <span className={styles.dim}>none</span>;
  return (
    <span title={list.join("\n")} className={styles.stations}>
      {list.length}
    </span>
  );
}

const num = (v) => (v == null ? <span className={styles.dim}>—</span> : fmtInt(v));
function Kills({ a }) {
  if (a.kills24 == null) return <span className={styles.dim}>—</span>;
  return (
    <span className={a.kills24 > 0 ? styles.kills : undefined}>
      {a.kills24 > 0 ? "⚔ " : ""}
      {fmtInt(a.kills24)}
    </span>
  );
}
function LastHour({ a }) {
  if (a.killsLastHour == null) return <span className={styles.dim}>—</span>;
  return a.killsLastHour > 0 ? <span className={styles.hot}>⚔ {a.killsLastHour}</span> : <span className={styles.dim}>0</span>;
}

/**
 * The risk stripe (0.119.0): a coloured left edge on a row, by how busy the
 * system has been — never the only signal, since the row's own Kills 24h and
 * Last h columns carry the numbers and the edge's tooltip says them too.
 */
function RiskCell({ a, children, className }) {
  return (
    <td className={`${styles.riskCell} ${className ?? ""}`} data-risk={riskLevel(a)} title={riskTitle(a)}>
      {children}
    </td>
  );
}

export function RiskLegend() {
  return (
    <div className={styles.riskLegend} aria-label="What the coloured row edges mean">
      <span className={styles.legendHead}>Row edge:</span>
      {["quiet", "some", "busy", "unknown"].map((k) => (
        <span key={k} className={styles.riskKey}>
          <span className={styles.riskSw} data-risk={k} aria-hidden="true" />
          {RISK_LABELS[k]}
        </span>
      ))}
    </div>
  );
}

// A gauge's ring: a share of EVE's cap, in the tile's family colour.
function MiniRing({ fraction, label }) {
  const size = 30;
  const stroke = 4;
  const r = (size - stroke) / 2;
  const { dash } = ringDash(fraction, r);
  return (
    <svg className={styles.ring} width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label}>
      <circle cx={size / 2} cy={size / 2} r={r} className={styles.ringTrack} strokeWidth={stroke} fill="none" />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        className={styles.ringArc}
        strokeWidth={stroke}
        fill="none"
        strokeLinecap="round"
        strokeDasharray={dash}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
    </svg>
  );
}

// A thin bar under a table figure: the same share of the cap as the ring.
function CapBar({ value, cap }) {
  if (value == null || !Number.isFinite(value)) return null;
  const pct = Math.max(0, Math.min(100, (value / cap) * 100));
  return (
    <span className={styles.capBar} aria-hidden="true">
      <span style={{ width: `${pct}%` }} />
    </span>
  );
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function RouteSection({ plan, out = plan, back = null, round = null, shown = "out", onView = () => {}, hull, isotopeName, onAvoid, onCopy, onShowSafer = () => {} }) {
  const showRound = !!round;
  const t = showRound ? round : plan.totals;
  const o = out.totals;
  const b = back?.ok ? back.totals : null;
  const gateEnd = plan.gateEnd;
  const backTo = back?.ok ? lastName(back) : null;
  // Every tile's sub-line is at most two set lines (each one line, never
  // wrapped), so the six numbers sit on one baseline at every width.
  const jumpsSub = showRound
    ? [`${o.jumps} out · ${b.jumps} back`, t.gates ? `+ ${plural(t.gates, "gate")} into high-sec` : null]
    : [gateEnd ? `then ${plural(gateEnd.gates, "gate")}` : null, t.byGate == null ? "no stargate route" : `${fmtInt(t.byGate)} by stargate`];
  const bayText =
    t.m3 != null
      ? [`${fmtInt(t.m3)} m³${showRound ? " both ways" : ""}`, t.fitsBay == null ? null : t.fitsBay ? `fits the ${fmtInt(hull.fuelBay)} m³ fuel bay` : `more than the ${fmtInt(hull.fuelBay)} m³ fuel bay`]
      : null;
  const atCap = t.arrivalFatigueMin >= FATIGUE_CAP_MIN - 0.5;
  return (
    <section className={styles.secBox} aria-labelledby="jump-route">
      <SectionHead
        num="01"
        title={<span id="jump-route">Route</span>}
        meta={
          showRound
            ? `there and back · ${plural(t.jumps, "jump")} · ${fmtLy(t.ly)} LY`
            : `${plural(plan.totals.jumps, "jump")}${gateEnd ? ` + ${plural(gateEnd.gates, "gate")}` : ""} · ${fmtLy(plan.totals.ly)} LY`
        }
      >
        {back ? (
          <span className={styles.seg} role="tablist" aria-label="Which way">
            <button type="button" role="tab" aria-selected={shown === "out"} className={shown === "out" ? styles.segOn : styles.segBtn} onClick={() => onView("out")}>
              → There
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={shown === "back"}
              disabled={!back.ok}
              title={back.ok ? `The way back, ${backTo ? `to ${backTo}` : ""}` : back.error}
              className={shown === "back" ? styles.segOn : styles.segBtn}
              onClick={() => onView("back")}
            >
              ← Back
            </button>
          </span>
        ) : null}
        <button type="button" className={styles.btnSolid} onClick={onCopy} title={`Copy ${shown === "back" ? "the way back" : "the route"} as text for Discord`}>
          ⧉ Copy route
        </button>
        {plan.dotlan ? (
          <a className={styles.btnGhost} href={plan.dotlan} target="_blank" rel="noopener noreferrer" title="The jumps on Dotlan, to cross-check">
            Dotlan ↗
          </a>
        ) : null}
      </SectionHead>
      <div className={styles.totals}>
        <Tile fam="distance" label="Jumps" value={t.jumps} sub={jumpsSub} title={GATE_NOTE} />
        <Tile fam="distance" label="Light years" value={fmtLy(t.ly)} sub={showRound ? `${fmtLy(o.ly)} out · ${fmtLy(b.ly)} back` : null} />
        <Tile fam="fuel" label={isotopeName} value={fmtInt(t.fuel)} sub={bayText} warn={t.fitsBay === false} />
        <Tile
          fam="fuel"
          label="Fuel at Jita sell"
          value={t.isk == null ? "—" : `${fmtIsk(t.isk)} ISK`}
          sub={t.isk == null ? "not priced" : showRound ? `${fmtIsk(o.isk)} out · ${fmtIsk(b.isk)} back` : null}
        />
        <Tile
          fam="time"
          label="Waiting between jumps"
          value={fmtMinutes(t.waitMin)}
          sub={[`longest ${fmtMinutes(t.longestWaitMin)} of a ${REACTIVATION_CAP_MIN}m max`, showRound ? `+ ${fmtMinutes(t.turnaroundMin)} at the far end` : null]}
          ring={{ fraction: t.longestWaitMin / REACTIVATION_CAP_MIN, label: `Longest wait ${fmtMinutes(t.longestWaitMin)} of the ${REACTIVATION_CAP_MIN} minute maximum` }}
          title="The ring is the longest single wait against the 30-minute reactivation cap."
        />
        <Tile
          fam="time"
          label={showRound ? "Fatigue when home" : "Fatigue on arrival"}
          value={fmtMinutes(t.arrivalFatigueMin)}
          sub={[
            atCap ? "at the 5h cap · estimate" : "of a 5h max · estimate",
            !atCap && t.peakFatigueMin > t.arrivalFatigueMin + 0.5 ? `peak ${fmtMinutes(t.peakFatigueMin)} on the way` : null,
          ]}
          ring={{ fraction: t.arrivalFatigueMin / FATIGUE_CAP_MIN, label: `Fatigue ${fmtMinutes(t.arrivalFatigueMin)} of the 5 hour maximum` }}
          warn={atCap}
          title="The ring is jump fatigue against EVE's 5-hour cap."
        />
      </div>
      {plan.lancers?.length ? <LancerAlert list={plan.lancers} onAvoid={onAvoid} /> : null}
      {shown === "out" && out.safer?.status === "shown" ? (
        <div className={styles.callout}>
          <span>
            <b>A quieter route</b> ({saferHead(out.safer.options[0])}) avoids{" "}
            {out.safer.avoids.length ? <b>{listNames(out.safer.avoids)}</b> : "the busiest stops"}
            {/* Only the systems the planner picked can be avoided — the pilot's
                own From, To and vias are flown on every option. */}
            {out.safer.options[0].lancer === false && plan.lancers?.some((l) => l.avoidable) ? " and every Lancer sighting the planner had picked" : ""}.
            {out.safer.options.length > 1 ? ` ${out.safer.options.length} options, up to ${plural(out.safer.options.at(-1).extra, "more jump")}.` : ""}
          </span>
          <button type="button" className={styles.btnGhost} onClick={onShowSafer}>
            Show {out.safer.options.length > 1 ? "them" : "it"} ↓
          </button>
        </div>
      ) : null}
      {back && !back.ok ? <div className={styles.callout}>The way back can't be planned: {back.error}</div> : null}
      {gateEnd?.ignored ? (
        <div className={styles.callout}>
          {gateEnd.ignored} can't be the landing for this trip (out of reach, more than {MAX_GATE_IN} gates out, avoided, or its way in
          would pass through low-sec) — landing at{" "}
          <b>{gateEnd.landing}</b> instead.
        </div>
      ) : null}
      <div className={styles.tableWrap}>
        <table className={`uiTable ${styles.table}`}>
          <thead>
            <tr>
              <th>#</th>
              <th>System</th>
              <th data-fam="distance">Jump</th>
              <th data-fam="fuel">Fuel</th>
              <th data-fam="time">Then wait<InfoTip>How long until the jump drive can be used again (30m max)</InfoTip></th>
              <th data-fam="time">Fatigue<InfoTip>Jump fatigue after this jump (5h max)</InfoTip></th>
              <th title="NPC stations — hover for names">Stations</th>
              <th>Kills 24h<InfoTip>Ship kills, last 24 hours</InfoTip></th>
              <th>Last h<InfoTip>Ship kills in the last hour</InfoTip></th>
              <th>Jumps 24h<InfoTip>Ship jumps through the system, last 24 hours</InfoTip></th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {plan.stops.map((s, k) => {
              const leg = k > 0 ? plan.legs[k - 1] : null;
              return (
                <tr key={`${s.id}-${k}`} className={styles.row} data-role={s.role}>
                  <RiskCell a={s.activity} className={styles.dim}>
                    {k === 0 ? "▸" : k}
                  </RiskCell>
                  <td className={styles.sysCell}>
                    <SysName s={s}>
                      {s.role === "via" ? <span className={styles.viaTag}>via</span> : null}
                      {s.land ? (
                        <span className={styles.landTag} title="Your cyno lands here; then gate the rest of the way">
                          land
                        </span>
                      ) : null}
                    </SysName>
                  </td>
                  <td>
                    {leg ? (
                      <>
                        {fmtLy(leg.ly)} LY
                        {leg.borderline ? (
                          <span className={styles.borderline} title="Within 0.01 LY of your range — EVE measures to the meter">
                            {" "}
                            ⚠ tight
                          </span>
                        ) : null}
                        <span className={styles.gateCount} title={GATE_NOTE}>
                          {leg.gates == null ? "no gate route" : `${fmtInt(leg.gates)} gate${leg.gates === 1 ? "" : "s"}`}
                        </span>
                      </>
                    ) : (
                      <span className={styles.dim}>start</span>
                    )}
                  </td>
                  <td>{leg ? fmtInt(leg.fuel) : ""}</td>
                  <td>
                    {leg && k < plan.stops.length - 1 ? (
                      <>
                        {fmtMinutes(leg.reactivationMin)}
                        <CapBar value={leg.reactivationMin} cap={REACTIVATION_CAP_MIN} />
                      </>
                    ) : (
                      ""
                    )}
                  </td>
                  <td>
                    {leg ? (
                      <>
                        {fmtMinutes(leg.fatigueAfterMin)}
                        <CapBar value={leg.fatigueAfterMin} cap={FATIGUE_CAP_MIN} />
                      </>
                    ) : (
                      ""
                    )}
                  </td>
                  <td>
                    <Stations list={s.stations} listed={s.stationsListed} />
                  </td>
                  <td>
                    <Kills a={s.activity} />
                  </td>
                  <td>
                    <LastHour a={s.activity} />
                  </td>
                  <td>{num(s.activity.jumps24)}</td>
                  <td className={styles.actions}>
                    {(s.role === "stop" && shown === "out") || s.role === "land" ? (
                      <button type="button" className={styles.btnGhost} onClick={() => onAvoid(s.name)} title={s.role === "land" ? `Land somewhere else, and never gate through ${s.name}` : `Plan around ${s.name}`}>
                        ✕ avoid
                      </button>
                    ) : null}
                  </td>
                </tr>
              );
            })}
            {gateEnd ? (
              <>
                <tr className={styles.gateHead}>
                  <td colSpan={11}>
                    Then by stargate — {plural(gateEnd.gates, "gate")} from {gateEnd.landing} into {gateEnd.stops[gateEnd.stops.length - 1].name},
                    all high-sec
                    {gateEnd.kills24 != null ? (
                      <span className={styles.dim}>
                        {" "}
                        · ⚔ {fmtInt(gateEnd.kills24)} ship kill{gateEnd.kills24 === 1 ? "" : "s"} in 24 h on the way in
                      </span>
                    ) : null}
                  </td>
                </tr>
                {gateEnd.stops.map((s, k) => (
                  <tr key={`g${s.id}`} className={styles.row} data-role={s.role}>
                    <RiskCell a={s.activity} className={styles.dim}>
                      {s.role === "to" ? "■" : "·"}
                    </RiskCell>
                    <td className={styles.sysCell}>
                      <SysName s={s} />
                    </td>
                    <td>
                      <span className={styles.gateHop}>gate {k + 1}</span>
                    </td>
                    <td />
                    <td />
                    <td />
                    <td>
                      <Stations list={s.stations} listed={s.stationsListed} />
                    </td>
                    <td>
                      <Kills a={s.activity} />
                    </td>
                    <td>
                      <LastHour a={s.activity} />
                    </td>
                    <td>{num(s.activity.jumps24)}</td>
                    <td className={styles.actions}>
                      {s.role === "gate" ? (
                        <button type="button" className={styles.btnGhost} onClick={() => onAvoid(s.name)} title={`Gate in another way, never through ${s.name}`}>
                          ✕ avoid
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </>
            ) : null}
          </tbody>
        </table>
      </div>
      <RiskLegend />
    </section>
  );
}

/** "+1 jump, landing in Tama" / "same jumps, landing in Decon" — against the route on screen. */
function saferHead(o) {
  return `${jumpDeltaLabel(o.delta)}${o.landing ? `, landing in ${o.landing}` : ""}`;
}

/** Up to four names, then "and N more". */
function listNames(names, max = 4) {
  return names.length <= max ? names.join(", ") : `${names.slice(0, max).join(", ")} and ${names.length - max} more`;
}

/**
 * The route's Lancer alert (0.120.0): every system on the trip a Lancer was
 * seen in, newest sighting first, and one click to avoid the ones the planner
 * chose. The pilot's own From, To and vias are named but can't be avoided here.
 */
export function LancerAlert({ list, onAvoid }) {
  const avoidable = list.filter((l) => l.avoidable).map((l) => l.name);
  const sorted = [...list].sort((a, b) => (b.lancer.lastMs ?? 0) - (a.lancer.lastMs ?? 0));
  return (
    <div className={`${styles.callout} ${styles.lancerAlert}`} role="alert">
      <span>
        <span className={styles.lancerKey}>⚠ Lancer</span> dreadnoughts were seen on this trip in the last {LANCER_WINDOW_DAYS} days:{" "}
        {sorted.map((l, k) => (
          <React.Fragment key={l.id}>
            {k ? ", " : ""}
            <b title={lancerTitle(l.lancer)}>{l.name}</b> <span className={styles.dim}>({l.lancer.ago}{l.avoidable ? "" : `, your ${l.role === "via" ? "via" : l.role === "from" ? "start" : "destination"}`})</span>
          </React.Fragment>
        ))}
        .
      </span>
      {avoidable.length ? (
        <button type="button" className={styles.btnGhost} onClick={() => onAvoid(avoidable)} title={`Plan around ${avoidable.join(", ")}`}>
          ✕ Avoid {avoidable.length === 1 ? avoidable[0] : `all ${avoidable.length}`}
        </button>
      ) : null}
    </div>
  );
}

function lastName(plan) {
  const g = plan.gateEnd?.stops;
  return g?.length ? g[g.length - 1].name : plan.stops[plan.stops.length - 1].name;
}

// What the gate counts mean, on hover.
const GATE_NOTE =
  "Stargate jumps between the two systems by the shortest gate route, as EVE counts them — but never through Zarzakh, whose gates lock you to the one you came in by.";

// A tile's colour says what KIND of number it is (distance / fuel / time) —
// identity, never how good the number is; that is `warn`'s job. The order of
// the families across the row is validated (see the stylesheet's Totals block).
//
// Three fixed rows so a row of tiles lines up whatever each one says: a
// one-line label, a value row of one height (a gauge's ring hangs to the left
// of the number, so every number is centred on its tile), and up to two
// sub-lines, each held to one line. `sub` is a string or a list of lines.
function Tile({ label, value, sub, warn = false, title, fam, ring = null }) {
  const lines = (Array.isArray(sub) ? sub : [sub]).filter(Boolean);
  return (
    <div className={styles.tile} data-fam={fam} data-warn={warn ? "1" : undefined} title={title}>
      <span className={styles.tileLabel}>{label}</span>
      <span className={styles.tileMain}>
        {ring ? <MiniRing fraction={ring.fraction} label={ring.label} /> : null}
        <span className={styles.tileValue}>{value}</span>
      </span>
      <span className={styles.tileSub}>
        {lines.map((l) => (
          <span key={l} className={styles.tileSubLine}>
            {l}
          </span>
        ))}
      </span>
    </div>
  );
}

// ── Hauling quote ────────────────────────────────────────────────────────────

const RATE_FIELDS = [
  { key: "perJump", label: "Per jump", unit: "ISK", step: 500_000 },
  { key: "perM3", label: "Per m³", unit: "ISK", step: 50 },
  { key: "collateralPct", label: "Collateral", unit: "%", step: 0.25 },
  { key: "minimum", label: "Minimum", unit: "ISK", step: 5_000_000 },
  { key: "roundTo", label: "Round up to", unit: "ISK", step: 1_000_000 },
];

/**
 * 02 Hauling quote (0.119.0): what to charge for a courier run on this route.
 * Volume and collateral are per job and never saved; the rates are the
 * hauler's own, remembered in this browser.
 */
export function QuoteSection({
  trip, hull, quote, volumeText, setVolumeText, collateralText, setCollateralText, rates, setRates, onCopyContract,
}) {
  const out = trip.out;
  const volume = parseVolume(volumeText);
  const collateral = parseIsk(collateralText);
  const volBad = volumeText.trim() !== "" && volume == null;
  const collBad = collateralText.trim() !== "" && collateral == null;
  const fromName = out.stops[0].name;
  const toName = lastName(out);
  const text = quote ? contractText({ fromName, toName, hull, out: out.totals, quote, volume, collateral }) : "";
  return (
    <section className={`${styles.secBox} ${styles.quoteSec}`} aria-labelledby="jump-quote">
      <SectionHead num="02" title={<span id="jump-quote">Hauling quote</span>} meta={`${fromName} → ${toName}`} />
      <div className={styles.quoteBody}>
        <div className={styles.quoteInputs}>
          <label className={styles.field}>
            <span className={styles.cellLabel}>Cargo</span>
            <span className={styles.fieldRow}>
              <input
                className={`${styles.input} ${styles.inputMid}`}
                inputMode="decimal"
                value={volumeText}
                onChange={(e) => setVolumeText(e.target.value)}
                placeholder="e.g. 60,000"
                aria-label="Cargo volume in cubic meters"
                aria-invalid={volBad || undefined}
              />
              <span className={styles.faint}>m³</span>
            </span>
          </label>
          <label className={styles.field}>
            <span className={styles.cellLabel}>Collateral</span>
            <span className={styles.fieldRow}>
              <input
                className={`${styles.input} ${styles.inputMid}`}
                value={collateralText}
                onChange={(e) => setCollateralText(e.target.value)}
                placeholder="e.g. 2.5b"
                aria-label="Collateral in ISK — 2.5b, 800m and 1,250,000 all work"
                aria-invalid={collBad || undefined}
              />
              <span className={styles.faint}>ISK</span>
            </span>
          </label>
        </div>
        {volBad || collBad ? <div className={styles.quoteWarn}>{volBad ? "Cargo is a number of m³. " : ""}{collBad ? "Collateral reads like 2.5b, 800m or 1,250,000." : ""}</div> : null}
        {quote ? (
          <>
            <div className={styles.reward}>
              <span className={styles.rewardLabel}>Reward</span>
              {quote.ready ? (
                <>
                  <span className={styles.rewardValue}>{fmtInt(quote.reward)} ISK</span>
                  <span className={styles.rewardSub}>
                    {fmtQuoteIsk(quote.reward)}
                    {quote.perM3 != null ? ` · ${fmtInt(quote.perM3)} ISK per m³` : ""}
                    {quote.minimumApplied ? " · the minimum" : ""}
                  </span>
                </>
              ) : (
                <>
                  <span className={`${styles.rewardValue} ${styles.dim}`}>—</span>
                  <span className={styles.rewardSub}>
                    Enter the {quote.missing.join(" and the ")}
                    {quote.missing.includes("collateral") ? " (0 for none)" : ""} to see the reward.
                  </span>
                </>
              )}
            </div>
            {quote.incomplete ? (
              <div className={styles.quoteWarn}>Fuel isn't priced right now — the reward leaves it out. Add it yourself, or try again shortly.</div>
            ) : null}
            {quote.backMissing ? <div className={styles.quoteWarn}>The way back can't be planned, so only the way there is charged.</div> : null}
            <ul className={styles.quoteLines} aria-label="How the reward is made">
              {quote.lines.map((l) => (
                <li key={l.key} data-fam={l.key === "fuel" ? "fuel" : l.key === "jumps" ? "distance" : undefined}>
                  <span className={styles.qlLabel}>{l.label}</span>
                  <span className={styles.qlAmount}>
                    {l.amount == null ? <span className={styles.dim}>{l.key === "fuel" ? "not priced" : "—"}</span> : `${fmtQuoteIsk(l.amount)} ISK`}
                  </span>
                  <span className={styles.qlDetail}>{l.detail}</span>
                </li>
              ))}
              {quote.minimumApplied ? (
                <li>
                  <span className={styles.qlLabel}>Minimum</span>
                  <span className={styles.qlAmount}>{fmtQuoteIsk(quote.rates.minimum)} ISK</span>
                  <span className={styles.qlDetail}>the lines above add up to {fmtQuoteIsk(quote.subtotal)} ISK</span>
                </li>
              ) : null}
            </ul>
            <details className={styles.rates}>
              <summary>
                Your rates <span className={styles.faint}>— saved in this browser</span>
              </summary>
              <div className={styles.rateGrid}>
                {RATE_FIELDS.map((f) => (
                  <label key={f.key} className={styles.field}>
                    <span className={styles.cellLabel}>{f.label}</span>
                    <span className={styles.fieldRow}>
                      <input
                        className={`${styles.input} ${styles.inputMid}`}
                        type="number"
                        min="0"
                        step={f.step}
                        value={rates[f.key]}
                        onChange={(e) => setRates({ [f.key]: e.target.value === "" ? 0 : Number(e.target.value) })}
                        aria-label={`${f.label}, ${f.unit}`}
                      />
                      <span className={styles.faint}>{f.unit}</span>
                    </span>
                  </label>
                ))}
              </div>
              <div className={styles.rateChecks}>
                <label className={styles.pair}>
                  <input type="checkbox" checked={rates.fuel} onChange={(e) => setRates({ fuel: e.target.checked })} /> Charge the fuel at Jita sell
                </label>
                <label className={styles.pair}>
                  <input type="checkbox" checked={rates.back} onChange={(e) => setRates({ back: e.target.checked })} /> Charge the trip back (fuel and jumps)
                </label>
                <button type="button" className={styles.linkBtn} onClick={() => setRates({ ...DEFAULT_RATES })}>
                  reset to defaults
                </button>
              </div>
            </details>
            <div className={styles.take} aria-label="What you keep">
              <div className={styles.takeTile}>
                <span className={styles.cellLabel}>Your take</span>
                <span className={styles.takeValue}>{quote.take == null ? "—" : `${fmtQuoteIsk(quote.take)} ISK`}</span>
                <span className={styles.takeSub}>
                  {!quote.ready
                    ? "needs the reward"
                    : quote.take == null
                      ? "fuel not priced"
                      : `reward less ${fmtQuoteIsk(quote.fuelCost)} of fuel${quote.chargedJumps && quote.rates.back && trip.back?.ok ? ", there and back" : ""}`}
                </span>
              </div>
              <div className={styles.takeTile}>
                <span className={styles.cellLabel}>Per jump</span>
                <span className={styles.takeValue}>{quote.takePerJump == null ? "—" : `${fmtQuoteIsk(quote.takePerJump)} ISK`}</span>
                <span className={styles.takeSub}>{`over ${quote.chargedJumps} jump${quote.chargedJumps === 1 ? "" : "s"}`}</span>
              </div>
            </div>
            <div className={styles.contractBox}>
              <span className={styles.cellLabel}>Contract — what Copy gives you</span>
              <pre className={styles.contractText}>{text}</pre>
              <button
                type="button"
                className={styles.btnSolid}
                disabled={!quote.ready}
                title={quote.ready ? undefined : "Enter the cargo and collateral first"}
                onClick={() => onCopyContract(text)}
              >
                ⧉ Copy contract details
              </button>
            </div>
          </>
        ) : null}
      </div>
    </section>
  );
}

// ── 04: the secondary panels, one at a time ──────────────────────────────────

/**
 * Everything a hauler reaches for now and then, in one tabbed panel: the
 * quieter +1 route, swaps for each stop, where to land before gating in, and
 * the corp's cyno spots. One panel instead of four stacked sections is what
 * keeps the page short. `tab` is remembered; a tab that doesn't apply falls
 * back to the alternatives (or the spots, with no route).
 */
export function MoreSection({
  num = "04",
  refEl = null, trip, roundTrip = false, tab, onTab, onTakeRoute, onUse, onAvoid, onLand, u, spots, onAddSpot, onRemoveSpot, onNoteSpot,
}) {
  const plan = trip.out;
  const ok = !!plan.ok;
  const back = roundTrip && trip.back?.ok ? trip.back : null;
  const hasLanding = ok && (!!plan.gateEnd || !!back?.gateEnd);
  const tabs = [
    ok && { key: "safer", label: "Quieter routes", badge: plan.safer?.status === "shown" ? "●" : null },
    ok && { key: "alts", label: "Midpoint swaps", badge: plan.alternatives.length ? String(plan.alternatives.length) : null },
    hasLanding && { key: "land", label: "Where to land", badge: null },
    { key: "spots", label: "Our cyno spots", badge: spots.loading ? null : String(spots.list.length) },
  ].filter(Boolean);
  const current = tabs.some((t) => t.key === tab) ? tab : ok ? "alts" : "spots";
  const panelId = "jump-more-panel";
  return (
    <section className={styles.secBox} aria-label="More" ref={refEl}>
      <div className={styles.secHead}>
        <span className={styles.secNum}>{num}</span>
        <div className={styles.tabs} role="tablist" aria-label="More for this route">
          {tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              id={`jump-tab-${t.key}`}
              aria-selected={current === t.key}
              aria-controls={panelId}
              className={current === t.key ? styles.tabOn : styles.tab}
              onClick={() => onTab(t.key)}
            >
              {t.label}
              {t.badge ? <span className={t.badge === "●" ? styles.tabDot : styles.tabBadge}>{t.badge}</span> : null}
            </button>
          ))}
        </div>
      </div>
      <div role="tabpanel" id={panelId} aria-labelledby={`jump-tab-${current}`}>
        {roundTrip && current !== "spots" && current !== "land" ? (
          <div className={styles.panelNote}>For the way there — the way back flies the same stops in reverse.</div>
        ) : null}
        {current === "safer" ? <SaferPanel plan={plan} onTakeRoute={onTakeRoute} /> : null}
        {current === "alts" ? <AlternativesPanel plan={plan} onUse={onUse} onAvoid={onAvoid} /> : null}
        {current === "land" ? <LandingPanel out={plan} back={back} onLand={onLand} onAvoid={onAvoid} /> : null}
        {current === "spots" ? <SpotsPanel u={u} spots={spots} onAdd={onAddSpot} onRemove={onRemoveSpot} onNote={onNoteSpot} /> : null}
      </div>
    </section>
  );
}

export function SaferPanel({ plan, onTakeRoute }) {
  const s = plan.safer;
  if (s.status === "unknown") return <div className={styles.empty}>No activity reading — a quieter route can't be judged.</div>;
  if (s.status !== "shown") {
    return (
      <div className={styles.empty}>
        No route up to {plural(s.maxExtra ?? 3, "jump")} longer{plan.gateEnd ? ", landing anywhere," : ""} is clearly quieter than this one.
        {plan.lancers?.some((l) => l.avoidable) ? " Avoid the Lancer systems above to plan around them anyway." : " Avoid a system to plan around it anyway."}
      </div>
    );
  }
  return (
    <>
      <div className={styles.panelNote}>
        The quietest trip with each extra jump, up to {plural(s.maxExtra, "jump")} more{plan.gateEnd ? " — landing anywhere, its gates in counted" : ""} —
        shown only when it is clearly quieter than every shorter one. Risk counts ship kills, a kill in the last hour five
        times, and a Lancer sighting like 40 kills (100 within a day).
      </div>
      {s.options.map((o, k) => (
        <SaferOption key={`${o.extra}-${k}`} o={o} shownRisk={s.shownRisk} onTakeRoute={onTakeRoute} />
      ))}
    </>
  );
}

function SaferOption({ o, shownRisk, onTakeRoute }) {
  const stops = [...o.route.stops, ...o.gateStops];
  return (
    <div className={styles.altGroup}>
      <div className={styles.saferLine}>
        <b>
          {jumpDeltaLabel(o.delta)} · {plural(o.route.totals.jumps, "jump")}
          {o.gates != null ? ` + ${plural(o.gates, "gate")}` : ""} · {fmtLy(o.route.totals.ly)} LY
        </b>
        {o.landing ? <> · lands in <b>{o.landing}</b></> : null} —{" "}
        {o.avoids.length ? (
          <>
            avoids <b>{listNames(o.avoids)}</b>.{" "}
          </>
        ) : null}
        Risk {fmtInt(o.risk)}, against {fmtInt(shownRisk)} for the route above.
      </div>
      <ol className={styles.saferList}>
        {stops.map((st, k) => (
          <li key={`${st.id}-${k}`} data-risk={riskLevel(st.activity)} data-role={st.role}>
            <SysName s={st}>{st.role === "land" ? <span className={styles.landTag}>land</span> : null}</SysName>
            {st.role === "gate" || (st.role === "to" && o.gateStops.length) ? (
              <span className={styles.dim}> · gate</span>
            ) : k > 0 && o.route.legs[k - 1] ? (
              <span className={styles.dim}> · {fmtLy(o.route.legs[k - 1].ly)} LY</span>
            ) : null}
            {st.role !== "from" ? (
              <span className={styles.dim}>
                {" "}
                · ⚔ {num(st.activity.kills24)} · {num(st.activity.jumps24)} jumps
              </span>
            ) : null}
          </li>
        ))}
      </ol>
      <div className={styles.secFoot}>
        <button type="button" className={styles.btnSolid} onClick={() => onTakeRoute(o.use)}>
          Use this route
        </button>
      </div>
    </div>
  );
}

export function AlternativesPanel({ plan, onUse, onAvoid }) {
  if (!plan.alternatives.length) {
    return (
      <div className={styles.empty}>
        {plan.totals.jumps === 1 ? "One jump — there's no midpoint to swap." : "Every stop is a via you chose."}
      </div>
    );
  }
  return (
    <>
      <div className={styles.panelNote}>Other systems to stop in, in range of both neighbors — every swap keeps the jump count.</div>
      {plan.alternatives.map((g) => (
        <div key={g.k} className={styles.altGroup}>
          <div className={styles.altHead}>
            Stop {g.k} — instead of <b>{g.stop.name}</b>
            <span className={styles.dim}>
              {" "}
              · {g.total} option{g.total === 1 ? "" : "s"}
            </span>
          </div>
          <div className={styles.tableWrap}>
            <table className={`uiTable ${styles.table}`}>
              <thead>
                <tr>
                  <th aria-label="Risk" />
                  <th>System</th>
                  <th>In<InfoTip>Light years from the previous stop</InfoTip></th>
                  <th>Out<InfoTip>Light years to the next stop</InfoTip></th>
                  <th>Stations</th>
                  <th>Kills 24h</th>
                  <th>Last h</th>
                  <th>Jumps 24h</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {g.list.map((a) => (
                  <tr key={a.id} className={styles.row} data-current={a.current ? "1" : undefined}>
                    <RiskCell a={a.activity} />
                    <td className={styles.sysCell}>
                      <SysName s={a} />
                    </td>
                    <td>{fmtLy(a.lyIn)}</td>
                    <td>{fmtLy(a.lyOut)}</td>
                    <td>
                      <Stations list={a.stations} />
                    </td>
                    <td>
                      <Kills a={a.activity} />
                    </td>
                    <td>
                      <LastHour a={a.activity} />
                    </td>
                    <td>{num(a.activity.jumps24)}</td>
                    <td className={styles.actions}>
                      {a.current ? (
                        <span className={styles.currentTag}>on route</span>
                      ) : (
                        <>
                          <button type="button" className={styles.btnGhost} onClick={() => onUse(a.name, g.leg)} title={`Stop at ${a.name} instead`}>
                            Use
                          </button>
                          <button type="button" className={styles.btnGhost} onClick={() => onAvoid(a.name)} title={`Never stop at ${a.name}`}>
                            ✕
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {g.more ? <div className={styles.more}>…and {g.more} more, busier or longer.</div> : null}
        </div>
      ))}
    </>
  );
}

function LandingList({ gateEnd, dir, onLand, onAvoid, title }) {
  const dest = gateEnd.stops[gateEnd.stops.length - 1].name;
  return (
    <div className={styles.altGroup}>
      <div className={styles.altHead}>
        {title} — landing before gating into <b>{dest}</b>
        <span className={styles.dim}> · fewest jumps, then no Lancer on the way in, then fewest gates, then quietest</span>
      </div>
      <div className={styles.tableWrap}>
        <table className={`uiTable ${styles.table}`}>
          <thead>
            <tr>
              <th aria-label="Risk" />
              <th>Land in</th>
              <th data-fam="distance">Jumps<InfoTip>Cyno jumps for the whole trip, landing here</InfoTip></th>
              <th data-fam="distance">Gates<InfoTip>{`Stargate jumps from the landing into ${dest}`}</InfoTip></th>
              <th>Kills on the way in<InfoTip>{`Ship kills in 24 h in the landing system and every system the gates pass through — not ${dest} itself`}</InfoTip></th>
              <th>Last h<InfoTip>Ship kills in the last hour, the same systems</InfoTip></th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {gateEnd.options.map((o) => {
              const a = { kills24: o.approachKills24, killsLastHour: o.approachKillsLastHour };
              const lancerIn = o.approachLancer && !o.lancer;
              return (
                <tr key={o.id} className={styles.row} data-current={o.current ? "1" : undefined}>
                  <RiskCell a={a} />
                  <td className={styles.sysCell}>
                    <SysName s={o}>
                      {lancerIn ? (
                        <span className={styles.lancerTag} title="A Lancer was seen in one of the systems the gates in pass through">
                          ⚠ Lancer on the way in
                        </span>
                      ) : null}
                    </SysName>
                  </td>
                  <td>{o.jumps}</td>
                  <td>{o.gates}</td>
                  <td>
                    <Kills a={a} />
                  </td>
                  <td>
                    <LastHour a={a} />
                  </td>
                  <td className={styles.actions}>
                    {o.current ? (
                      <span className={styles.currentTag}>chosen</span>
                    ) : (
                      <button type="button" className={styles.btnGhost} onClick={() => onLand(o.name, dir)} title={`Land in ${o.name}, then gate in`}>
                        Land here
                      </button>
                    )}
                    <button type="button" className={styles.btnGhost} onClick={() => onAvoid(o.name)} title={`Never land in or gate through ${o.name}`}>
                      ✕
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {gateEnd.more ? <div className={styles.more}>…and {gateEnd.more} more, further out.</div> : null}
    </div>
  );
}

export function LandingPanel({ out, back = null, onLand, onAvoid = () => {} }) {
  return (
    <>
      <div className={styles.panelNote}>
        No cyno can be lit in high-sec, so the trip lands in low or null-sec and gates the rest of the way — through
        high-sec only, and never through a system you avoid. The row edge is how busy the landing and the gates in have been.
      </div>
      {out.gateEnd ? <LandingList gateEnd={out.gateEnd} dir="out" onLand={onLand} onAvoid={onAvoid} title="The way there" /> : null}
      {back?.gateEnd ? <LandingList gateEnd={back.gateEnd} dir="back" onLand={onLand} onAvoid={onAvoid} title="The way back" /> : null}
    </>
  );
}

// ── Cyno spots ───────────────────────────────────────────────────────────────

export function SpotsPanel({ u, spots, onAdd, onRemove, onNote }) {
  const [system, setSystem] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState("");
  const list = spots.list;

  const add = async (e) => {
    e.preventDefault();
    if (!system.trim()) return;
    setBusy(true);
    const ok = await onAdd(system.trim(), note.trim() || null);
    setBusy(false);
    if (ok) {
      setSystem("");
      setNote("");
    }
  };

  return (
    <>
      <div className={styles.panelNote}>Where the corp keeps cyno alts — the planner prefers these as midpoints.</div>
      {spots.error ? <div className="errorBanner">{spots.error}</div> : null}
      {spots.loading && !list.length ? (
        <SkeletonRows rows={3} label="Loading cyno spots" />
      ) : !list.length && spots.error ? null : !list.length ? (
        <div className={styles.empty}>No cyno spots yet. Add the systems where you keep a cyno alt, and the planner will route through them first.</div>
      ) : (
        <div className={`${styles.tableWrap} ${styles.spotsWrap}`}>
          <table className={`uiTable ${styles.table}`}>
            <thead>
              <tr>
                <th>System</th>
                <th>Stations</th>
                <th>Note</th>
                <th>Added by</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {list.map((s) => {
                const i = indexOfId(u, s.systemId);
                const stations = i >= 0 ? u.stations[i] : [];
                return (
                  <tr key={s.id} className={styles.row}>
                    <td className={styles.sysCell}>
                      <SysName s={{ name: s.systemName, sec: s.sec, region: s.region, spot: false }} />
                    </td>
                    <td>
                      <Stations list={stations} />
                    </td>
                    <td className={styles.noteCell}>
                      {editing === s.id ? (
                        <form
                          className={styles.inlineForm}
                          onSubmit={async (e) => {
                            e.preventDefault();
                            if (await onNote(s, draft.trim() || null)) setEditing(null);
                          }}
                        >
                          <input className={styles.input} value={draft} maxLength={200} onChange={(e) => setDraft(e.target.value)} aria-label="Note" autoFocus />
                          <button type="submit" className={styles.btnGhost}>
                            Save
                          </button>
                          <button type="button" className={styles.btnGhost} onClick={() => setEditing(null)}>
                            Cancel
                          </button>
                        </form>
                      ) : (
                        <>
                          {s.note || <span className={styles.dim}>—</span>}{" "}
                          <button
                            type="button"
                            className={styles.linkBtn}
                            onClick={() => {
                              setEditing(s.id);
                              setDraft(s.note || "");
                            }}
                          >
                            edit
                          </button>
                        </>
                      )}
                    </td>
                    <td className={styles.dim}>
                      {s.addedBy?.name ?? "—"}
                      {s.updatedBy && s.updatedBy.id !== s.addedBy?.id ? <div className={styles.faint}>note by {s.updatedBy.name}</div> : null}
                    </td>
                    <td className={styles.actions}>
                      {s.canRemove ? (
                        <ConfirmButton className={styles.btnDanger} confirmLabel="Remove?" onConfirm={() => onRemove(s)}>
                          Remove
                        </ConfirmButton>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <form className={styles.spotForm} onSubmit={add}>
        <SystemField u={u} value={system} onCommit={setSystem} placeholder="System" label="Cyno spot system" />
        <input className={styles.input} value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional) — which station, whose alt" aria-label="Note" />
        <button type="submit" className={styles.btnSolid} disabled={busy || !system.trim()}>
          + Add spot
        </button>
      </form>
    </>
  );
}
