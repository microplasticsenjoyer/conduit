import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import styles from "./FleetComp.module.css";
import InfoTip from "./InfoTip.jsx";
import ConfirmButton from "./ConfirmButton.jsx";
import SkeletonRows from "./SkeletonRows.jsx";
import { PageActions } from "./PageHeader.jsx";
import { showToast } from "../lib/toast.js";
import { readUrlParam, writeUrlParams } from "../lib/urlParams.js";
import { useNow } from "../lib/useNow.js";
import { timeAgo, fmtIsk } from "../lib/format.js";
import { parseEftHeader, parseEftFitting } from "./doctrineLogic.js";
import {
  TANK_META, SIZE_META, STYLE_META, ROLE_META, TANKS, SIZES, STYLES, ROLES, POLL_MS,
  pollDelay, fleetPhase, sortPastFleets, formUpLabel, fmtEveTime, fmtLocalTime, eveInputToIso, quickFormUp,
  groupByRole, roleStatus, compHints, canRemoveSlot, canEditSlotFit,
  matchDoctrineFit, doctrineFitOptions, doctrineTags,
  fleetCoverage, coverageDetail, hullDetail, fleetStats, buildPingText, fleetShareUrl, shortLinkNotice,
  formFromFleet, bodyFromForm, changedFields,
  MAX_LINES, MAX_LINE_COUNT, MAX_THEORY_SHIPS, MAX_FIT_LEN, newLineId, readShipBox, draftFromLines, linesBody,
  moveRow, dropIndex,
  draftCounts, rowSlots, expandRows, targetsFromCounts, linesFromSlots, guessRole, planFill, planShipText,
  costRequest, compCost, textHash,
} from "./fleetCompLogic.js";
import {
  DAMAGE_TYPES, burstsText, capLine, fleetFitStats, pilotBars, fmtStat, speedBasisLine,
  DEFAULT_AMMO_VIEW, applyAmmo, applyAmmoToMap, chooseOption, dpsByRange, fleetReach, fmtKm, fmtReach, hasAmmoChoice,
  hasRangedDamage, isDefaultAmmoView, nearestPreset, rangeAxisMax, rangeOptions, rangedCount, shipView, withFleetRange,
  withRange, dpsTicks, dpsAt, falloffMarks,
} from "./fitStatsLogic.js";
import { ACTIVITY_EVENTS, DOZE_AFTER_MS } from "../lib/pollPacing.js";

// Fleet → Fleet Comp: an FC posts a fleet with three coarse knobs (tank,
// a hull size cap, a flying style) and members slot themselves — or one of
// their own alts — into DPS / Tackle / EWAR / Logi, with a ship or a full fit
// as an optional extra. Coarse on purpose: the member who asked for it said
// the less granular it is, the more likely it is to get used.
//
// Its own page under the bar's Fleet menu (`?tab=fleets`), beside Doctrines and
// SRP. It reads the corp's doctrine library (`/api/inventory/doctrines`, the
// same GET the Doctrines tab makes, so the API cache usually answers it), which
// is what makes "Use a doctrine fit" one click and "✓ doctrine fit" a fact.
//
// All the rules live in the React-free fleetCompLogic.js. The presentational
// pieces are exported so fleetCompRender.test.js can mount them with fixture
// data — under renderToString the tab itself only ever shows its skeleton,
// since its data arrives by effect.

// ── Fetch ────────────────────────────────────────────────────────────────────

// Browsers refuse a keepalive request whose body passes 64 KB — the fetch
// throws before anything is sent — and a comp of thirty pasted fits can.
const KEEPALIVE_MAX_BYTES = 60_000;

async function api(getAccessToken, path, { method = "GET", body, signal, keepalive } = {}) {
  const token = getAccessToken ? await getAccessToken() : null;
  if (!token) throw new Error("Not signed in");
  const payload = body !== undefined ? JSON.stringify(body) : undefined;
  // Too big to outlive the page: send it plainly, which may still land.
  const keep = !!keepalive && new TextEncoder().encode(payload ?? "").length <= KEEPALIVE_MAX_BYTES;
  const res = await fetch(path, {
    method,
    signal,
    keepalive: keep,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: payload,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json.error || `Request failed (${res.status})`);
    err.status = res.status;
    // A theory comp's 409 carries the current sheet, to resolve against.
    err.body = json;
    throw err;
  }
  return json;
}

function copyText(text, what) {
  if (!navigator?.clipboard?.writeText) {
    showToast("Copy isn't available in this browser");
    return;
  }
  navigator.clipboard.writeText(text).then(
    () => showToast(`${what} copied`),
    () => showToast(`Couldn't copy the ${what.toLowerCase()}`),
  );
}

// The short /f/<code> link when the sheet has one (fleetShareUrl).
function fleetLink(fleet) {
  return fleetShareUrl(typeof window !== "undefined" ? window.location.origin : "", fleet);
}

const portrait = (id, size = 32) => `https://images.evetech.net/characters/${id}/portrait?size=${size}`;
const shipIcon = (id, size = 32) => `https://images.evetech.net/types/${id}/icon?size=${size}`;

// ── Live sheet ───────────────────────────────────────────────────────────────

/**
 * One fleet, kept current. Polls `?rev=` while the page is visible, paced by
 * attention (pollDelay — the unchanged answer is one tiny read server-side,
 * but every poll is a Worker request), stops while hidden or untouched and
 * catches up on return. `apply` takes a write's response, so the
 * writer's own change shows without waiting for the next poll; a poll that
 * lands after it with an older rev is dropped rather than rolling it back.
 */
function useFleetSheet(fleetId, getAccessToken) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const revRef = useRef(null);
  const tokenRef = useRef(getAccessToken);
  tokenRef.current = getAccessToken;

  // The fleet as last seen, for the poller's pacing (a closed or past fleet
  // goes dormant) — a ref, so pacing never re-runs the polling effect.
  const fleetRef = useRef(null);

  const apply = useCallback((payload) => {
    if (!payload || payload.unchanged || !payload.fleet) return;
    const rev = Number(payload.rev);
    if (revRef.current != null && rev < revRef.current) return;
    revRef.current = rev;
    fleetRef.current = payload.fleet;
    setState({ data: payload, error: null, loading: false });
  }, []);

  useEffect(() => {
    if (!fleetId) return undefined;
    let cancelled = false;
    let running = false;
    let stopped = false;
    let timer = null;
    let failures = 0;
    let lastActivity = Date.now();
    let lastFetch = 0;
    const ctrl = new AbortController();
    revRef.current = null;
    fleetRef.current = null;
    setState({ data: null, error: null, loading: true });

    // Paced by pollDelay: brisk while someone is using the page, a minute
    // once they've stopped touching it, and not at all once it has sat
    // untouched for half an hour or the fleet is closed / over.
    const schedule = () => {
      if (cancelled || stopped || timer != null) return;
      // A theory comp has no clock of its own: it is "live" for as long as
      // someone is using it, and dozes and sleeps like anything else.
      const f = fleetRef.current;
      const delay = pollDelay({
        quietMs: Date.now() - lastActivity,
        phase: !f || f.kind === "theory" ? "live" : fleetPhase(f),
        failures,
      });
      if (delay != null) timer = setTimeout(tick, delay);
    };

    async function tick() {
      timer = null;
      if (cancelled || stopped || running || document.hidden) return;
      running = true;
      lastFetch = Date.now();
      try {
        const q = revRef.current != null ? `?rev=${revRef.current}` : "";
        const json = await api(tokenRef.current, `/api/fleetcomp/${encodeURIComponent(fleetId)}${q}`, { signal: ctrl.signal });
        failures = 0;
        if (!cancelled) apply(json);
      } catch (err) {
        if (cancelled || err.name === "AbortError") return;
        if (err.status === 404) {
          // Deleted, pruned, or another corp's — stop asking.
          stopped = true;
          setState({ data: null, error: "notFound", loading: false });
          return;
        }
        failures += 1;
        setState((s) => ({ ...s, loading: false, error: err.message }));
      } finally {
        running = false;
      }
      schedule();
    }

    // Waking is never faster than POLL_MS, however many scroll events arrive.
    const wake = () => {
      if (timer != null) { clearTimeout(timer); timer = null; }
      if (Date.now() - lastFetch >= POLL_MS) tick();
      else schedule();
    };

    const onVisibility = () => {
      if (!document.hidden) wake();
    };

    // An interaction after a quiet spell pulls the next read forward: from
    // dormant (no timer at all) or dozing (a minute away) back to POLL_MS.
    const onActivity = () => {
      const wasQuiet = Date.now() - lastActivity >= DOZE_AFTER_MS;
      lastActivity = Date.now();
      if (document.hidden || running) return;
      if (timer == null || wasQuiet) wake();
    };

    tick();
    document.addEventListener("visibilitychange", onVisibility);
    for (const ev of ACTIVITY_EVENTS) {
      document.addEventListener(ev, onActivity, { passive: true, capture: true });
    }
    return () => {
      cancelled = true;
      if (timer != null) clearTimeout(timer);
      ctrl.abort();
      document.removeEventListener("visibilitychange", onVisibility);
      for (const ev of ACTIVITY_EVENTS) {
        document.removeEventListener(ev, onActivity, { capture: true });
      }
    };
  }, [fleetId, apply]);

  return { ...state, apply };
}

// ── Fit stats (dogma engine) ─────────────────────────────────────────────────

const SKILL_KEY = "conduit:fleetcomp:skills";
const SKILL_LEVELS = [4, 5];

function readSkillLevel() {
  try {
    const v = Number(localStorage.getItem(SKILL_KEY));
    return SKILL_LEVELS.includes(v) ? v : 5;
  } catch { return 5; }
}

/**
 * Every pasted fit, run through the dogma engine. The engine and its data are
 * fetched only when the sheet has a fit on it (see src/lib/fitEngine.js), and
 * the calculator memoises per fit text, so a poll that changed nothing costs
 * nothing. Fits are calculated one at a time with a yield between them, so a
 * twenty-pilot sheet never freezes the page.
 */
function useFitStats(slots, level) {
  const fitted = useMemo(() => slots.filter((s) => s.fit), [slots]);
  const fittedRef = useRef(fitted);
  fittedRef.current = fitted;
  // Keyed on each fit's text, so a fit that changed is recalculated (a theory
  // row being typed has no updatedAt) and a poll or role switch is not.
  const key = `${level}|${fitted.map((s) => `${s.characterId}:${textHash(s.fit)}`).join(",")}`;
  const [state, setState] = useState({ status: "none", byChar: new Map(), error: null });

  useEffect(() => {
    const list = fittedRef.current;
    if (!list.length) {
      setState({ status: "none", byChar: new Map(), error: null });
      return undefined;
    }
    let cancelled = false;
    setState((s) => ({ ...s, status: s.byChar.size ? "updating" : "loading", error: null }));
    (async () => {
      try {
        const { loadFitEngine } = await import("../lib/fitEngine.js");
        const calculate = await loadFitEngine();
        const byChar = new Map();
        for (const s of list) {
          if (cancelled) return;
          byChar.set(s.characterId, calculate(s.fit, level));
          await new Promise((r) => setTimeout(r, 0));
        }
        if (!cancelled) setState({ status: "ready", byChar, error: null });
      } catch (err) {
        if (!cancelled) setState({ status: "error", byChar: new Map(), error: err?.message || String(err) });
      }
    })();
    return () => { cancelled = true; };
  }, [key, level]);

  return state;
}

/**
 * The ammo & range what-if over a sheet's calculations: the view (the
 * fleet's engagement range, "as pasted" or "auto for range", and any ship's
 * own range), the raw numbers it reads from, the range axis every dropdown
 * shares, and `fit` — useFitStats' shape with every ship's numbers under the
 * view, which is what every panel below renders. Changing a range never runs
 * the engine: each charge's DPS and reach were worked out once, when the fit
 * was read. Never saved: it is the FC's question, not the pilot's fit.
 */
function useAmmoView(fit) {
  const [view, setView] = useState(DEFAULT_AMMO_VIEW);
  const shown = useMemo(() => {
    const byChar = applyAmmoToMap(fit.byChar, view);
    return byChar === fit.byChar ? fit : { ...fit, byChar };
  }, [fit, view]);
  const reach = useMemo(() => fleetReach([...fit.byChar.values()]), [fit.byChar]);
  const setShipRange = useCallback((key, meters) => setView((v) => withRange(v, key, meters)), []);
  return useMemo(() => ({
    view, setView, setShipRange, raw: fit.byChar, fit: shown, reach, axisMax: rangeAxisMax(reach),
  }), [view, setShipRange, fit.byChar, shown, reach]);
}

const rangeText = (m) => (m ? fmtKm(m) : "Point blank");

/**
 * A ship's own engagement range: one compact dropdown — "Fleet" follows the
 * fleet's range, anything else holds this ship (a theory row: every ship in
 * it) at that range — and the charge each weapon fires there, picked from
 * its hold automatically. Nothing at all for a ship whose damage range can't
 * change (logi, a hull with no fit).
 */
export function AmmoLine({ ammo, id }) {
  const raw = ammo?.raw?.get(id);
  if (!hasRangedDamage(raw)) return null;
  const { view } = ammo;
  const own = view.ranges?.[id];
  const at = shipView(view, id);
  const shown = applyAmmo(raw, at);
  const fired = shown?.ammoView?.chosen
    ?? raw.ammo.groups.filter((g) => g.kind === "weapon").map((g) => {
      const o = chooseOption(g);
      return { typeId: g.typeId, weapon: g.name, name: o.name, profile: o.profile, inReach: true };
    });
  const multi = fired.length > 1;
  return (
    <div className={styles.ammoLine} data-fam="damage">
      <label className={styles.ammoPick}>
        <span className={styles.ammoLabel}>Range</span>
        <select
          className={styles.ammoSelect}
          data-picked={own != null || undefined}
          value={own ?? ""}
          onChange={(e) => ammo.setShipRange(id, e.target.value === "" ? null : Number(e.target.value))}
        >
          <option value="">Fleet · {rangeText(view.meters)}</option>
          {rangeOptions(ammo.axisMax, own ?? null).map((m) => <option key={m} value={m}>{rangeText(m)}</option>)}
        </select>
      </label>
      {fired.map((c) => (
        <span key={c.typeId} className={styles.ammoFired} data-out={!c.inReach || undefined}
          title={`${c.weapon}: ${c.name}, ${fmtReach(c.profile)}${c.inReach ? "" : " — out of reach at this range"}`}>
          {multi && <span className={styles.ammoWeapon}>{c.weapon}: </span>}
          {hasAmmoChoice(raw) && at.mode === "best" ? "→ " : ""}{c.name}
          <span className={styles.ammoReach}> · {fmtReach(c.profile)}{c.inReach ? "" : " · out of reach"}</span>
        </span>
      ))}
    </div>
  );
}

/**
 * Range and ammo, one row above the tiles: the fleet's engagement range, and
 * whether ships fire what they have loaded or the best charge in their hold
 * for that range (picking a range turns that on, until someone chooses).
 * Says what it leaves out every time.
 */
export function RangeBar({ ammo }) {
  const { view, setView, axisMax } = ammo;
  const own = rangedCount(view);
  return (
    <div className={styles.rangeBar} data-fam="damage">
      <label className={styles.rangeLabel} htmlFor="fc-range">Engagement range</label>
      <select
        id="fc-range"
        className={styles.rangeSelect}
        value={view.meters}
        onChange={(e) => setView((v) => withFleetRange(v, Number(e.target.value)))}
      >
        {rangeOptions(axisMax, view.meters).map((m) => <option key={m} value={m}>{rangeText(m)}</option>)}
      </select>
      <div className={styles.miniSeg} role="radiogroup" aria-label="Ammo">
        {[["loaded", "As pasted"], ["best", "Auto for range"]].map(([m, label]) => (
          <button key={m} type="button" role="radio" aria-checked={view.mode === m} data-on={view.mode === m || undefined}
            onClick={() => setView((v) => ({ ...v, mode: m, modeSet: true }))}>
            {label}
          </button>
        ))}
      </div>
      <span className={styles.rangeNote}>
        a target you can track — tracking &amp; missile application not modelled
        {own > 0 && <> · {own} {own === 1 ? "ship" : "ships"} at {own === 1 ? "its" : "their"} own range</>}
        {!isDefaultAmmoView(view) && (
          <> · <button type="button" className={styles.linkBtn} onClick={() => setView(DEFAULT_AMMO_VIEW)}>reset</button></>
        )}
      </span>
    </div>
  );
}

/**
 * Fleet DPS against range — the range indicator. Range across, DPS up the
 * side on round gridlines, one line in the damage colour, and a marker at the
 * range chosen with its DPS beside it. Hovering (or dragging a finger) reads
 * off any range; clicking sets the fleet range there. Under it, the falloff
 * in three numbers: point blank, where it halves, and where it runs out.
 */
export function RangeChart({ series, meters, axisMax, held = 0, onPick }) {
  const [hover, setHover] = useState(null);
  const { top, ticks } = dpsTicks(Math.max(0, ...series.map((p) => p.dps)));
  const marks = falloffMarks(series);
  const W = 300;
  const H = 120;
  const px = (m) => (Math.min(m, axisMax) / axisMax) * W;
  const py = (d) => H - (d / top) * H;
  const pts = series.map((p) => `${px(p.meters).toFixed(1)},${py(p.dps).toFixed(1)}`).join(" ");
  const atMarker = dpsAt(series, meters);
  const read = hover ?? meters;
  const readDps = dpsAt(series, read);
  const fraction = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    return box.width ? Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) : null;
  };
  const pct = (m) => `${(Math.min(m, axisMax) / axisMax) * 100}%`;
  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * axisMax);
  return (
    <div className={styles.shareBlock} data-fam="damage">
      <div className={styles.shareTitle}>Damage by range</div>
      <div className={styles.shareNote}>
        Fleet DPS against a target you can track · click to set the range{held > 0 ? ` · ${held} held at their own range` : ""}
      </div>
      <div className={styles.rangePlot}>
        <div className={styles.rangeYAxis} aria-hidden="true">
          {ticks.map((t) => (
            <span key={t} style={{ bottom: `${(t / top) * 100}%` }}>{fmtStat(t)}</span>
          ))}
        </div>
        <div className={styles.rangeCanvas}>
          <svg
            className={styles.rangeChart}
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="none"
            role="img"
            aria-label={`Fleet DPS: ${fmtStat(marks.pointBlank)} at point blank${marks.halfAt != null ? `, half by ${fmtKm(marks.halfAt)}` : ""}${marks.goneAt != null ? `, almost none past ${fmtKm(marks.goneAt)}` : ""}`}
            onClick={(e) => { const f = fraction(e); if (f != null) onPick(nearestPreset(f * axisMax, axisMax)); }}
            onPointerMove={(e) => { const f = fraction(e); if (f != null) setHover(f * axisMax); }}
            onPointerLeave={() => setHover(null)}
          >
            {ticks.map((t) => (
              <line key={t} className={styles.rangeGrid} x1={0} x2={W} y1={py(t)} y2={py(t)} />
            ))}
            <polygon className={styles.rangeArea} points={`0,${H} ${pts} ${W},${H}`} />
            <polyline className={styles.rangeLine} points={pts} />
            <line className={styles.rangeMarker} x1={px(meters)} x2={px(meters)} y1={0} y2={H} />
            {hover != null && <line className={styles.rangeHover} x1={px(hover)} x2={px(hover)} y1={0} y2={H} />}
          </svg>
          {/* Dots and labels in HTML over the stretched SVG, so they stay round and readable. */}
          {atMarker != null && (
            <span className={styles.rangeDot} style={{ left: pct(meters), bottom: `${(atMarker / top) * 100}%` }} aria-hidden="true" />
          )}
          {hover != null && readDps != null && (
            <span className={styles.rangeDot} data-hover style={{ left: pct(hover), bottom: `${(readDps / top) * 100}%` }} aria-hidden="true" />
          )}
          {readDps != null && (
            <span
              className={styles.rangeReadout}
              data-side={read > axisMax * 0.6 ? "left" : "right"}
              style={{ left: pct(read) }}
            >
              <b>{fmtStat(readDps)}</b> dps · {read ? fmtKm(Math.round(read / 100) * 100) : "point blank"}
            </span>
          )}
        </div>
        <div className={styles.rangeXAxis} aria-hidden="true">
          {/* The ends are pinned to the plot's edges; the rest centre on their tick. */}
          {xTicks.map((m, i) => (
            <span key={m} data-end={i === 0 ? "start" : i === xTicks.length - 1 ? "end" : undefined}
              style={i === xTicks.length - 1 ? { right: 0 } : { left: pct(m) }}>
              {m ? fmtKm(m) : "0"}
            </span>
          ))}
        </div>
      </div>
      <div className={styles.rangeMarks}>
        <span><span className={styles.rangeMarkLabel}>Point blank</span> <b>{fmtStat(marks.pointBlank)}</b> dps</span>
        <span>
          <span className={styles.rangeMarkLabel}>Half by</span>{" "}
          <b>{marks.halfAt != null ? fmtKm(Math.round(marks.halfAt / 100) * 100) : "—"}</b>
        </span>
        <span title="Under 5% of the point-blank figure">
          <span className={styles.rangeMarkLabel}>Runs out</span>{" "}
          <b>{marks.goneAt != null ? fmtKm(Math.round(marks.goneAt / 100) * 100) : `past ${fmtKm(axisMax)}`}</b>
        </span>
      </div>
    </div>
  );
}

/**
 * One headline number. `fam` is the stat family — damage, tank, logi,
 * mobility — and colours the tile's top edge and a dot by its label, so
 * the six numbers read as four kinds of thing at a glance. Identity only: the
 * label names the tile, the value stays in text ink, and `tone` (a warning)
 * keeps its own bottom edge so status never borrows a family colour.
 */
function Kpi({ label, value, unit, sub, tone, fam }) {
  return (
    <div className={styles.kpi} data-tone={tone} data-fam={fam}>
      <span className={styles.kpiLabel}>{label}</span>
      <span className={styles.kpiValue}>
        {value}{unit && value !== "—" ? <span className={styles.kpiUnit}> {unit}</span> : null}
      </span>
      {sub && <span className={styles.kpiSub}>{sub}</span>}
    </div>
  );
}

function pilotTooltip(s) {
  const parts = [
    `${fmtStat(s.dps)} DPS (${fmtStat(s.alpha)} volley${s.droneDps ? `, ${fmtStat(s.droneDps)} from drones` : ""})`,
    `${fmtStat(s.ehp)} EHP — shield ${fmtStat(s.layers.shield)} · armor ${fmtStat(s.layers.armor)} · hull ${fmtStat(s.layers.hull)}`,
  ];
  if (s.selfRep) parts.push(`${fmtStat(s.selfRep)} EHP/s self-rep`);
  if (s.remoteArmor || s.remoteShield) {
    parts.push(`Remote reps: ${[s.remoteArmor ? `${fmtStat(s.remoteArmor)} armor` : null, s.remoteShield ? `${fmtStat(s.remoteShield)} shield` : null].filter(Boolean).join(" · ")} HP/s`);
  }
  if (s.velocity) parts.push(`${fmtStat(s.velocity)} m/s (prop on)`);
  if (s.align != null) {
    const on = s.alignProp != null && Math.abs(s.alignProp - s.align) >= 0.05 ? ` (${s.alignProp.toFixed(1)}s with prop on)` : "";
    parts.push(`Aligns in ${s.align.toFixed(1)}s, prop off${on}`);
  }
  if (s.bursts) parts.push(s.bursts.count ? `Links: ${s.bursts.count} — ${burstsText(s.bursts)}` : "No command bursts");
  parts.push(capLine(s));
  return parts;
}

/**
 * Per pilot: DPS and EHP as two bar columns, each on its own scale (they are
 * different units — never one axis). Grouped by role, so a role is read from
 * its position and label, never from colour alone. Every value is also in the
 * table view; the hover card only gathers the rest of a pilot's numbers.
 */
export function PilotChart({ bars, perShip = false }) {
  const [hover, setHover] = useState(null);
  let lastRole = null;
  return (
    <div className={styles.pilotChart} role="list" aria-label={perShip ? "Damage and tank per ship, by row" : "Damage and tank by pilot"}>
      <div className={styles.pilotChartHead} aria-hidden="true">
        <span className={styles.chartHead}>{perShip ? "Per ship" : "Pilot"}</span>
        {/* The rows' own number-then-bar grid, each label right-aligned over
            its numbers like a table column's — short enough to fit the number
            column at any width, so it can't run into the bars. */}
        <span className={styles.barCell}><span className={styles.chartHead} data-fam="damage">DPS</span></span>
        <span className={styles.barCell}><span className={styles.chartHead} data-fam="tank">EHP</span></span>
      </div>
      {bars.map((b) => {
        const showRole = b.role !== lastRole;
        lastRole = b.role;
        return (
          <React.Fragment key={b.characterId}>
            {showRole && (
              <div className={styles.pilotChartGroup} data-role={b.role}>
                <span className={styles.roleGlyph} aria-hidden="true">{ROLE_META[b.role]?.glyph}</span>
                {ROLE_META[b.role]?.label ?? b.role}
              </div>
            )}
            <div
              className={styles.pilotChartRow}
              role="listitem"
              tabIndex={0}
              aria-label={`${b.name}: ${fmtStat(b.stats.dps)} DPS, ${fmtStat(b.stats.ehp)} EHP`}
              onMouseEnter={() => setHover(b.characterId)}
              onMouseLeave={() => setHover((h) => (h === b.characterId ? null : h))}
              onFocus={() => setHover(b.characterId)}
              onBlur={() => setHover((h) => (h === b.characterId ? null : h))}
            >
              <span className={styles.pilotChartName}>
                {b.name}
                {b.ship && <span className={styles.pilotChartShip}>{b.ship}</span>}
              </span>
              {/* Number first, in its own fixed column, then the bar: a value
                  can never run into the next column's bar, and the numbers
                  line up down the chart like a table's. */}
              <span className={styles.barCell}>
                <span className={styles.barValue} data-zero={b.stats.dps > 0 ? undefined : true}>{fmtStat(b.stats.dps)}</span>
                <span className={styles.barTrack}>
                  <span className={styles.barDps} style={{ width: `${Math.max(b.dpsPct, b.stats.dps > 0 ? 1.5 : 0)}%` }} />
                </span>
              </span>
              <span className={styles.barCell}>
                <span className={styles.barValue}>{fmtStat(b.stats.ehp)}</span>
                <span className={styles.barTrack}>
                  <span className={styles.barEhp} style={{ width: `${Math.max(b.ehpPct, 1.5)}%` }} />
                </span>
              </span>
              {hover === b.characterId && (
                <div className={styles.tooltip} role="tooltip">
                  <strong>{b.name}</strong>
                  {pilotTooltip(b.stats).map((line) => <span key={line}>{line}</span>)}
                </div>
              )}
            </div>
          </React.Fragment>
        );
      })}
    </div>
  );
}

export function PilotTable({ bars, perShip = false }) {
  return (
    <div className={styles.tableWrap}>
      <table className={`${styles.statsTable} dataTable`}>
        <thead>
          <tr>
            <th>{perShip ? "Ship" : "Pilot"}</th><th>Role</th><th>{perShip ? "Row" : "Ship"}</th>
            <th data-fam="damage">DPS{perShip ? " each" : ""}</th><th data-fam="damage">Volley</th>
            <th data-fam="tank">EHP{perShip ? " each" : ""}</th>
            <th data-fam="tank">Self-rep</th><th data-fam="logi">Remote reps</th>
            <th data-fam="mobility">Speed (m/s)</th>
            <th data-fam="mobility">Align (s)<InfoTip>Seconds to align with prop mods off — how a fleet warps around</InfoTip></th>
            <th data-fam="command">Links<InfoTip>Command bursts fitted — armor, shield, skirmish, information, mining</InfoTip></th>
          </tr>
        </thead>
        <tbody>
          {bars.map((b) => {
            const s = b.stats;
            return (
              <tr key={b.characterId}>
                <td title={b.name}>{b.name}</td>
                <td>{ROLE_META[b.role]?.label}</td>
                <td>{b.ship ?? "—"}</td>
                <td>{fmtStat(s.dps)}</td>
                <td>{fmtStat(s.alpha)}</td>
                <td>{fmtStat(s.ehp)}</td>
                <td>{s.selfRep ? `${fmtStat(s.selfRep)}/s` : "—"}</td>
                <td>{s.remoteArmor || s.remoteShield ? `${fmtStat(s.remoteArmor + s.remoteShield)}/s` : "—"}</td>
                <td>{s.velocity ? fmtStat(s.velocity) : "—"}</td>
                <td>{s.align != null ? s.align.toFixed(1) : "—"}</td>
                <td title={s.bursts?.count ? burstsText(s.bursts) : undefined}>
                  {s.bursts ? (
                    s.bursts.count ? (
                      <>{s.bursts.count} <span className={styles.burstKinds}>{burstsText(s.bursts)}</span></>
                    ) : <span className={styles.burstNone}>0</span>
                  ) : "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * A labelled single-series bar list: one row per category, one hue — the
 * family's (`fam`), so "Damage we deal" reads as damage and "Where our EHP
 * is" as tank, matching the tiles above.
 */
function ShareBars({ title, note, rows, fam }) {
  return (
    <div className={styles.shareBlock} data-fam={fam}>
      <div className={styles.shareTitle}>{title}</div>
      {note && <div className={styles.shareNote}>{note}</div>}
      {rows.map((r) => (
        <div key={r.label} className={styles.shareRow} title={`${r.label}: ${Math.round(r.share * 100)}% (${r.detail})`}>
          <span className={styles.shareLabel}>{r.label}</span>
          <span className={styles.barTrack}>
            <span className={styles.barShare} style={{ width: `${r.share * 100}%` }} />
          </span>
          {/* Fixed-width columns, so every track in the block is the same
              length whatever the numbers after it say. */}
          <span className={styles.sharePct}>{Math.round(r.share * 100)}%</span>
          <span className={styles.shareAbs}>{r.detail}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * Firepower & tank: the fleet's numbers from the dogma engine. Says what it
 * assumed (skill level, uniform damage, implants and drugs only from the
 * pasted fit) and how many pilots it
 * read, every time — these are estimates, and a number that hides its basis
 * gets trusted past it.
 */
export function FirepowerPanel({ fleet, slots, barSlots = null, fit, ammo = null, level, onLevel, unit = "pilot" }) {
  const [view, setView] = useState("chart");
  const perShip = unit === "ship";
  const pilots = useMemo(
    () => slots.map((s) => ({ slot: s, stats: fit.byChar.get(s.characterId) ?? null })),
    [slots, fit.byChar],
  );
  // A theory comp charts one bar per ROW (its numbers are per ship), while
  // the fleet totals above are over every ship the rows add up to.
  const barPilots = useMemo(
    () => (barSlots ? barSlots.map((s) => ({ slot: s, stats: fit.byChar.get(s.characterId) ?? null })) : pilots),
    [barSlots, pilots, fit.byChar],
  );
  const fs = useMemo(() => fleetFitStats(pilots, fleet), [pilots, fleet]);
  const bars = useMemo(() => pilotBars(barPilots, ROLES), [barPilots]);
  const showData = fit.status === "ready" || (fit.status === "updating" && fit.byChar.size > 0);
  const tankLabel = TANK_META[fs.tank]?.label.toLowerCase();
  // Range & ammo: only once some calculated fit has a weapon that reaches
  // anywhere — a logi-only comp gets no slider.
  const rawList = useMemo(() => (ammo ? slots.map((s) => ammo.raw.get(s.characterId)).filter(Boolean) : []), [ammo, slots]);
  const reach = useMemo(() => fleetReach(rawList), [rawList]);
  const axisMax = ammo?.axisMax ?? rangeAxisMax(reach);
  const ranged = Boolean(ammo) && reach > 0;
  const series = useMemo(() => (ranged
    ? dpsByRange(slots.map((s) => ({ stats: ammo.raw.get(s.characterId), key: s.characterId })), ammo.view, axisMax)
    : []), [ranged, slots, ammo, axisMax]);
  // Ships (a theory row counts each ship in it) held at a range of their own.
  const held = ranged ? slots.filter((s) => ammo.view.ranges?.[s.characterId] != null).length : 0;
  const altered = ranged && !isDefaultAmmoView(ammo.view);
  const rawDps = altered ? rawList.reduce((n, s) => n + (s.error ? 0 : s.dps || 0), 0) : null;
  const layerTotal = fs.layers.shield + fs.layers.armor + fs.layers.hull;

  return (
    <section className={`${styles.panel} ${styles.firepower}`} aria-labelledby="fc-firepower" data-updating={fit.status === "updating" || undefined}>
      <div className={styles.panelHead}>
        <h3 id="fc-firepower" className={styles.panelTitle}>Firepower &amp; tank</h3>
        <span className={styles.panelNote}>
          Skills {level === 5 ? "V" : "IV"} · even damage split · implants &amp; drugs only if in the fit · via EVEShip.fit's engine
        </span>
        <div className={styles.panelTools}>
          <div className={styles.miniSeg} role="radiogroup" aria-label="Assumed skill level">
            {SKILL_LEVELS.map((l) => (
              <button key={l} type="button" role="radio" aria-checked={level === l} data-on={level === l || undefined}
                onClick={() => onLevel(l)}>
                {l === 5 ? "All V" : "All IV"}
              </button>
            ))}
          </div>
          {showData && bars.length > 0 && (
            <div className={styles.miniSeg} role="radiogroup" aria-label="Pilot view">
              {[["chart", "Chart"], ["table", "Table"]].map(([v, label]) => (
                <button key={v} type="button" role="radio" aria-checked={view === v} data-on={view === v || undefined}
                  onClick={() => setView(v)}>
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {fit.status === "none" && (
        <div className={styles.statsEmpty}>
          {perShip ? "Give the rows full fits" : "Paste fits into your slot"} and this fills in with real numbers —
          fleet DPS and volley, EHP, logi and self-reps, fleet speed and align, and links — calculated the way Pyfa does.
        </div>
      )}
      {fit.status === "loading" && (
        <div className={styles.statsEmpty}>
          <SkeletonRows rows={3} label="Loading ship data" />
          Loading ship data (about 3 MB, once — your browser keeps it)…
        </div>
      )}
      {fit.status === "error" && (
        <div className={styles.errBar}><span>⚠ Couldn't run the fit calculator: {fit.error}</span></div>
      )}

      {showData && (
        <>
          {/* Tank tiles sit together: the family colours (--fam-* in
              FleetComp.module.css) are validated for the pairs that touch in
              THIS order — tank and mobility must never be neighbours.
              fleetCompRender.test.js pins it. */}
          {ranged && <RangeBar ammo={ammo} />}
          <div className={styles.kpiRow}>
            <Kpi
              fam="damage"
              label={!altered ? "Fleet DPS"
                : held === slots.length && held > 0 ? "Fleet DPS · ships' own ranges"
                : held ? "Fleet DPS · mixed ranges"
                : ammo.view.meters ? `Fleet DPS · ${fmtKm(ammo.view.meters)}` : "Fleet DPS"}
              value={fmtStat(fs.dps)}
              sub={altered
                ? `${fmtStat(fs.alpha)} volley · ${fmtStat(rawDps)} as pasted, point blank`
                : `${fmtStat(fs.alpha)} volley${fs.droneDps ? ` · ${fmtStat(fs.droneDps)} from drones` : ""}`}
            />
            <Kpi
              fam="tank"
              label="Total EHP"
              value={fmtStat(fs.ehp)}
              sub={fs.weakest ? `avg ${fmtStat(fs.avgEhp)} · weakest ${fs.weakest.name} (${fmtStat(fs.weakest.ehp)})` : null}
            />
            <Kpi
              fam="tank"
              label="Self-reps"
              value={fs.selfRep ? fmtStat(fs.selfRep) : "—"}
              unit="EHP/s"
              // Every line says how many fits it read: "none" with no fit read
              // would be a claim about pilots nobody looked at.
              sub={!fs.calculated ? null : fs.selfRepShips
                ? `${fs.selfRepShips} of ${fs.calculated} ${fs.calculated === 1 ? unit : `${unit}s`} with a local rep · avg ${fmtStat(fs.selfRep / fs.selfRepShips)} each`
                : `none of the ${fs.calculated} calculated ${fs.calculated === 1 ? unit : `${unit}s`} has a local repairer or booster`}
            />
            <Kpi
              fam="logi"
              label={`Logi reps · ${tankLabel}`}
              value={fs.onTankReps ? fmtStat(fs.onTankReps) : "—"}
              unit="HP/s"
              tone={fs.offTankReps ? "warn" : undefined}
              sub={fs.logiHolds
                ? `holds ~${fmtStat(fs.logiHolds)} DPS on one target${fs.offTankReps ? ` · ${fmtStat(fs.offTankReps)} HP/s off-tank` : ""}`
                : fs.offTankReps ? `only off-tank reps (${fmtStat(fs.offTankReps)} HP/s)` : `no remote reps in the ${perShip ? "comp" : "sheet"}`}
            />
            <Kpi
              fam="mobility"
              label="Fleet speed"
              value={fs.speed?.velocity != null ? fmtStat(fs.speed.velocity) : "—"}
              unit="m/s"
              sub={fs.speed && (
                <>
                  {speedBasisLine(fs.speed)}
                  {fs.slowest && (
                    <>
                      <br />
                      slowest: {fs.slowest.name} <span className={styles.nowrap}>{fmtStat(fs.slowest.velocity)} m/s</span>
                    </>
                  )}
                </>
              )}
            />
            {/* Prop mods off: a fleet warping around aligns with them off, and
                an MWD's mass made the prop-on figure read seconds slow. Speed
                (the tile before) stays prop on. The fleet is aligned when its
                slowest ship is, so that is the number. */}
            <Kpi
              fam="mobility"
              label="Fleet align"
              value={fs.slowestAlign ? fs.slowestAlign.align.toFixed(1) : "—"}
              unit="s"
              sub={fs.slowestAlign && (
                <>
                  {/* A theory row is named after its hull: "Moa (Moa)" says nothing more. */}
                  slowest: {fs.slowestAlign.name}
                  {fs.slowestAlign.ship && fs.slowestAlign.ship.toLowerCase() !== String(fs.slowestAlign.name).toLowerCase()
                    ? ` (${fs.slowestAlign.ship})` : ""}
                  <br />
                  <span className={styles.nowrap}>median {fs.medianAlign.toFixed(1)}s</span> · <span className={styles.nowrap}>prop mods off</span>
                </>
              )}
            />
          </div>

          <div className={styles.statsBasis}>
            Calculated for {fs.calculated} of {fs.pilots} {unit}{fs.pilots === 1 ? "" : "s"}
            {fs.calculated < fs.pilots - fs.failedShips ? (perShip ? " — the rest have no fit" : " — the rest haven't pasted a fit") : ""}.
            {fs.failed.length > 0 && (
              <span className={styles.statsFailed}>
                {" "}Couldn't read: {fs.failed.map((f) => `${f.name} (${f.error})`).join("; ")}.
              </span>
            )}
          </div>

          {bars.length > 0 && (
            <div className={styles.vizGrid} data-view={view}>
              <div className={styles.vizMain}>
                {view === "chart" ? <PilotChart bars={bars} perShip={perShip} /> : <PilotTable bars={bars} perShip={perShip} />}
              </div>
              <div className={styles.vizSide}>
                {ranged && (
                  <RangeChart
                    series={series}
                    meters={ammo.view.meters}
                    axisMax={axisMax}
                    held={held}
                    onPick={(m) => ammo.setView((v) => withFleetRange(v, m))}
                  />
                )}
                <ShareBars
                  fam="damage"
                  title="Damage we deal"
                  note="What a target has to tank against"
                  rows={DAMAGE_TYPES.map((d) => ({
                    label: d.label,
                    share: fs.damageShare[d.key],
                    detail: `${fmtStat(fs.damage[d.key])} dps`,
                  }))}
                />
                <ShareBars
                  fam="tank"
                  title="Where our EHP is"
                  note={`Shield, armor and hull — this fleet is set to ${tankLabel}`}
                  rows={["shield", "armor", "hull"].map((k) => ({
                    label: k[0].toUpperCase() + k.slice(1),
                    // Against the three layers' own sum, so the rows always
                    // add up to 100% whatever rounding the total carries.
                    share: layerTotal ? fs.layers[k] / layerTotal : 0,
                    detail: fmtStat(fs.layers[k]),
                  }))}
                />
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}

// ── Small pieces ─────────────────────────────────────────────────────────────

// The form-up in the viewer's own time zone, beside the EVE time — nothing
// when their zone reads the same clock as EVE (fmtLocalTime's `same`).
function LocalTime({ iso, className }) {
  const local = fmtLocalTime(iso);
  if (!local || local.same) return null;
  return <span className={className} title="Your browser's time zone">{local.text} your time</span>;
}

function LocalTimeHint({ iso }) {
  const local = fmtLocalTime(iso);
  if (!local) return null;
  return (
    <span className={styles.fieldHint}>
      {local.same ? "Same as your clock" : <>= <b className={styles.localTime}>{local.text}</b> your time</>}
    </span>
  );
}

/** A card's tooltip: EVE time, plus the viewer's own when it differs. */
function whenTitle(iso) {
  const local = fmtLocalTime(iso);
  return [fmtEveTime(iso), local && !local.same ? `${local.text} your time` : null].filter(Boolean).join("\n");
}

const PHASE_LABEL = { live: "Live", upcoming: "Upcoming", past: "Past", closed: "Closed" };

function PhaseBadge({ phase }) {
  return <span className={styles.phase} data-phase={phase}>{PHASE_LABEL[phase] ?? phase}</span>;
}

/** The three knobs as chips — the fleet's identity at a glance. */
export function KnobChips({ fleet, onDoctrine }) {
  const tank = TANK_META[fleet.tank];
  const style = STYLE_META[fleet.style];
  return (
    <div className={styles.chips}>
      <span className={styles.chip} data-tank={fleet.tank} title="Tank">
        <span aria-hidden="true">{tank?.glyph}</span> {tank?.label ?? fleet.tank}
      </span>
      <span className={styles.chip} title="Biggest hull wanted">
        ≤ {SIZE_META[fleet.maxSize]?.label ?? fleet.maxSize}
      </span>
      <span className={styles.chip} title={style?.hint}>
        <span aria-hidden="true">{style?.glyph}</span> {style?.label ?? fleet.style}
      </span>
      {fleet.doctrine && (onDoctrine ? (
        <button type="button" className={styles.chipDoctrine} onClick={() => onDoctrine(fleet.doctrine)}
          title="Open this doctrine's fittings">
          ⚑ {fleet.doctrine}
        </button>
      ) : (
        <span className={styles.chipDoctrine}>⚑ {fleet.doctrine}</span>
      ))}
    </div>
  );
}

/** Four role counters — on a card, and above the roster. */
export function RoleStrip({ counts, targets, compact = false }) {
  return (
    <div className={compact ? styles.roleStripCompact : styles.roleStrip}>
      {ROLES.map((r) => {
        const st = roleStatus(counts?.[r], targets?.[r]);
        return (
          <div key={r} className={styles.roleCell} data-role={r} data-short={st.need ? "true" : undefined}
            title={`${ROLE_META[r].label}: ${st.text}${st.need ? ` — need ${st.need} more` : ""}`}>
            <span className={styles.roleGlyph} aria-hidden="true">{ROLE_META[r].glyph}</span>
            <span className={styles.roleCellLabel}>{ROLE_META[r].label}</span>
            <span className={styles.roleCellCount}>{st.text}</span>
          </div>
        );
      })}
    </div>
  );
}

function Segmented({ label, value, options, onChange }) {
  return (
    <div className={styles.field}>
      <span className={styles.fieldLabel}>{label}</span>
      <div className={styles.segmented} role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            className={styles.segBtn}
            data-on={value === o.value || undefined}
            data-tank={o.tank}
            title={o.hint}
            onClick={() => onChange(o.value)}
          >
            {o.glyph && <span className={styles.segGlyph} aria-hidden="true">{o.glyph}</span>}
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

// ── Fleet form (create + edit) ───────────────────────────────────────────────

/**
 * Create or edit. `fleet` is the sheet being edited; `initial` prefills a NEW
 * one (a theory comp's "Schedule this"). A theory comp (`kind="theory"`) has
 * no form-up and no per-role targets — its rows are the comp.
 */
export function FleetForm({ fleet = null, initial = null, kind = "scheduled", tags = [], busy = false, onSubmit, onCancel }) {
  const [form, setForm] = useState(() => formFromFleet(fleet ?? initial));
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const setTarget = (r, v) => setForm((f) => ({ ...f, targets: { ...f.targets, [r]: v.replace(/[^\d]/g, "").slice(0, 2) } }));
  const editing = !!fleet;
  const theory = kind === "theory";
  const style = STYLE_META[form.style];
  const title = theory ? (editing ? "Edit theory comp" : "New theory comp") : editing ? "Edit fleet" : initial ? "Schedule this comp" : "New fleet";

  return (
    <form
      className={styles.formPanel}
      onSubmit={(e) => {
        e.preventDefault();
        if (!form.name.trim()) { showToast(theory ? "Give the comp a name" : "Give the fleet a name"); return; }
        onSubmit(form);
      }}
    >
      <div className={styles.formTitle}>{title}</div>
      {initial && !editing && (
        <p className={styles.formLead}>
          Targets are filled in from the comp's rows, and the rows go with the fleet: pilots can sign up for
          one and get its ship and fit in one click.
        </p>
      )}

      <label className={styles.field}>
        <span className={styles.fieldLabel}>Name</span>
        <input
          className={styles.input}
          value={form.name}
          maxLength={80}
          placeholder={theory ? "e.g. Armor cruisers vs. Caracal gangs" : "e.g. Saturday cruiser roam"}
          onChange={(e) => set("name", e.target.value)}
          autoFocus={!editing}
        />
      </label>

      <div className={styles.formKnobs}>
        <Segmented
          label="Tank"
          value={form.tank}
          onChange={(v) => set("tank", v)}
          options={TANKS.map((t) => ({ value: t, label: TANK_META[t].label, glyph: TANK_META[t].glyph, tank: t }))}
        />
        <Segmented
          label="Max ship size"
          value={form.maxSize}
          onChange={(v) => set("maxSize", v)}
          options={SIZES.map((s) => ({ value: s, label: SIZE_META[s].short, hint: SIZE_META[s].label }))}
        />
        <div className={styles.field}>
          <Segmented
            label="Flying style"
            value={form.style}
            onChange={(v) => set("style", v)}
            options={STYLES.map((s) => ({ value: s, label: STYLE_META[s].label, glyph: STYLE_META[s].glyph, hint: STYLE_META[s].hint }))}
          />
          {style && <span className={styles.fieldHint}>{style.hint}</span>}
        </div>
      </div>

      <div className={styles.formRow}>
        {!theory && <div className={styles.field}>
          <span className={styles.fieldLabel}>Form-up · EVE time <span className={styles.optional}>optional</span></span>
          <div className={styles.formUpRow}>
            <input
              type="datetime-local"
              className={styles.input}
              value={form.formUp}
              onChange={(e) => set("formUp", e.target.value)}
              aria-label="Form-up time, EVE time (UTC)"
            />
            {[["Now", 0], ["+30m", 30], ["+1h", 60], ["+2h", 120]].map(([label, min]) => (
              <button key={label} type="button" className={styles.quickBtn} onClick={() => set("formUp", quickFormUp(min))}>
                {label}
              </button>
            ))}
            {form.formUp && (
              <button type="button" className={styles.quickBtn} onClick={() => set("formUp", "")}>Clear</button>
            )}
          </div>
          <LocalTimeHint iso={form.formUp ? eveInputToIso(form.formUp) : null} />
        </div>}

        {tags.length > 0 && (
          <label className={styles.field}>
            <span className={styles.fieldLabel}>Doctrine <span className={styles.optional}>optional</span></span>
            <select className={styles.input} value={form.doctrine} onChange={(e) => set("doctrine", e.target.value)}>
              <option value="">— none —</option>
              {tags.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
        )}
      </div>

      {!theory && <div className={styles.field}>
        <span className={styles.fieldLabel}>
          Wanted per role <span className={styles.optional}>optional — leave blank for no target</span>
        </span>
        <div className={styles.targetRow}>
          {ROLES.map((r) => (
            <label key={r} className={styles.targetField} data-role={r}>
              <span className={styles.roleGlyph} aria-hidden="true">{ROLE_META[r].glyph}</span>
              <span>{ROLE_META[r].label}</span>
              <input
                className={styles.targetInput}
                inputMode="numeric"
                value={form.targets[r]}
                placeholder="–"
                aria-label={`${ROLE_META[r].label} wanted`}
                onChange={(e) => setTarget(r, e.target.value)}
              />
            </label>
          ))}
        </div>
      </div>}

      <label className={styles.field}>
        <span className={styles.fieldLabel}>Notes <span className={styles.optional}>optional</span></span>
        <textarea
          className={styles.textarea}
          rows={2}
          maxLength={600}
          value={form.notes}
          placeholder={theory ? "What it's for, what it beats, what it's weak to…" : "Comms channel, staging system, what we're hunting…"}
          onChange={(e) => set("notes", e.target.value)}
        />
      </label>

      <div className={styles.formActions}>
        <button type="submit" className={styles.btnSolid} disabled={busy}>
          {busy ? "Saving…" : editing ? "Save changes" : theory ? "Create comp" : "Post fleet"}
        </button>
        <button type="button" className={styles.btnGhost} onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}

// ── List ─────────────────────────────────────────────────────────────────────

export function FleetCard({ fleet, now, onOpen }) {
  const phase = fleetPhase(fleet, now);
  const formUp = formUpLabel(fleet, now);
  const muted = phase === "past" || phase === "closed";
  return (
    <button
      type="button"
      className={styles.card}
      data-tank={fleet.tank}
      data-muted={muted || undefined}
      onClick={() => onOpen(fleet.id)}
    >
      <div className={styles.cardTop}>
        <PhaseBadge phase={phase} />
        <span className={styles.cardWhen} title={fleet.formUpAt ? whenTitle(fleet.formUpAt) : undefined}>{formUp}</span>
      </div>
      <div className={styles.cardName}>{fleet.name}</div>
      <div className={styles.cardFc}>
        <img className={styles.portraitXs} src={portrait(fleet.createdById)} alt="" loading="lazy" />
        FC {fleet.createdByName}
      </div>
      <KnobChips fleet={fleet} />
      <RoleStrip counts={fleet.counts} targets={fleet.targets} compact />
      <div className={styles.cardFoot}>
        <span>{fleet.counts?.total ?? 0} pilot{(fleet.counts?.total ?? 0) === 1 ? "" : "s"}</span>
        {fleet.myRoles?.length > 0 && (
          <span className={styles.youChip}>You: {fleet.myRoles.map((r) => ROLE_META[r]?.label ?? r).join(" · ")}</span>
        )}
      </div>
    </button>
  );
}

/** A theory comp on the list: its shape and who drew it up, no clock. */
export function TheoryCard({ comp, meId = null, onOpen }) {
  const total = comp.counts?.total ?? 0;
  return (
    <button type="button" className={styles.card} data-tank={comp.tank} onClick={() => onOpen(comp.id)}>
      <div className={styles.cardTop}>
        <span className={styles.phase} data-phase="theory">Theory</span>
        <span className={styles.cardWhen}>edited {timeAgo(comp.updatedAt) ?? "—"}</span>
      </div>
      <div className={styles.cardName}>{comp.name}</div>
      <div className={styles.cardFc}>
        <img className={styles.portraitXs} src={portrait(comp.createdById)} alt="" loading="lazy" />
        by {comp.createdByName}
      </div>
      <KnobChips fleet={comp} />
      <RoleStrip counts={comp.counts} compact />
      <div className={styles.cardFoot}>
        <span>{total} ship{total === 1 ? "" : "s"}</span>
        {meId && comp.createdById === Number(meId) && <span className={styles.youChip}>Yours</span>}
      </div>
    </button>
  );
}

const LIST_KINDS = [
  { value: "scheduled", label: "Scheduled", hint: "Real ops that pilots sign up for" },
  { value: "theory", label: "Theory", hint: "Comps on paper — rows of ships and fits, read through the same stats" },
];

function FleetList({ getAccessToken, tags, kind = "scheduled", meId = null, onKind, onOpen }) {
  const now = useNow(30_000);
  const theory = kind === "theory";
  const [fleets, setFleets] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const json = await api(getAccessToken, theory ? "/api/fleetcomp?kind=theory" : "/api/fleetcomp");
      setFleets(json.fleets ?? []);
      setHasMore(!!json.hasMore);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [getAccessToken, theory]);

  useEffect(() => { setFleets(null); setCreating(false); load(); }, [load]);

  async function create(form) {
    setBusy(true);
    try {
      const body = theory ? { ...bodyFromForm(form), kind: "theory" } : bodyFromForm(form);
      const json = await api(getAccessToken, "/api/fleetcomp", { method: "POST", body });
      showToast(theory ? "Comp created — add its rows" : "Fleet posted — now pick your role");
      onOpen(json.fleet.id);
    } catch (err) {
      showToast(err.message);
    } finally {
      setBusy(false);
    }
  }

  const { active, past } = useMemo(() => {
    const a = [];
    const p = [];
    for (const f of fleets ?? []) {
      const phase = fleetPhase(f, now);
      (phase === "live" || phase === "upcoming" ? a : p).push(f);
    }
    // Live first, newest first; then upcoming, soonest first.
    const rank = (f) => (fleetPhase(f, now) === "live" ? 0 : 1);
    const at = (f) => Date.parse(f.formUpAt ?? f.createdAt) || 0;
    a.sort((x, y) => rank(x) - rank(y) || (rank(x) === 0 ? at(y) - at(x) : at(x) - at(y)));
    return { active: a, past: sortPastFleets(p) };
  }, [fleets, now]);

  return (
    <div className={styles.listView}>
      <PageActions>
        <div className={styles.introActions}>
          <div className={styles.kindSwitch} role="radiogroup" aria-label="Which comps">
            {LIST_KINDS.map((k) => (
              <button
                key={k.value}
                type="button"
                role="radio"
                aria-checked={kind === k.value}
                data-on={kind === k.value || undefined}
                title={k.hint}
                onClick={() => onKind?.(k.value)}
              >
                {k.label}
              </button>
            ))}
          </div>
          <button type="button" className={styles.btnGhost} onClick={load} disabled={loading} title="Reload the list">
            ↻
          </button>
          {!creating && (
            <button type="button" className={styles.btnSolid} onClick={() => setCreating(true)}>
              {theory ? "+ New comp" : "+ New fleet"}
            </button>
          )}
        </div>
      </PageActions>
      <p className={styles.introText}>
        {theory
          ? "Draw up a comp on paper — rows of ships and fits — and read it through the same stats: coverage, DPS, tank, logi, speed and what it costs to field."
          : "Post a fleet — tank, size cap and style — and pilots pick a role. A ship or a full fit is optional, and feeds the coverage estimate."}
      </p>

      {creating && (
        <FleetForm kind={kind} tags={tags} busy={busy} onSubmit={create} onCancel={() => setCreating(false)} />
      )}

      {error && (
        <div className={styles.errBar}>
          <span>⚠ Couldn't load {theory ? "comps" : "fleets"}: {error}</span>
          <button type="button" className={styles.btnGhost} onClick={load}>Retry</button>
        </div>
      )}

      {loading && !fleets && <SkeletonRows rows={4} label={theory ? "Loading comps" : "Loading fleets"} />}

      {fleets && theory && (
        <section className={styles.section}>
          <div className={styles.sectionHead}>
            Theory comps <span className={styles.sectionCount}>{fleets.length}</span>
          </div>
          {fleets.length ? (
            <div className={styles.cardGrid}>
              {fleets.map((f) => <TheoryCard key={f.id} comp={f} meId={meId} onOpen={onOpen} />)}
            </div>
          ) : (
            <div className={styles.empty}>
              <div className={styles.emptyGlyphs} aria-hidden="true">
                {ROLES.map((r) => <span key={r} data-role={r}>{ROLE_META[r].glyph}</span>)}
              </div>
              <p>No comps drawn up yet. Got an idea for one?</p>
              {!creating && (
                <button type="button" className={styles.btnSolid} onClick={() => setCreating(true)}>+ Start a comp</button>
              )}
            </div>
          )}
          {hasMore && (
            <p className={styles.listNote}>
              Showing the {fleets.length} most recently edited comps. Older ones are kept and still open from their link.
            </p>
          )}
        </section>
      )}

      {fleets && !theory && (
        <>
          <section className={styles.section}>
            <div className={styles.sectionHead}>
              Live &amp; upcoming <span className={styles.sectionCount}>{active.length}</span>
            </div>
            {active.length ? (
              <div className={styles.cardGrid}>
                {active.map((f) => <FleetCard key={f.id} fleet={f} now={now} onOpen={onOpen} />)}
              </div>
            ) : (
              <div className={styles.empty}>
                <div className={styles.emptyGlyphs} aria-hidden="true">
                  {ROLES.map((r) => <span key={r} data-role={r}>{ROLE_META[r].glyph}</span>)}
                </div>
                <p>No fleets on the board. FCing tonight?</p>
                {!creating && (
                  <button type="button" className={styles.btnSolid} onClick={() => setCreating(true)}>+ Post a fleet</button>
                )}
              </div>
            )}
          </section>

          {past.length > 0 && (
            <details className={styles.pastSection}>
              <summary className={styles.sectionHead}>
                Past fleets <span className={styles.sectionCount}>{past.length}</span>
              </summary>
              <div className={styles.cardGrid}>
                {past.map((f) => <FleetCard key={f.id} fleet={f} now={now} onOpen={onOpen} />)}
              </div>
            </details>
          )}
        </>
      )}
    </div>
  );
}

// ── Detail: stats + coverage ─────────────────────────────────────────────────

function Stat({ label, value, sub, tone, title }) {
  return (
    <div className={styles.stat} data-tone={tone} title={title}>
      <span className={styles.statLabel}>{label}</span>
      <span className={styles.statValue}>{value}</span>
      {sub && <span className={styles.statSub}>{sub}</span>}
    </div>
  );
}

/**
 * The readiness strip. Each tile is a count of something on the sheet — or,
 * for a theory comp (`unit="ship"`), of the ships its rows add up to, plus
 * what the comp costs to field.
 */
export function StatStrip({ stats, unit = "pilot", rows = null, cost = null }) {
  const dash = "—";
  const ship = unit === "ship";
  return (
    <div className={styles.statStrip}>
      <Stat
        label={ship ? "Ships" : "Pilots"}
        value={stats.pilots}
        sub={ship ? (rows != null ? `${rows} row${rows === 1 ? "" : "s"}` : null) : stats.wanted ? `of ${stats.wanted} wanted` : null}
        tone={stats.wanted && stats.pilots < stats.wanted ? "warn" : undefined}
      />
      <Stat
        label={ship ? "With a fit" : "Fits shared"}
        value={stats.fitsShared == null ? dash : `${stats.fitsShared} / ${stats.pilots}`}
        title={ship ? "Ships whose row has a full fit — the stats read these" : "Pilots who pasted a fit — the coverage estimate reads these"}
      />
      <Stat
        label="On doctrine"
        value={stats.onDoctrine == null ? dash : `${stats.onDoctrine} / ${stats.fitsShared}`}
        title="Shared fits that exactly match a fit in the doctrine library (ammo, drones and cargo aside)"
        tone={stats.onDoctrine != null && stats.onDoctrine === stats.fitsShared ? "good" : undefined}
      />
      <Stat
        label="Logi ratio"
        value={stats.logiRatio == null ? dash : `1 : ${stats.logiRatio}`}
        title={`One logi ${unit} per this many others`}
      />
      <Stat
        label="Over size cap"
        value={stats.overSize == null ? dash : `${stats.overSize} / ${stats.sized}`}
        tone={stats.overSize == null ? undefined : stats.overSize ? "bad" : "good"}
        title={`Hulls bigger than the cap, out of the ${unit}s with a known hull`}
      />
      <Stat
        label="Off tank"
        value={stats.offTank == null ? dash : `${stats.offTank} / ${stats.tanked}`}
        tone={stats.offTank ? "warn" : undefined}
        title="Fits whose modules read as the other tank type, out of the fits that read as either"
      />
      {cost && (
        <Stat
          label="Fleet cost"
          value={cost.total == null ? dash : fmtIsk(cost.total)}
          sub={costNote(cost)}
          tone={cost.unpriced || cost.partial ? "warn" : undefined}
          title="Jita sell for every hull and module in the comp — what it costs to field, and to lose"
        />
      )}
      {stats.hullMix.length > 0 && (
        <div className={styles.hullMix}>
          <span className={styles.statLabel}>Hull mix</span>
          <div className={styles.hullChips}>
            {stats.hullMix.map((h) => (
              <span key={h.cls} className={styles.hullChip}>{h.cls} <b>{h.count}</b></span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** The line under the fleet-cost tile: what the number leaves out, if anything. */
function costNote(cost) {
  if (cost.loading) return "pricing…";
  const parts = [];
  if (cost.unpriced) parts.push(`${cost.unpriced} ship${cost.unpriced === 1 ? "" : "s"} unpriced`);
  if (cost.partial) parts.push(`${cost.partial} priced in part`);
  if (cost.hullOnly) parts.push(`${cost.hullOnly} hull only`);
  if (cost.noShip) parts.push(`${cost.noShip} with no ship named`);
  return parts.length ? parts.join(" · ") : cost.total == null ? null : "Jita sell";
}

const COVERAGE = [
  { key: "damage", label: "Damage", glyph: ROLE_META.dps.glyph, role: "dps", empty: "No damage on the sheet yet" },
  { key: "tackle", label: "Tackle", glyph: ROLE_META.tackle.glyph, role: "tackle", empty: "Nothing to hold a target down" },
  { key: "ewar", label: "EWAR", glyph: ROLE_META.ewar.glyph, role: "ewar", empty: "No EWAR" },
  { key: "logi", label: "Logi", glyph: ROLE_META.logi.glyph, role: "logi", empty: "No reps" },
];

/**
 * Estimated coverage per capability: the share of the fleet that can do it.
 * The estimate is stated on the panel rather than buried — a pilot counts by
 * the role they picked or by what their fit carries, and module totals are read
 * from the fits that were shared, never extrapolated. Damage names the hulls
 * bringing it instead of a module total (see fleetCoverage).
 */
export function CoveragePanel({ coverage, tank, unit = "pilot" }) {
  const total = coverage.total;
  const many = `${unit}s`;
  return (
    <section className={`${styles.panel} ${styles.coveragePanel}`} aria-labelledby="fc-coverage">
      <div className={styles.panelHead}>
        <h3 id="fc-coverage" className={styles.panelTitle}>Estimated coverage</h3>
        <span className={styles.panelNote}>
          {total
            ? `Fits from ${coverage.fits} of ${total} ${total === 1 ? unit : many} · ${many} without one count by role`
            : unit === "ship" ? "Fills in as you add rows" : "Fills in as pilots sign up"}
        </span>
      </div>
      <div className={styles.coverageGrid}>
        {COVERAGE.map((c) => {
          const cap = coverage[c.key];
          const pct = Math.round(cap.share * 100);
          // Damage names its hulls; a gun count says nothing about damage.
          const byHull = c.key === "damage";
          const detail = byHull
            ? hullDetail(cap.hulls, { unnamed: cap.unnamed })
            : coverageDetail(c.key, cap.modules);
          const fullHulls = byHull ? hullDetail(cap.hulls, { unnamed: cap.unnamed, max: Infinity }) : "";
          const none = total > 0 && cap.pilots === 0;
          return (
            <div key={c.key} className={styles.coverCard} data-role={c.role} data-none={none || undefined}>
              <div className={styles.coverHead}>
                <span className={styles.roleGlyph} aria-hidden="true">{c.glyph}</span>
                <span className={styles.coverLabel}>{c.label}</span>
                <span className={styles.coverPct}>{total ? `${pct}%` : "—"}</span>
              </div>
              <div
                className={styles.meter}
                role="meter"
                aria-label={`${c.label} coverage`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={pct}
              >
                <span className={styles.meterFill} style={{ width: `${pct}%` }} />
              </div>
              <div className={styles.coverPilots}>
                {total ? `${cap.pilots} of ${total} ${total === 1 ? unit : many}` : `No ${many} yet`}
              </div>
              <div className={styles.coverDetail} title={fullHulls !== detail ? fullHulls : undefined}>
                {none ? c.empty : detail || (total && !byHull ? "No modules read from fits" : "")}
              </div>
              {c.key === "logi" && coverage.offTankReps > 0 && (
                <div className={styles.coverWarn}>
                  {coverage.offTankReps} rep{coverage.offTankReps === 1 ? " is" : "s are"} {tank === "armor" ? "shield" : "armor"} — no help to a{tank === "armor" ? "n armor" : " shield"} fleet
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

// ── Detail: roster ───────────────────────────────────────────────────────────

function PilotRow({ slot, fleet, match, stats, ammo = null, mine, self, removable, fitEditable = false, busy, onRemove, onEditFit }) {
  const [open, setOpen] = useState(false);
  // Someone with fit rights (a Fleet Comp editor, the FC, leadership) fixing
  // another pilot's ship. Never offered on your own slot — that's Your slot.
  const [editingFit, setEditingFit] = useState(false);
  const [fitText, setFitText] = useState("");
  const startFitEdit = () => { setFitText(slot.fit ?? slot.shipName ?? ""); setEditingFit(true); };
  const saveFit = async () => {
    if (await onEditFit?.(slot.characterId, fitText)) setEditingFit(false);
  };
  const offTank = slot.fitTank && slot.fitTank !== fleet.tank;
  const viaAlt = slot.addedById && slot.addedById !== slot.characterId && slot.addedByName;
  return (
    <li className={styles.pilot} data-mine={mine || undefined}>
      {/* Name and buttons share the top row; ship and numbers get the card's
          full width below. With all of it in one row, a narrow column left the
          name ~25px and broke it three letters to a line. */}
      <div className={styles.pilotHead}>
        <img className={styles.portrait} src={portrait(slot.characterId)} alt="" loading="lazy" />
        <div className={styles.pilotHeadName} title={slot.characterName}>
          <span className={styles.pilotNameText}>{slot.characterName}</span>
          {mine && <span className={styles.youTag}>{self ? "you" : "your alt"}</span>}
        </div>
        <div className={styles.pilotActions}>
          {slot.fit && (
            <button type="button" className={styles.iconBtn} aria-expanded={open} onClick={() => setOpen((o) => !o)}
              title={open ? "Hide fit" : "Show fit"}>
              {open ? "▴ fit" : "▾ fit"}
            </button>
          )}
          {fitEditable && !editingFit && (
            <button type="button" className={styles.iconBtn} disabled={busy} onClick={startFitEdit}
              title={`Change ${slot.characterName}'s ship or fit`}>
              ✎ fit
            </button>
          )}
          {removable && (mine ? (
            <button type="button" className={styles.iconBtn} disabled={busy} onClick={() => onRemove(slot.characterId)}
              title="Take this character off the sheet">✕</button>
          ) : (
            <ConfirmButton className={styles.iconBtn} disabled={busy} confirmLabel="Remove?"
              onConfirm={() => onRemove(slot.characterId)} title={`Remove ${slot.characterName}`}>✕</ConfirmButton>
          ))}
        </div>
      </div>
      <div className={styles.pilotBody}>
        <div className={styles.pilotShip}>
          {slot.shipTypeId && <img className={styles.shipIcon} src={shipIcon(slot.shipTypeId)} alt="" loading="lazy" />}
          {slot.shipName
            ? <span className={styles.pilotShipName}>{slot.shipName}{slot.shipClass ? <span className={styles.dim}> · {slot.shipClass}</span> : null}</span>
            : <span className={styles.dim}>No ship given</span>}
        </div>
        {viaAlt && <div className={styles.pilotVia}>slotted by {slot.addedByName}</div>}
        {slot.fitEditedByName && (
          <div className={styles.pilotVia} title={slot.fitEditedAt ? `Changed ${timeAgo(slot.fitEditedAt) ?? ""}` : undefined}>
            fit set by {slot.fitEditedByName}
          </div>
        )}
        {stats && !stats.error && (
          <div className={styles.pilotNumbers}>
            <span data-fam="damage"><b>{fmtStat(stats.dps)}</b> dps</span>
            <span data-fam="tank"><b>{fmtStat(stats.ehp)}</b> ehp</span>
            {(stats.remoteArmor > 0 || stats.remoteShield > 0) && (
              <span data-fam="logi"><b>{fmtStat(stats.remoteArmor + stats.remoteShield)}</b> reps/s</span>
            )}
          </div>
        )}
        {stats?.error && (
          <div className={styles.pilotVia} title={stats.error}>⚠ fit couldn't be read</div>
        )}
        <AmmoLine ammo={ammo} id={slot.characterId} />
      </div>
      {(match || slot.overSize || offTank) && (
        <div className={styles.pilotChips}>
          {match && <span className={styles.tagGood} title={match.name}>✓ {match.doctrine} fit</span>}
          {slot.overSize && <span className={styles.tagBad}>▲ over size cap</span>}
          {offTank && <span className={styles.tagWarn}>reads {TANK_META[slot.fitTank]?.label.toLowerCase()}-tanked</span>}
        </div>
      )}
      {editingFit && (
        <div className={styles.fitBox}>
          <textarea
            className={`${styles.textarea} ${styles.fitEdit}`}
            value={fitText}
            rows={8}
            spellCheck={false}
            aria-label={`${slot.characterName}'s ship or fit`}
            placeholder="A hull name, or a whole EFT fit"
            onChange={(e) => setFitText(e.target.value)}
          />
          <div className={styles.fitEditActions}>
            <button type="button" className={styles.btnGhostSm} disabled={busy} onClick={saveFit}>Save fit</button>
            <button type="button" className={styles.btnGhostSm} disabled={busy} onClick={() => setEditingFit(false)}>Cancel</button>
            <span className={styles.dim}>{slot.characterName} will see that you changed it</span>
          </div>
        </div>
      )}
      {open && slot.fit && (
        <div className={styles.fitBox}>
          <pre className={styles.fitText}>{slot.fit}</pre>
          <button type="button" className={styles.btnGhostSm} onClick={() => copyText(slot.fit, "Fit")}>⧉ Copy fit</button>
        </div>
      )}
    </li>
  );
}

/** The four role columns, with the comp bar and any hints above them. */
export function RosterBoard({ fleet, slots, counts, doctrine = [], fitStats = null, ammo = null, meId, myIds = [], canManage = false, canEditFits = false, busyId = null, onRemove, onEditFit, onJoinRole }) {
  const groups = groupByRole(slots);
  const hints = compHints(counts, fleet.targets);
  const mineSet = new Set([Number(meId), ...myIds.map(Number)]);
  const imIn = slots.some((s) => mineSet.has(s.characterId));
  const matches = useMemo(() => {
    const m = new Map();
    for (const s of slots) if (s.fit) m.set(s.characterId, matchDoctrineFit(s.fit, doctrine));
    return m;
  }, [slots, doctrine]);

  return (
    <section className={`${styles.panel} ${styles.rosterPanel}`} aria-labelledby="fc-roster">
      <div className={styles.panelHead}>
        <h3 id="fc-roster" className={styles.panelTitle}>Roster</h3>
        <span className={styles.panelNote}>{counts.total} pilot{counts.total === 1 ? "" : "s"}</span>
      </div>

      {hints.length > 0 && (
        <div className={styles.hints}>
          {hints.map((h) => <span key={h.text} className={styles.hint} data-tone={h.tone}>{h.text}</span>)}
        </div>
      )}

      <div className={styles.board}>
        {ROLES.map((r) => {
          const st = roleStatus(counts[r], fleet.targets?.[r]);
          return (
            <div key={r} className={styles.column} data-role={r}>
              <div className={styles.columnHead}>
                <span className={styles.roleGlyph} aria-hidden="true">{ROLE_META[r].glyph}</span>
                <span className={styles.columnLabel}>{ROLE_META[r].label}</span>
                <span className={styles.columnCount} data-met={st.met === true || undefined}>{st.text}</span>
              </div>
              {st.need ? <div className={styles.columnNeed}>need {st.need} more</div> : null}
              {groups[r].length ? (
                <ul className={styles.pilotList}>
                  {groups[r].map((s) => (
                    <PilotRow
                      key={s.characterId}
                      slot={s}
                      fleet={fleet}
                      match={matches.get(s.characterId) ?? null}
                      stats={fitStats?.get(s.characterId) ?? null}
                      ammo={ammo}
                      mine={mineSet.has(s.characterId)}
                      self={s.characterId === Number(meId)}
                      removable={canRemoveSlot(s, { meId, myIds, fleet, canManage })}
                      fitEditable={canEditSlotFit(s, { meId, myIds, canEditFits })}
                      busy={busyId === s.characterId}
                      onRemove={onRemove}
                      onEditFit={onEditFit}
                    />
                  ))}
                </ul>
              ) : (
                <div className={styles.columnEmpty}>
                  <span>Nobody yet</span>
                  {onJoinRole && !imIn && fleet.status === "open" && meId && (
                    <button type="button" className={styles.linkBtn} onClick={() => onJoinRole(r)}>
                      Take {ROLE_META[r].label}
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

// ── Detail: your slot ────────────────────────────────────────────────────────

/**
 * The one action most people come here for. One click on a role puts the
 * chosen character on the sheet (or moves them); the ship box is optional and
 * is only sent when it was touched, so switching role never drops a fit.
 */
export function JoinPanel({ fleet, slots, characters = [], meId, doctrine = [], plan = [], busy = false, onSlot, onLeave }) {
  const chars = characters.length ? characters : (meId ? [{ id: Number(meId), name: "You", self: true }] : []);
  const [charId, setCharId] = useState(() => Number(meId) || null);
  const existing = slots.find((s) => s.characterId === Number(charId)) ?? null;
  const seed = existing?.fit ?? existing?.shipName ?? "";
  const [shipText, setShipText] = useState(seed);
  const [dirty, setDirty] = useState(false);
  const closed = fleet.status !== "open";

  // Follow the slot (another device, a main editing its alt) while the box is
  // untouched; never overwrite what the member is typing.
  useEffect(() => { if (!dirty) setShipText(seed); }, [seed, dirty]);

  const header = parseEftHeader(shipText);
  const trimmed = shipText.trim();
  const detected = header?.ship ?? (trimmed && !trimmed.includes("\n") ? trimmed : null);
  const fitOptions = useMemo(() => doctrineFitOptions(doctrine, fleet.doctrine), [doctrine, fleet.doctrine]);
  const charName = chars.find((c) => c.id === Number(charId))?.name ?? "You";
  const planRows = useMemo(() => planFill(plan, slots), [plan, slots]);

  async function pick(role) {
    if (closed || busy || !charId) return;
    if (existing?.role === role && !dirty) return;
    const body = { role, characterId: Number(charId) };
    if (!existing || dirty) body.ship = shipText;
    if (await onSlot(body)) setDirty(false);
  }

  // A row of the comp the fleet was scheduled from: its role, and its fit (or
  // hull) in the ship box, in one click. A row that names no ship is just the
  // role, keeping whatever is in the box. The box shows the row's ship before
  // the save lands, and stays an unsaved edit if the save fails.
  async function takeRow(row) {
    if (closed || busy || !charId) return;
    const ship = planShipText(row);
    const body = { role: row.role, characterId: Number(charId) };
    if (ship) {
      body.ship = ship;
      setShipText(ship);
      setDirty(true);
    } else if (!existing || dirty) {
      body.ship = shipText;
    }
    if (await onSlot(body)) setDirty(false);
  }

  async function saveShip() {
    if (!existing) return;
    if (await onSlot({ role: existing.role, characterId: Number(charId), ship: shipText })) setDirty(false);
  }

  return (
    <section className={styles.joinPanel} aria-labelledby="fc-join">
      <h3 id="fc-join" className={styles.panelTitle}>Your slot</h3>

      {chars.length > 1 && (
        <label className={styles.field}>
          <span className={styles.fieldLabel}>Slot as</span>
          <select
            className={styles.input}
            value={charId ?? ""}
            onChange={(e) => { setCharId(Number(e.target.value)); setDirty(false); }}
          >
            {chars.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}{c.self ? " (you)" : ""}{slots.some((s) => s.characterId === c.id) ? " — on the sheet" : ""}
              </option>
            ))}
          </select>
        </label>
      )}

      <div className={styles.joinStatus}>
        {closed
          ? "This fleet is closed."
          : existing
            ? <>{charName} is in as <b data-role={existing.role}>{ROLE_META[existing.role]?.label}</b>. Pick another role to switch.</>
            : <>Pick a role to put {chars.length > 1 ? charName : "yourself"} on the sheet.</>}
      </div>

      <div className={styles.roleTiles}>
        {ROLES.map((r) => {
          const on = existing?.role === r;
          return (
            <button
              key={r}
              type="button"
              className={styles.roleTile}
              data-role={r}
              data-on={on || undefined}
              aria-pressed={on}
              disabled={closed || busy || !charId}
              onClick={() => pick(r)}
              title={ROLE_META[r].hint}
            >
              <span className={styles.roleTileGlyph} aria-hidden="true">{ROLE_META[r].glyph}</span>
              <span className={styles.roleTileLabel}>{ROLE_META[r].label}</span>
              <span className={styles.roleTileHint}>{on ? "✓ your role" : ROLE_META[r].hint}</span>
            </button>
          );
        })}
      </div>

      {planRows.length > 0 && (
        <div className={styles.planBox}>
          <span className={styles.fieldLabel}>From the comp <span className={styles.optional}>pick a ship</span></span>
          <ul className={styles.planList}>
            {planRows.map((r) => {
              const mine = r.pilots.some((p) => p.characterId === Number(charId));
              const fitName = r.fit ? parseEftHeader(r.fit)?.fitName : null;
              const hull = r.shipName || "Any ship";
              return (
                <li key={r.id}>
                  <button
                    type="button"
                    className={styles.planRow}
                    data-role={r.role}
                    data-on={mine || undefined}
                    data-full={(r.full && !mine) || undefined}
                    aria-pressed={mine}
                    disabled={closed || busy || !charId}
                    onClick={() => takeRow(r)}
                    title={`${ROLE_META[r.role].label} in ${r.shipName ? `a ${r.shipName}` : "any ship"}`
                      + (r.fit ? " — puts the comp's fit in your ship box" : "")
                      + (r.pilots.length ? `\nFlying it: ${r.pilots.map((p) => p.characterName).join(", ")}` : "")}
                  >
                    <span className={styles.planGlyph} aria-hidden="true">{ROLE_META[r.role].glyph}</span>
                    <span className={styles.planShip}>
                      <span className={styles.planHull}>{hull}</span>
                      <span className={styles.planSub}>
                        {ROLE_META[r.role].label}{fitName ? ` · ${fitName}` : r.fit ? " · fit" : ""}
                      </span>
                    </span>
                    <span className={styles.planCount}>
                      {mine ? "✓ you · " : ""}{r.taken} / {r.count}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className={styles.shipBox}>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>Ship or fit <span className={styles.optional}>optional</span></span>
          <textarea
            className={styles.textarea}
            rows={shipText.includes("\n") ? 6 : 2}
            value={shipText}
            disabled={closed}
            placeholder={"Caracal\n— or paste an EFT fit from Pyfa / the fitting window"}
            onChange={(e) => { setShipText(e.target.value); setDirty(true); }}
          />
        </label>
        <div className={styles.shipMeta}>
          {detected
            ? <span>Hull: <b>{detected}</b>{header ? " · full fit" : ""}</span>
            : <span className={styles.dim}>A fit adds its modules to the coverage estimate</span>}
        </div>
        {fitOptions.length > 0 && !closed && (
          <select
            className={styles.input}
            value=""
            aria-label="Use a doctrine fit"
            onChange={(e) => {
              const entry = doctrine.find((d) => String(d.id) === e.target.value);
              if (entry?.fitting) { setShipText(entry.fitting); setDirty(true); }
            }}
          >
            <option value="">⚑ Use a doctrine fit…</option>
            {fitOptions.map((g) => (
              <optgroup key={g.doctrine} label={g.doctrine}>
                {g.entries.map((d) => <option key={d.id} value={d.id}>{d.name || parseEftHeader(d.fitting)?.ship || "Fit"}</option>)}
              </optgroup>
            ))}
          </select>
        )}
        {existing && dirty && !closed && (
          <div className={styles.shipActions}>
            <button type="button" className={styles.btnSolidSm} disabled={busy} onClick={saveShip}>Save ship</button>
            <button type="button" className={styles.btnGhostSm} disabled={busy} onClick={() => setDirty(false)}>Undo</button>
          </div>
        )}
      </div>

      {existing && (
        <button type="button" className={styles.leaveBtn} disabled={busy} onClick={() => onLeave(Number(charId))}
          title={chars.length > 1 ? `Leave fleet (${charName})` : "Leave fleet"}>
          Leave fleet{chars.length > 1 ? ` (${charName})` : ""}
        </button>
      )}
    </section>
  );
}

// ── Detail ───────────────────────────────────────────────────────────────────

function FleetDetail({ fleetId, getAccessToken, meId, doctrine, tags, onBack, onOpen, onOpenDoctrine, onOpenSrp }) {
  const now = useNow(30_000);
  const { data, error, loading, apply } = useFleetSheet(fleetId, getAccessToken);
  const [characters, setCharacters] = useState([]);
  const [busy, setBusy] = useState(false);
  const [busyId, setBusyId] = useState(null);
  // The fleet as it was when the editor opened, or null when closed. The form
  // is seeded from it once and saves are diffed against it, so a poll landing
  // mid-edit (every slot change bumps the rev) neither resets what the FC is
  // typing nor reverts a field someone else changed in the meantime.
  const [editing, setEditing] = useState(null);

  useEffect(() => {
    let off = false;
    api(getAccessToken, "/api/fleetcomp/characters")
      .then((j) => { if (!off) setCharacters(j.characters ?? []); })
      .catch(() => {});
    return () => { off = true; };
  }, [getAccessToken]);

  const myIds = useMemo(() => characters.map((c) => c.id), [characters]);
  const fleet = data?.fleet;
  const slots = useMemo(() => data?.slots ?? [], [data]);
  const counts = data?.counts ?? { dps: 0, tackle: 0, ewar: 0, logi: 0, total: 0 };
  const coverage = useMemo(() => fleetCoverage(slots, fleet), [slots, fleet]);
  const stats = useMemo(() => fleetStats(slots, fleet, doctrine), [slots, fleet, doctrine]);
  const [skillLevel, setSkillLevel] = useState(readSkillLevel);
  const fit = useFitStats(slots, skillLevel);
  const ammo = useAmmoView(fit);
  const chooseLevel = (l) => {
    setSkillLevel(l);
    try { localStorage.setItem(SKILL_KEY, String(l)); } catch { /* per-viewer convenience only */ }
  };

  async function write(path, opts, { busyFor = null } = {}) {
    setBusy(true);
    setBusyId(busyFor);
    try {
      const json = await api(getAccessToken, path, opts);
      apply(json);
      return true;
    } catch (err) {
      showToast(err.message);
      return false;
    } finally {
      setBusy(false);
      setBusyId(null);
    }
  }

  const slot = (body) => write(`/api/fleetcomp/${fleetId}/slots`, { method: "POST", body });
  const remove = (characterId) =>
    write(`/api/fleetcomp/${fleetId}/slots/${characterId}`, { method: "DELETE" }, { busyFor: characterId });
  // Another pilot's ship or fit, by someone with fit rights (0.125.0).
  const editFit = async (characterId, ship) => {
    const ok = await write(`/api/fleetcomp/${fleetId}/slots`, { method: "POST", body: { characterId, ship } }, { busyFor: characterId });
    if (ok) showToast("Fit updated");
    return !!ok;
  };

  async function saveEdit(form) {
    const body = changedFields(editing, form);
    if (!Object.keys(body).length) { setEditing(null); return; }
    if (await write(`/api/fleetcomp/${fleetId}`, { method: "PATCH", body })) {
      setEditing(null);
      showToast("Fleet updated");
    }
  }

  async function del() {
    setBusy(true);
    try {
      await api(getAccessToken, `/api/fleetcomp/${fleetId}`, { method: "DELETE" });
      showToast("Fleet deleted");
      onBack("scheduled");
    } catch (err) {
      showToast(err.message);
      setBusy(false);
    }
  }

  // "Save as theory": the sheet as it stands, as a comp on paper — pilots
  // grouped by role and what they brought, so it can be tweaked and compared.
  async function saveAsTheory() {
    const { lines, dropped } = linesFromSlots(slots);
    setBusy(true);
    try {
      const json = await api(getAccessToken, "/api/fleetcomp", {
        method: "POST",
        body: {
          kind: "theory",
          name: `${fleet.name} (theory)`.slice(0, 80),
          tank: fleet.tank, maxSize: fleet.maxSize, style: fleet.style,
          doctrine: fleet.doctrine, notes: fleet.notes,
          lines,
        },
      });
      showToast(dropped
        ? `Saved as a theory comp — ${dropped} ship${dropped === 1 ? "" : "s"} in rare one-offs left out (30 rows max)`
        : "Saved as a theory comp");
      onOpen(json.fleet.id, "theory");
    } catch (err) {
      showToast(err.message);
      setBusy(false);
    }
  }

  if (error === "notFound") {
    return (
      <div className={styles.listView}>
        <button type="button" className={styles.backBtn} onClick={() => onBack()}>← Back to the list</button>
        <div className={styles.empty}>
          <p>This fleet doesn't exist any more — it was deleted, or it's old enough to have been cleared out.</p>
        </div>
      </div>
    );
  }

  if (!fleet) {
    return (
      <div className={styles.listView}>
        <button type="button" className={styles.backBtn} onClick={() => onBack()}>← Back to the list</button>
        {error ? (
          <div className={styles.errBar}><span>⚠ Couldn't load this fleet: {error}</span></div>
        ) : loading ? <SkeletonRows rows={6} label="Loading fleet" /> : null}
      </div>
    );
  }

  if (fleet.kind === "theory") {
    return (
      <TheoryDetail
        fleetId={fleetId}
        sheet={{ data, error, apply }}
        getAccessToken={getAccessToken}
        doctrine={doctrine}
        tags={tags}
        onBack={onBack}
        onOpen={onOpen}
        onOpenDoctrine={onOpenDoctrine}
      />
    );
  }

  const phase = fleetPhase(fleet, now);
  const closed = fleet.status !== "open";

  return (
    <div className={styles.detail}>
      <nav className={styles.crumbs} aria-label="Fleet navigation">
        <button type="button" className={styles.backBtn} onClick={() => onBack("scheduled")}>← All fleets</button>
        <span className={styles.crumbHere}>{fleet.name}</span>
        <div className={styles.crumbActions}>
          <button type="button" className={styles.btnGhostSm} title={`Copy ${fleetLink(fleet)}`}
            onClick={() => copyText(fleetLink(fleet), "Link")}>
            ⧉ Link
          </button>
          {/* The op's own SRP fleet, created when it was scheduled (0.128.0):
              file losses there, and see the op's ISK efficiency. */}
          {data.srp?.slug && onOpenSrp && (
            <button
              type="button"
              className={styles.btnGhostSm}
              title="Open this op's SRP fleet — file losses and see its ISK efficiency"
              onClick={() => onOpenSrp(data.srp.slug)}
            >
              ⛨ SRP
            </button>
          )}
          <button
            type="button"
            className={styles.btnGhostSm}
            title="Copy a ready-to-post Discord message: what, when (Discord shows the time in each reader's own time zone), and which roles are still wanted"
            onClick={() => copyText(buildPingText(fleet, counts, { url: fleetLink(fleet) }), "Ping")}
          >
            ⧉ Ping text
          </button>
          <button
            type="button"
            className={styles.btnGhostSm}
            disabled={busy || !slots.length}
            onClick={saveAsTheory}
            title="Copy this sheet into a theory comp — pilots grouped into rows — to tweak or compare"
          >
            ⎘ Save as theory
          </button>
          {data.canManage && (
            <>
              <button type="button" className={styles.btnGhostSm} disabled={busy} onClick={() => setEditing((e) => (e ? null : fleet))}>
                {editing ? "Close editor" : "✎ Edit"}
              </button>
              <button
                type="button"
                className={styles.btnGhostSm}
                disabled={busy}
                onClick={() => write(`/api/fleetcomp/${fleetId}`, { method: "PATCH", body: { status: closed ? "open" : "closed" } })}
                title={closed ? "Let pilots sign up again" : "Stop new sign-ups — the sheet stays readable"}
              >
                {closed ? "Reopen" : "Close sign-ups"}
              </button>
              <ConfirmButton className={styles.btnDangerSm} disabled={busy} confirmLabel="Delete for everyone?" onConfirm={del}>
                Delete
              </ConfirmButton>
            </>
          )}
        </div>
      </nav>

      {error && <div className={styles.noticeBar}>Connection hiccup — showing the last copy ({error}). Retrying.</div>}

      <header className={styles.hero} data-tank={fleet.tank}>
        <div className={styles.heroTop}>
          <PhaseBadge phase={phase} />
          <span className={styles.heroWhen}>{formUpLabel(fleet, now)}</span>
          {fleet.formUpAt && <span className={styles.heroEve}>{fmtEveTime(fleet.formUpAt)}</span>}
          {fleet.formUpAt && <LocalTime iso={fleet.formUpAt} className={styles.heroLocal} />}
        </div>
        <h2 className={styles.heroName}>{fleet.name}</h2>
        <div className={styles.heroFc}>
          <img className={styles.portraitSm} src={portrait(fleet.createdById, 64)} alt="" />
          <span className={styles.heroFcName}>FC <b>{fleet.createdByName}</b></span>
          <span className={styles.dim}>· posted {timeAgo(fleet.createdAt) ?? "—"}</span>
        </div>
        <KnobChips fleet={fleet} onDoctrine={onOpenDoctrine} />
        {fleet.notes && <p className={styles.heroNotes}>{fleet.notes}</p>}
      </header>

      {editing && (
        <FleetForm key={fleet.id} fleet={editing} tags={tags} busy={busy} onSubmit={saveEdit} onCancel={() => setEditing(null)} />
      )}

      <StatStrip stats={stats} />

      <div className={styles.layout}>
        <aside className={styles.side}>
          <JoinPanel
            fleet={fleet}
            slots={slots}
            characters={characters}
            meId={meId}
            doctrine={doctrine}
            plan={data.lines}
            busy={busy}
            onSlot={slot}
            onLeave={remove}
          />
        </aside>
        <div className={styles.main}>
          <CoveragePanel coverage={coverage} tank={fleet.tank} />
          <FirepowerPanel fleet={fleet} slots={slots} fit={ammo.fit} ammo={ammo} level={skillLevel} onLevel={chooseLevel} />
        </div>
      </div>

      {/* Full width on purpose: four role columns inside the main column left
          a pilot's name ~70px to wrap in. */}
      <RosterBoard
        fleet={fleet}
        slots={slots}
        counts={counts}
        doctrine={doctrine}
        fitStats={ammo.fit.byChar}
        ammo={ammo}
        meId={meId}
        myIds={myIds}
        canManage={data.canManage}
        canEditFits={!!data.canEditFits}
        busyId={busyId}
        onRemove={remove}
        onEditFit={editFit}
        onJoinRole={(role) => slot({ role, characterId: Number(meId) })}
      />
    </div>
  );
}

// ── Theory comp ──────────────────────────────────────────────────────────────

const ROW_CHECK = {
  unknown: { tag: "tagBad", text: "unknown ship" },
  not_ship: { tag: "tagBad", text: "not a ship hull" },
  unverified: { tag: "tagWarn", text: "hull not checked — EVE's API was down" },
};

/**
 * One row of a theory comp: a role, how many, and the ship or fit. The verdict
 * chips are the same ones a pilot's slot gets, and appear once the save has
 * caught up with what was typed (`slot.pending` until then).
 */
export function CompRow({ row, slot, fleet, doctrine = [], stats = null, ammo = null, shipsLeft = MAX_THEORY_SHIPS, readOnly = false, dragHandle = null, onChange, onRemove }) {
  const box = readShipBox(row.ship);
  // The most this row may hold: the per-row cap, and whatever the comp's
  // ship total leaves — a save past either is one the server refuses.
  const maxCount = Math.max(row.count, Math.min(MAX_LINE_COUNT, row.count + shipsLeft));
  const [open, setOpen] = useState(() => !readOnly && !row.ship);
  const match = box.fit && doctrine.length ? matchDoctrineFit(box.fit, doctrine) : null;
  const offTank = slot?.fitTank && slot.fitTank !== fleet.tank;
  const check = slot?.shipCheck ? ROW_CHECK[slot.shipCheck] : null;
  const fitName = box.fit ? parseEftHeader(box.fit)?.fitName : null;

  return (
    <li className={styles.compRow} data-role={row.role} data-dragging={dragHandle?.dragging || undefined}>
      <div className={styles.compRowMain}>
        {dragHandle && (
          <button
            type="button"
            ref={dragHandle.ref}
            className={styles.dragHandle}
            aria-label={`Move this ${ROLE_META[row.role]?.label ?? ""} row: drag it, or press the up and down arrow keys`}
            title="Drag to reorder (or focus and press ↑ ↓)"
            onPointerDown={dragHandle.onPointerDown}
            onKeyDown={dragHandle.onKeyDown}
          >
            ⠿
          </button>
        )}
        {readOnly ? (
          <span className={styles.compRole} data-role={row.role}>
            <span className={styles.roleGlyph} aria-hidden="true">{ROLE_META[row.role]?.glyph}</span>
            {ROLE_META[row.role]?.label}
          </span>
        ) : (
          <select
            className={styles.compRoleSelect}
            data-role={row.role}
            value={row.role}
            aria-label="Role"
            onChange={(e) => onChange({ role: e.target.value })}
          >
            {ROLES.map((r) => <option key={r} value={r}>{ROLE_META[r].glyph} {ROLE_META[r].label}</option>)}
          </select>
        )}

        {readOnly ? (
          <span className={styles.compCount}>× {row.count}</span>
        ) : (
          <span className={styles.compCountEdit}>
            <button type="button" className={styles.stepBtn} aria-label="One fewer" disabled={row.count <= 1}
              onClick={() => onChange({ count: Math.max(1, row.count - 1) })}>−</button>
            <input
              className={styles.compCountInput}
              inputMode="numeric"
              aria-label="How many"
              value={row.count}
              onChange={(e) => {
                const n = Number(e.target.value.replace(/[^\d]/g, "").slice(0, 2));
                onChange({ count: Math.min(maxCount, Math.max(1, n || 1)) });
              }}
            />
            <button type="button" className={styles.stepBtn} aria-label="One more" disabled={row.count >= maxCount}
              onClick={() => onChange({ count: Math.min(maxCount, row.count + 1) })}>+</button>
          </span>
        )}

        <div className={styles.compShip}>
          {/* An empty frame when there's no icon, so every row's name starts
              at the same x. */}
          {slot?.shipTypeId
            ? <img className={styles.shipIcon} src={shipIcon(slot.shipTypeId)} alt="" loading="lazy" />
            : <span className={styles.shipIconBlank} aria-hidden="true" />}
          <div className={styles.pilotText}>
            <span className={styles.pilotName}>
              {slot?.shipName ?? box.shipName ?? <span className={styles.dim}>Any ship</span>}
              {slot?.shipClass && <span className={styles.dim}> · {slot.shipClass}</span>}
            </span>
            <span className={styles.pilotVia}>{box.fit ? (fitName ? `fit: ${fitName}` : "full fit") : box.shipName ? "hull only" : "no ship named"}</span>
          </div>
        </div>

        {stats && !stats.error && (
          <div className={styles.compNumbers} title="Per ship">
            <span data-fam="damage"><b>{fmtStat(stats.dps)}</b> dps</span>
            <span data-fam="tank"><b>{fmtStat(stats.ehp)}</b> ehp</span>
            {(stats.remoteArmor > 0 || stats.remoteShield > 0) && (
              <span data-fam="logi"><b>{fmtStat(stats.remoteArmor + stats.remoteShield)}</b> reps/s</span>
            )}
          </div>
        )}

        <div className={styles.pilotActions}>
          <button type="button" className={styles.iconBtn} aria-expanded={open} onClick={() => setOpen((o) => !o)}
            title={readOnly ? (open ? "Hide fit" : "Show fit") : open ? "Done editing" : "Edit ship or fit"}>
            {readOnly ? (open ? "▴ fit" : "▾ fit") : open ? "▴ done" : "✎ ship"}
          </button>
          {!readOnly && (
            <button type="button" className={styles.iconBtn} onClick={onRemove} title="Remove this row">✕</button>
          )}
        </div>
      </div>

      <AmmoLine ammo={ammo} id={row.id} />

      {(match || slot?.overSize || offTank || check || stats?.error || slot?.pending) && (
        <div className={styles.pilotChips}>
          {match && <span className={styles.tagGood} title={match.name}>✓ {match.doctrine} fit</span>}
          {check && <span className={styles[check.tag]}>⚠ {check.text}</span>}
          {slot?.overSize && <span className={styles.tagBad}>▲ over size cap</span>}
          {offTank && <span className={styles.tagWarn}>reads {TANK_META[slot.fitTank]?.label.toLowerCase()}-tanked</span>}
          {stats?.error && <span className={styles.tagWarn} title={stats.error}>⚠ fit couldn't be read</span>}
          {slot?.pending && <span className={styles.hint}>checking…</span>}
        </div>
      )}

      {open && (readOnly ? (
        box.fit && (
          <div className={styles.fitBox}>
            <pre className={styles.fitText}>{box.fit}</pre>
            <button type="button" className={styles.btnGhostSm} onClick={() => copyText(box.fit, "Fit")}>⧉ Copy fit</button>
          </div>
        )
      ) : (
        <textarea
          className={styles.textarea}
          rows={row.ship.includes("\n") ? 8 : 2}
          value={row.ship}
          maxLength={MAX_FIT_LEN}
          aria-label="Ship or fit"
          placeholder={"Thorax\n— or paste an EFT fit from Pyfa / the fitting window"}
          onChange={(e) => onChange({ ship: e.target.value })}
        />
      ))}
    </li>
  );
}

const SAVE_DEBOUNCE_MS = 900;

const SAVE_LABEL = {
  saved: "✓ Saved",
  dirty: "Unsaved changes",
  saving: "Saving…",
  error: "Couldn't save",
  conflict: "Someone else saved",
};

/**
 * The editable rows of a theory comp, autosaved. The draft is the member's;
 * the sheet (`data`) is the server's. Every save carries `baseRev` — the
 * revision this draft was last in step with — and the server refuses it if
 * the comp moved on since, so a comp someone else saved in the meantime comes
 * back as a conflict to resolve, never as a silent overwrite of their work.
 * While the draft has nothing unsaved, a newer copy from the poll is simply
 * taken: the editor follows other people's changes until you start typing.
 */
function useCompEditor({ data, fleetId, getAccessToken, apply, enabled }) {
  const [draft, setDraft] = useState(null);
  const [version, setVersion] = useState(0);
  const [save, setSave] = useState({ status: "saved", error: null, conflict: null });
  const baseRev = useRef(null);
  const savedVersion = useRef(0);
  const inFlight = useRef(false);
  const queued = useRef(false);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const versionRef = useRef(version);
  versionRef.current = version;

  // First copy, and following other people's saves while we have nothing unsaved.
  useEffect(() => {
    if (!data?.fleet) return;
    const clean = versionRef.current === savedVersion.current && !inFlight.current;
    if (draftRef.current === null || (clean && data.rev !== baseRev.current && save.status !== "conflict")) {
      setDraft(draftFromLines(data.lines));
      baseRev.current = data.rev;
    }
  }, [data, save.status]);

  const flush = useCallback(async ({ keepalive = false } = {}) => {
    if (!enabled || draftRef.current === null) return;
    if (inFlight.current) { queued.current = true; return; }
    if (versionRef.current === savedVersion.current) return;
    inFlight.current = true;
    const sending = versionRef.current;
    setSave({ status: "saving", error: null, conflict: null });
    try {
      const json = await api(getAccessToken, `/api/fleetcomp/${encodeURIComponent(fleetId)}`, {
        method: "PATCH",
        body: { lines: linesBody(draftRef.current), rev: baseRev.current },
        keepalive,
      });
      baseRev.current = json.rev;
      savedVersion.current = sending;
      apply(json);
      setSave({ status: versionRef.current === sending ? "saved" : "dirty", error: null, conflict: null });
    } catch (err) {
      queued.current = false;
      if (err.status === 409 && err.body?.conflict) {
        apply(err.body);
        setSave({ status: "conflict", error: err.message, conflict: err.body });
      } else {
        setSave({ status: "error", error: err.message, conflict: null });
      }
      return;
    } finally {
      inFlight.current = false;
    }
    if (queued.current) { queued.current = false; flush(); }
  }, [enabled, fleetId, getAccessToken, apply]);

  // Debounced: a burst of typing is one save. Not after a failure: a save the
  // server refused is refused again, so it waits for the next edit or Retry
  // rather than going round every 900ms.
  useEffect(() => {
    if (!enabled || version === savedVersion.current || save.status === "conflict" || save.status === "error") return undefined;
    const t = setTimeout(flush, SAVE_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [version, enabled, flush, save.status]);

  // Leaving inside the debounce window must not cost the last edit: save on
  // the way out — back to the list (unmount), or the tab closing (pagehide,
  // with keepalive so the request outlives the page).
  const conflictRef = useRef(false);
  conflictRef.current = save.status === "conflict";
  useEffect(() => {
    const dirty = () => versionRef.current !== savedVersion.current && !conflictRef.current;
    const onHide = () => { if (dirty()) flush({ keepalive: true }); };
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      if (dirty()) flush();
    };
  }, [flush]);

  const edit = useCallback((fn) => {
    // An edit that hands back the same rows changed nothing, so nothing is
    // saved — a no-op save still bumps the rev and could 409 a co-editor.
    // (moveRow returns the same array for a drop that moved nothing.) The ref
    // is advanced here so two edits in one handler chain rather than race.
    const cur = draftRef.current ?? [];
    const next = fn(cur);
    if (next === cur) return;
    draftRef.current = next;
    setDraft(next);
    setVersion((v) => v + 1);
    setSave((s) => (s.status === "saving" || s.status === "conflict" ? s : { status: "dirty", error: null, conflict: null }));
  }, []);

  /** Conflict → take the other person's comp, dropping ours. */
  const takeTheirs = useCallback(() => {
    const c = save.conflict;
    if (!c) return;
    setDraft(draftFromLines(c.lines));
    baseRev.current = c.rev;
    savedVersion.current = versionRef.current;
    setSave({ status: "saved", error: null, conflict: null });
  }, [save.conflict]);

  /** Conflict → keep ours, saved over theirs (deliberately, now it's been seen). */
  const keepMine = useCallback(() => {
    const c = save.conflict;
    if (!c) return;
    baseRev.current = c.rev;
    savedVersion.current = -1;
    setSave({ status: "dirty", error: null, conflict: null });
    setVersion((v) => v + 1);
  }, [save.conflict]);

  /** A write of our own elsewhere (name, knobs): stay in step if it was the only change. */
  const noteOwnWrite = useCallback((json) => {
    if (Number(json?.rev) === Number(baseRev.current) + 1) baseRev.current = json.rev;
  }, []);

  return { draft, edit, save, flush, takeTheirs, keepMine, noteOwnWrite, baseRev };
}

/**
 * Drag a comp row by its handle to reorder the list. Pointer events, so a
 * mouse, a finger and a pen all work the same; the new order is previewed
 * live while dragging and committed once, on release — one edit, one autosave.
 *
 * The move/up listeners sit on `window`, not the handle: React re-inserts a
 * row's DOM node when the order changes, and a node that leaves the document
 * loses its pointer capture, so a handle-bound drag would stop dead the first
 * time the row it belongs to moved down. A cancelled pointer drops nothing.
 */
function useRowDrag(listRef, onDrop) {
  const [drag, setDrag] = useState(null); // { id, from, to, pointerId }
  const dragRef = useRef(null);
  const onDropRef = useRef(onDrop);
  onDropRef.current = onDrop;
  const activeId = drag?.id ?? null;

  useEffect(() => {
    if (activeId === null) return undefined;
    const move = (e) => {
      const d = dragRef.current;
      if (!d || e.pointerId !== d.pointerId) return;
      // The other rows only — see dropIndex for why the dragged one is left out.
      const others = [...(listRef.current?.children ?? [])].filter((el) => !el.hasAttribute("data-dragging"));
      const to = dropIndex(others.map((el) => {
        const r = el.getBoundingClientRect();
        return r.top + r.height / 2;
      }), e.clientY);
      if (to !== d.to) {
        dragRef.current = { ...d, to };
        setDrag(dragRef.current);
      }
      // The handle holds the pointer, so the page can't be scrolled by hand
      // mid-drag: nudge it when the pointer reaches the window's edge.
      if (e.clientY < 48) window.scrollBy(0, -16);
      else if (e.clientY > window.innerHeight - 48) window.scrollBy(0, 16);
    };
    const end = (e) => {
      const d = dragRef.current;
      if (!d || e.pointerId !== d.pointerId) return;
      dragRef.current = null;
      setDrag(null);
      if (e.type === "pointerup" && d.to !== d.from) onDropRef.current(d.id, d.to);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
  }, [activeId, listRef]);

  const start = useCallback((id, index, e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    dragRef.current = { id, from: index, to: index, pointerId: e.pointerId };
    setDrag(dragRef.current);
  }, []);

  return { drag, start };
}

/**
 * What a comp costs to field, from the same Jita prices the Doctrines tab
 * uses (`/api/inventory/price-fit`). Prices are kept per fit across edits, so
 * changing a count re-prices nothing and only a new fit is asked for.
 */
const PRICE_RETRY_MS = 60_000;

function useCompCost(getAccessToken, slots) {
  const [prices, setPrices] = useState({});
  const [loading, setLoading] = useState(false);
  const retryTimer = useRef(null);
  useEffect(() => () => clearTimeout(retryTimer.current), []);
  const wanted = useMemo(
    () => costRequest(slots, parseEftFitting).filter((f) => !(f.key in prices)).slice(0, 60),
    [slots, prices],
  );
  const sig = wanted.map((f) => f.key).join("|");
  const wantedRef = useRef(wanted);
  wantedRef.current = wanted;

  useEffect(() => {
    if (!sig) return undefined;
    let off = false;
    const t = setTimeout(async () => {
      const batch = wantedRef.current;
      if (!batch.length) return;
      setLoading(true);
      let got = null;
      try {
        const json = await api(getAccessToken, "/api/inventory/price-fit", { method: "POST", body: { fits: batch } });
        got = json.fits ?? {};
      } catch { /* priced as unknown below — never as free */ }
      // Whatever happened to this batch, it is no longer loading; a newer one
      // still waiting keeps the tile on "pricing…" through `wanted`.
      setLoading(false);
      if (off) return;
      setPrices((p) => {
        const n = { ...p };
        for (const f of batch) {
          n[f.key] = got?.[f.key]
            ? { total: got[f.key].total ?? null, missing: got[f.key].missing ?? 0 }
            : { total: null, missing: 0, failed: got === null };
        }
        return n;
      });
      // A failed request isn't an answer about these fits: forget it in a
      // minute so they're asked for again, rather than unpriced for the visit.
      if (got === null) {
        clearTimeout(retryTimer.current);
        retryTimer.current = setTimeout(() => {
          setPrices((p) => Object.fromEntries(Object.entries(p).filter(([, v]) => !v.failed)));
        }, PRICE_RETRY_MS);
      }
    }, 1200);
    return () => { off = true; clearTimeout(t); };
  }, [sig, getAccessToken]);

  return useMemo(() => ({ ...compCost(slots, prices), loading: loading || wanted.length > 0 }), [slots, prices, loading, wanted.length]);
}

/** A theory comp: rows instead of pilots, read through the same stats. */
export function TheoryDetail({ fleetId, sheet, getAccessToken, doctrine, tags, onBack, onOpen, onOpenDoctrine }) {
  const { data, error, apply } = sheet;
  const fleet = data.fleet;
  // canEdit: the comp itself (name, knobs, notes, delete) — author or
  // leadership. canEditRows: its rows, the fittings — also a Fleet Comp
  // editor (0.125.0). The server holds the same line (rowsOnlyPatch).
  const canEdit = !!data.canManage;
  const canEditRows = canEdit || !!data.canEditFits;
  const editor = useCompEditor({ data, fleetId, getAccessToken, apply, enabled: canEditRows });
  const draft = editor.draft ?? draftFromLines(data.lines);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(null);
  const [scheduling, setScheduling] = useState(false);
  const [skillLevel, setSkillLevel] = useState(readSkillLevel);
  const chooseLevel = (l) => {
    setSkillLevel(l);
    try { localStorage.setItem(SKILL_KEY, String(l)); } catch { /* per-viewer convenience only */ }
  };

  const rows = useMemo(() => rowSlots(draft, data.lines), [draft, data.lines]);
  const ships = useMemo(() => expandRows(rows), [rows]);
  const counts = useMemo(() => draftCounts(draft), [draft]);
  const coverage = useMemo(() => fleetCoverage(ships, fleet), [ships, fleet]);
  const stats = useMemo(() => fleetStats(ships, fleet, doctrine), [ships, fleet, doctrine]);
  const fit = useFitStats(rows, skillLevel);
  const ammo = useAmmoView(fit);
  const cost = useCompCost(getAccessToken, rows);
  const barSlots = useMemo(() => rows.map((r) => {
    const fitName = r.fit ? parseEftHeader(r.fit)?.fitName : null;
    return { ...r, shipName: [`×${r.count}`, fitName].filter(Boolean).join(" · ") };
  }), [rows]);
  const fitOptions = useMemo(() => doctrineFitOptions(doctrine, fleet.doctrine), [doctrine, fleet.doctrine]);
  const shipsLeft = MAX_THEORY_SHIPS - counts.total;

  const setRow = (id, patch) => editor.edit((d) => d.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const removeRow = (id) => editor.edit((d) => d.filter((r) => r.id !== id));
  const addRow = (row) => editor.edit((d) => [...d, { id: newLineId(), role: "dps", count: 1, ship: "", ...row }]);

  // Reordering: by drag, or ↑ / ↓ on a focused handle. The preview order is
  // drawn while dragging; the draft only changes on the drop.
  const listRef = useRef(null);
  const handleEls = useRef(new Map());
  const rowDrag = useRowDrag(listRef, (id, to) => editor.edit((d) => moveRow(d, id, to)));
  const shown = rowDrag.drag ? moveRow(draft, rowDrag.drag.id, rowDrag.drag.to) : draft;
  const rowsById = useMemo(() => new Map(rows.map((r) => [r.characterId, r])), [rows]);
  const nudgeRow = (id, by) => {
    const from = draft.findIndex((r) => r.id === id);
    const to = from + by;
    if (from < 0 || to < 0 || to >= draft.length) return;
    editor.edit((d) => moveRow(d, id, to));
    // The row's node is re-inserted when it moves, which can drop focus; put
    // it back so the next arrow press keeps moving the same row.
    requestAnimationFrame(() => handleEls.current.get(id)?.focus());
  };

  async function run(path, opts, done) {
    setBusy(true);
    try {
      const json = await api(getAccessToken, path, opts);
      done?.(json);
      return json;
    } catch (err) {
      showToast(err.message);
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit(form) {
    const body = changedFields(editing, form);
    if (!Object.keys(body).length) { setEditing(null); return; }
    await run(`/api/fleetcomp/${fleetId}`, { method: "PATCH", body }, (json) => {
      apply(json);
      editor.noteOwnWrite(json);
      setEditing(null);
      showToast("Comp updated");
    });
  }

  async function duplicate() {
    const body = {
      kind: "theory",
      name: `Copy of ${fleet.name}`.slice(0, 80),
      tank: fleet.tank, maxSize: fleet.maxSize, style: fleet.style,
      doctrine: fleet.doctrine, notes: fleet.notes,
      lines: linesBody(draft),
    };
    await run("/api/fleetcomp", { method: "POST", body }, (json) => {
      showToast("Copied — this one's yours to edit");
      onOpen(json.fleet.id);
    });
  }

  // The comp's rows go with the fleet as its plan, so a pilot can sign up for
  // a row and get its ship in one click (JoinPanel).
  async function schedule(form) {
    await run("/api/fleetcomp", { method: "POST", body: { ...bodyFromForm(form), lines: linesBody(draft) } }, (json) => {
      showToast("Fleet posted from the comp — now pick your role");
      onOpen(json.fleet.id, "scheduled");
    });
  }

  async function del() {
    await run(`/api/fleetcomp/${fleetId}`, { method: "DELETE" }, () => {
      showToast("Comp deleted");
      onBack("theory");
    });
  }

  const saveTone = editor.save.status === "error" || editor.save.status === "conflict" ? "warn" : undefined;

  return (
    <div className={styles.detail}>
      <nav className={styles.crumbs} aria-label="Comp navigation">
        <button type="button" className={styles.backBtn} onClick={() => onBack("theory")}>← All comps</button>
        <span className={styles.crumbHere}>{fleet.name}</span>
        <div className={styles.crumbActions}>
          <button type="button" className={styles.btnGhostSm} title={`Copy ${fleetLink(fleet)}`}
            onClick={() => copyText(fleetLink(fleet), "Link")}>⧉ Link</button>
          <button type="button" className={styles.btnGhostSm} disabled={busy} onClick={duplicate}
            title={canEdit ? "Make a copy to try a variation" : "Make your own copy to edit"}>
            ⎘ Duplicate
          </button>
          <button type="button" className={styles.btnGhostSm} disabled={busy || !counts.total}
            onClick={() => setScheduling((x) => !x)} title="Post a real fleet with this comp's knobs, its counts as targets and its ships ready to sign up for">
            {scheduling ? "Close" : "▶ Schedule this"}
          </button>
          {canEdit && (
            <>
              <button type="button" className={styles.btnGhostSm} disabled={busy} onClick={() => setEditing((e) => (e ? null : fleet))}>
                {editing ? "Close editor" : "✎ Edit"}
              </button>
              <ConfirmButton className={styles.btnDangerSm} disabled={busy} confirmLabel="Delete for everyone?" onConfirm={del}>
                Delete
              </ConfirmButton>
            </>
          )}
        </div>
      </nav>

      {error && <div className={styles.noticeBar}>Connection hiccup — showing the last copy ({error}). Retrying.</div>}

      <header className={styles.hero} data-tank={fleet.tank}>
        <div className={styles.heroTop}>
          <span className={styles.phase} data-phase="theory">Theory</span>
          <span className={styles.heroWhen}>edited {timeAgo(fleet.updatedAt) ?? "—"}</span>
        </div>
        <h2 className={styles.heroName}>{fleet.name}</h2>
        <div className={styles.heroFc}>
          <img className={styles.portraitSm} src={portrait(fleet.createdById, 64)} alt="" />
          <span>by <b>{fleet.createdByName}</b></span>
        </div>
        <KnobChips fleet={fleet} onDoctrine={onOpenDoctrine} />
        {fleet.notes && <p className={styles.heroNotes}>{fleet.notes}</p>}
      </header>

      {editing && (
        <FleetForm key={fleet.id} kind="theory" fleet={editing} tags={tags} busy={busy} onSubmit={saveEdit} onCancel={() => setEditing(null)} />
      )}
      {scheduling && (
        <FleetForm
          key={`schedule-${fleet.id}`}
          initial={{ name: fleet.name, tank: fleet.tank, maxSize: fleet.maxSize, style: fleet.style, doctrine: fleet.doctrine, notes: fleet.notes, targets: targetsFromCounts(counts) }}
          tags={tags}
          busy={busy}
          onSubmit={schedule}
          onCancel={() => setScheduling(false)}
        />
      )}

      <StatStrip stats={stats} unit="ship" rows={draft.length} cost={cost} />

      <section className={styles.panel} aria-labelledby="fc-rows">
        <div className={styles.panelHead}>
          <h3 id="fc-rows" className={styles.panelTitle}>The comp</h3>
          <RoleStrip counts={counts} compact />
          {canEditRows ? (
            <span className={styles.saveState} data-tone={saveTone} role="status">
              {SAVE_LABEL[editor.save.status]}
              {editor.save.status === "error" && (
                <>: {editor.save.error} <button type="button" className={styles.linkBtn} onClick={editor.flush}>Retry</button></>
              )}
            </span>
          ) : (
            <span className={styles.panelNote}>Only {fleet.createdByName}, leadership and Fleet Comp editors can edit — Duplicate to make your own</span>
          )}
        </div>

        {editor.save.status === "conflict" && (
          <div className={styles.noticeBar}>
            Someone else saved this comp while you were editing.{" "}
            <button type="button" className={styles.linkBtn} onClick={editor.takeTheirs}>Use theirs</button>
            {" · "}
            <button type="button" className={styles.linkBtn} onClick={editor.keepMine}>Keep mine (overwrite theirs)</button>
          </div>
        )}

        {draft.length ? (
          <ul className={styles.compRows} ref={listRef} data-sorting={rowDrag.drag ? true : undefined}>
            {shown.map((row, i) => (
              <CompRow
                key={row.id}
                row={row}
                slot={rowsById.get(row.id)}
                fleet={fleet}
                doctrine={doctrine}
                stats={ammo.fit.byChar.get(row.id) ?? null}
                ammo={ammo}
                shipsLeft={shipsLeft}
                readOnly={!canEditRows}
                dragHandle={canEditRows && draft.length > 1 ? {
                  dragging: rowDrag.drag?.id === row.id,
                  ref: (el) => { if (el) handleEls.current.set(row.id, el); else handleEls.current.delete(row.id); },
                  onPointerDown: (e) => rowDrag.start(row.id, i, e),
                  onKeyDown: (e) => {
                    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                      e.preventDefault();
                      nudgeRow(row.id, e.key === "ArrowUp" ? -1 : 1);
                    }
                  },
                } : null}
                onChange={(patch) => setRow(row.id, patch)}
                onRemove={() => removeRow(row.id)}
              />
            ))}
          </ul>
        ) : (
          <div className={styles.statsEmpty}>
            {canEditRows
              ? "No rows yet. Add one per ship type — a role, how many, and a hull or a full fit — and every number on this page fills in."
              : "This comp has no rows yet."}
          </div>
        )}

        {canEditRows && (
          <div className={styles.compAdd}>
            <button type="button" className={styles.btnGhostSm}
              disabled={draft.length >= MAX_LINES || shipsLeft < 1}
              onClick={() => addRow({})}>
              + Add a row
            </button>
            {fitOptions.length > 0 && (
              <select
                className={styles.input}
                value=""
                aria-label="Add a doctrine fit"
                disabled={draft.length >= MAX_LINES || shipsLeft < 1}
                onChange={(e) => {
                  const entry = doctrine.find((d) => String(d.id) === e.target.value);
                  if (entry?.fitting) addRow({ role: guessRole(entry.fitting), ship: entry.fitting });
                }}
              >
                <option value="">⚑ Add a doctrine fit…</option>
                {fitOptions.map((g) => (
                  <optgroup key={g.doctrine} label={g.doctrine}>
                    {g.entries.map((d) => <option key={d.id} value={d.id}>{d.name || parseEftHeader(d.fitting)?.ship || "Fit"}</option>)}
                  </optgroup>
                ))}
              </select>
            )}
            <span className={styles.dim}>
              {draft.length} / {MAX_LINES} rows · {counts.total} / {MAX_THEORY_SHIPS} ships
            </span>
          </div>
        )}
      </section>

      <CoveragePanel coverage={coverage} tank={fleet.tank} unit="ship" />
      <FirepowerPanel fleet={fleet} slots={ships} barSlots={barSlots} fit={ammo.fit} ammo={ammo} level={skillLevel} onLevel={chooseLevel} unit="ship" />
    </div>
  );
}

// ── Sub-tab root ─────────────────────────────────────────────────────────────

/**
 * The corp's doctrine library, for the fit picker and the doctrine-fit check.
 * A failure leaves it empty: the sheet works without it, it just can't offer
 * doctrine fits or recognise one.
 */
function useDoctrineLibrary(getAccessToken) {
  const [entries, setEntries] = useState([]);
  useEffect(() => {
    if (!getAccessToken) return undefined;
    let off = false;
    api(getAccessToken, "/api/inventory/doctrines")
      .then((j) => { if (!off) setEntries(j.entries ?? []); })
      .catch(() => {});
    return () => { off = true; };
  }, [getAccessToken]);
  return entries;
}

/**
 * Why a short link landed on the list instead of a sheet (shortLinkNotice).
 * Exported for fleetCompRender.test.js.
 */
export function ShortLinkNotice({ notice, onDismiss }) {
  if (!notice) return null;
  return (
    <div className={styles.linkNotice} role="status">
      <span>⚠ {notice.text}</span>
      <span className={styles.linkNoticeActions}>
        {notice.retryHref && <a className={styles.btnGhostSm} href={notice.retryHref}>↻ Try again</a>}
        <button type="button" className={styles.btnGhostSm} onClick={onDismiss} aria-label="Dismiss">✕</button>
      </span>
    </div>
  );
}

export default function FleetComp({ auth, doctrine: doctrineProp, onOpenDoctrine, onOpenSrp }) {
  const getAccessToken = auth?.getAccessToken;
  const meId = Number(auth?.eveAuth?.characterId) || null;
  const [fleetId, setFleetId] = useState(() => readUrlParam("fleet"));
  const [listKind, setListKind] = useState(() => (readUrlParam("kind") === "theory" ? "theory" : "scheduled"));
  // Read once: the URL markers are cleared below, so a reload doesn't repeat it.
  const [linkNotice, setLinkNotice] = useState(() => shortLinkNotice(readUrlParam("link"), readUrlParam("linkCode")));
  const loaded = useDoctrineLibrary(doctrineProp ? null : getAccessToken);
  const doctrine = doctrineProp ?? loaded;
  const tags = useMemo(() => doctrineTags(doctrine), [doctrine]);

  // `&fleet=<id>` deep-links a sheet or a comp — that link is what the Ping
  // text and ⧉ Link carry. `&kind=theory` remembers the list being browsed.
  // The short-link markers (`link` / `linkCode`) are dropped on the first
  // write; the notice they produced lives in state until dismissed.
  useEffect(() => {
    writeUrlParams({
      fleet: fleetId || null,
      kind: !fleetId && listKind === "theory" ? "theory" : null,
      link: null,
      linkCode: null,
    });
  }, [fleetId, listKind]);

  const open = useCallback((id, kind) => {
    if (kind) setListKind(kind);
    setFleetId(id);
  }, []);
  const back = useCallback((kind) => {
    if (kind) setListKind(kind);
    setFleetId(null);
  }, []);

  return fleetId ? (
    <FleetDetail
      key={fleetId}
      fleetId={fleetId}
      getAccessToken={getAccessToken}
      meId={meId}
      doctrine={doctrine}
      tags={tags}
      onBack={back}
      onOpen={open}
      onOpenDoctrine={onOpenDoctrine}
      onOpenSrp={onOpenSrp}
    />
  ) : (
    <>
      <ShortLinkNotice notice={linkNotice} onDismiss={() => setLinkNotice(null)} />
      <FleetList
        key={listKind}
        getAccessToken={getAccessToken}
        tags={tags}
        kind={listKind}
        meId={meId}
        onKind={setListKind}
        onOpen={(id) => { setLinkNotice(null); open(id); }}
      />
    </>
  );
}
