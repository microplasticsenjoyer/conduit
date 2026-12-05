import React, { useCallback, useEffect, useMemo, useState } from "react";
import styles from "./RoutePlanner.module.css";
import InfoTip from "./InfoTip.jsx";
import SkeletonRows from "./SkeletonRows.jsx";
import StatTile from "./StatTile.jsx";
import { loadJumpData, SystemField, RiskLegend } from "./JumpPlanner.jsx";
import { secColor, fmtSec } from "./hunterLogic.js";
import { activityOf, activityCovered, lastHourStale, fmtInt, parseNameList, formatNameList, riskLevel, riskTitle } from "./jumpLogic.js";
import { indexOfId, systemIdOf } from "./jumpRoute.js";
import { fmtHoursLeft } from "./theraLogic.js";
import {
  planGateRoute, verdict, plural, fmtDuration, SIZE_CHOICES, SIZE_LABELS, HOURS_CHOICES, PACE_CHOICES,
  normalizeSize, normalizeHours, normalizePace, DEFAULT_SIZE, DEFAULT_MIN_HOURS, DEFAULT_PACE, THERA_ID,
  routeText, MAX_AVOID,
} from "./gateRoute.js";
import { readUrlParam, writeUrlParams } from "../lib/urlParams.js";
import { registerShareLookup } from "../lib/shareLink.js";
import { readLocationOnce } from "../lib/whTracking.js";
import { showToast } from "../lib/toast.js";
import { pochvenShortcut, fmtJumps } from "./pochven.js";

// Route Planner (0.151.0) — gate routes for ships without a jump drive that
// cut through EVE-Scout's live Thera and Turnur wormholes, with how many jumps
// (and roughly how long) the holes save over the gates. The first of Routes'
// three inner tabs (Routes.jsx). Planned in the browser on the Jump Planner's
// bundled universe; the server adds only the live holes (/api/thera/signatures)
// and 24h kills (/api/jump/activity) — both corp tier, neither an upstream
// call from here. The search is gateRoute.js. See docs/features/route-planner.md.

async function call(auth, path) {
  const token = await auth.getAccessToken();
  const res = await fetch(path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* empty */
  }
  if (!res.ok) throw new Error(body?.error || `Request failed (${res.status})`);
  return body;
}

const PREF = "conduit:route:";
function readPref(key, fallback) {
  try {
    const v = localStorage.getItem(PREF + key);
    return v == null ? fallback : JSON.parse(v);
  } catch {
    return fallback;
  }
}
function writePref(key, value) {
  try {
    localStorage.setItem(PREF + key, JSON.stringify(value));
  } catch {
    /* private mode */
  }
}

export default function RoutePlanner({ auth, onSwitchTab }) {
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
        <Planner auth={auth} u={data.u} onSwitchTab={onSwitchTab} />
      )}
    </div>
  );
}

// The one-line note that opens the view. Its name is the Routes inner tab
// right above it, under App's page header (0.161.0), so it carries no title.
export function PageHead() {
  return <p className={styles.pageNote}>Gates plus live Thera &amp; Turnur holes · for fleets without a jump drive</p>;
}

function initialState() {
  const avoidUrl = readUrlParam("avoid");
  return {
    from: readUrlParam("from") ?? "",
    to: readUrlParam("to") ?? "",
    size: normalizeSize(readUrlParam("size") ?? readPref("size", DEFAULT_SIZE)),
    minHours: normalizeHours(readUrlParam("minh") ?? readPref("minHours", DEFAULT_MIN_HOURS)),
    pace: normalizePace(readPref("pace", DEFAULT_PACE)),
    safer: (readUrlParam("prefer") ?? (readPref("safer", false) ? "safer" : "")) === "safer",
    avoid: avoidUrl != null ? parseNameList(avoidUrl).slice(0, MAX_AVOID) : (Array.isArray(readPref("avoid", [])) ? readPref("avoid", []).filter((x) => typeof x === "string").slice(0, MAX_AVOID) : []),
  };
}

/** The planner proper, once the universe is loaded. `initial` seeds the render test. */
export function Planner({ auth, u, initial = null, onSwitchTab = null }) {
  const [state, setState] = useState(() => initial?.state ?? initialState());
  const [holes, setHoles] = useState(() => initial?.holes ?? { payload: null, error: null, loading: true });
  const [activity, setActivity] = useState(() => initial?.activity ?? { payload: null, error: null, loading: true });
  const [shown, setShown] = useState("best");
  const [locating, setLocating] = useState(false);
  // The plan's clock: set when the hole list lands, not on every render — a
  // fresh Date.now() in the memo's deps would re-plan on any re-render.
  const [nowMs, setNowMs] = useState(() => initial?.nowMs ?? Date.now());

  const set = useCallback((patch) => setState((s) => ({ ...s, ...patch })), []);

  // The header's Copy link packs the route into a short code (0.174.0).
  useEffect(() => registerShareLookup(systemIdOf(u)), [u]);

  // URL: defaults stay out of it; prefs are remembered per browser.
  useEffect(() => {
    writeUrlParams({
      from: state.from || null,
      to: state.to || null,
      size: state.size !== DEFAULT_SIZE ? state.size : null,
      minh: state.minHours !== DEFAULT_MIN_HOURS ? state.minHours : null,
      prefer: state.safer ? "safer" : null,
      avoid: formatNameList(state.avoid) || null,
    });
    writePref("size", state.size);
    writePref("minHours", state.minHours);
    writePref("pace", state.pace);
    writePref("safer", state.safer);
  }, [state]);

  const loadHoles = useCallback(async (force = false) => {
    setHoles((h) => ({ ...h, loading: true }));
    try {
      const payload = await call(auth, `/api/thera/signatures${force ? "?refresh=1" : ""}`);
      setHoles({ payload, error: null, loading: false });
      setNowMs(Date.now());
    } catch (err) {
      setHoles((h) => ({ ...h, error: err.message, loading: false }));
    }
  }, [auth]);
  const loadActivity = useCallback(async () => {
    try {
      const payload = await call(auth, "/api/jump/activity");
      setActivity({ payload, error: null, loading: false });
    } catch (err) {
      setActivity((a) => ({ ...a, error: err.message, loading: false }));
    }
  }, [auth]);
  useEffect(() => {
    if (initial) return;
    loadHoles();
    loadActivity();
  }, [loadHoles, loadActivity, initial]);

  const plan = useMemo(
    () => planGateRoute(u, {
      from: state.from, to: state.to, signatures: holes.payload ? (holes.payload.signatures ?? []) : null,
      minSize: state.size, minHours: state.minHours, avoid: state.avoid, safer: state.safer, pace: state.pace, nowMs,
    }),
    [u, state, holes.payload, nowMs],
  );

  // Via Pochven (0.176.0): a filament in and an exit near the destination,
  // offered only when it beats the gates and the fleet fits (no freighters).
  const pochven = useMemo(
    () => (state.size === "xlarge" ? null : pochvenShortcut(u, { from: state.from, to: state.to, bestJumps: plan.best?.stats.jumps ?? null })),
    [u, state.from, state.to, state.size, plan.best],
  );

  const actFor = useCallback((sys) => {
    const p = activity.payload;
    if (!p || sys.id === THERA_ID) return activityOf(sys.id, null);
    return activityOf(sys.id, p, { covered: activityCovered(sys, p), lastHourStale: lastHourStale(p, nowMs) });
  }, [activity.payload, nowMs]);

  const onMyLocation = useCallback(async () => {
    setLocating(true);
    const res = await readLocationOnce(auth);
    setLocating(false);
    if (res.needsScope) {
      showToast("Reading your location needs EVE's location permission — log in again from the Jump Planner's 📍 Me.");
      return;
    }
    if (res.error) {
      showToast(res.error);
      return;
    }
    if (res.systemId === THERA_ID) return set({ from: "Thera" });
    const i = indexOfId(u, res.systemId);
    if (i < 0) showToast("You're in wormhole space — no gate route from there.");
    else set({ from: u.name[i] });
  }, [auth, u, set]);

  const setAvoid = (list) => {
    const next = [...new Set(list)].slice(0, MAX_AVOID);
    set({ avoid: next });
    writePref("avoid", next);
  };

  const route = shown === "gates" ? plan.gates : plan.best;

  return (
    <div className={styles.body}>
      <div className={styles.bar}>
        <label className={styles.cell}>
          <span className={styles.cellLabel}>From</span>
          <span className={styles.row}>
            <SystemField u={u} value={state.from} onCommit={(v) => set({ from: v })} placeholder="Start system" label="From" />
            <button type="button" className={styles.btnGhost} onClick={onMyLocation} disabled={locating} title="Use the system you're in">
              {locating ? "…" : "📍 Me"}
            </button>
          </span>
        </label>
        <label className={styles.cell}>
          <span className={styles.cellLabel}>To</span>
          <span className={styles.row}>
            <SystemField u={u} value={state.to} onCommit={(v) => set({ to: v })} placeholder="Destination" label="To" />
            <button
              type="button"
              className={styles.btnGhost}
              onClick={() => set({ from: state.to, to: state.from })}
              disabled={!state.from && !state.to}
              title="Swap From and To"
            >
              ⇅
            </button>
          </span>
        </label>
        <label className={styles.cell}>
          <span className={styles.cellLabel}>
            Fleet&apos;s biggest hull{" "}
            <InfoTip label="About hole sizes">
              Only holes this hull fits through are used. A hole whose size EVE-Scout didn&apos;t report is used only for
              frigates and destroyers — every hole takes those.
            </InfoTip>
          </span>
          <select className={styles.select} value={state.size} onChange={(e) => set({ size: normalizeSize(e.target.value) })}>
            {SIZE_CHOICES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        </label>
        <label className={styles.cell}>
          <span className={styles.cellLabel}>Skip holes with under</span>
          <select className={styles.select} value={state.minHours} onChange={(e) => set({ minHours: normalizeHours(e.target.value) })}>
            {HOURS_CHOICES.map((h) => <option key={h} value={h}>{h < 1 ? `${h * 60} min` : `${h} h`} left</option>)}
          </select>
        </label>
        <label className={styles.cell}>
          <span className={styles.cellLabel}>
            Fleet pace{" "}
            <InfoTip label="About the time estimate">
              Times are jumps × this pace — align, warp and jump, at the slowest ship&apos;s speed. Thera itself is a big
              system, so its warp between holes can run longer.
            </InfoTip>
          </span>
          <select className={styles.select} value={state.pace} onChange={(e) => set({ pace: normalizePace(e.target.value) })}>
            {PACE_CHOICES.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          </select>
        </label>
        <div className={styles.cell}>
          <span className={styles.cellLabel}>Route</span>
          <label className={styles.check}>
            <input type="checkbox" checked={state.safer} onChange={(e) => set({ safer: e.target.checked })} /> Prefer high-sec
          </label>
        </div>
        <div className={`${styles.cell} ${styles.cellWide}`}>
          <span className={styles.cellLabel}>Avoid</span>
          <span className={styles.row}>
            <SystemField u={u} value="" onCommit={(v) => setAvoid([...state.avoid, v])} placeholder="Add a system" label="Avoid a system" clearOnCommit />
            {state.avoid.map((n) => (
              <button key={n} type="button" className={styles.chip} onClick={() => setAvoid(state.avoid.filter((x) => x !== n))} title={`Stop avoiding ${n}`}>
                {n} ✕
              </button>
            ))}
          </span>
        </div>
      </div>

      <HolesLine holes={holes} plan={plan} onRefresh={() => loadHoles(true)} />

      {plan.error ? <div className="errorBanner">{plan.error}</div> : null}
      {plan.empty ? (
        <div className="emptyState">Pick a start and a destination — the route checks every live Thera and Turnur hole on the way.</div>
      ) : null}
      {plan.avoidUnknown?.length ? (
        <div className={styles.notice}>Not avoided — not systems we know: {plan.avoidUnknown.join(", ")}.</div>
      ) : null}

      {!plan.error && !plan.empty ? (
        <>
          <Summary plan={plan} pace={state.pace} />
          {pochven ? (
            <PochvenLine
              pochven={pochven}
              constrained={state.safer || state.avoid.length > 0}
              onOpen={onSwitchTab ? () => onSwitchTab("pochven", pochven.filament !== "border" ? { fil: pochven.filament } : {}) : null}
            />
          ) : null}
          {plan.best && plan.gates && plan.best.stats.holes > 0 ? (
            <div className={styles.switch} role="group" aria-label="Which route to list">
              <button type="button" className={shown === "best" ? styles.segOn : styles.segBtn} onClick={() => setShown("best")}>
                With wormholes · {plan.best.stats.jumps}
              </button>
              <button type="button" className={shown === "gates" ? styles.segOn : styles.segBtn} onClick={() => setShown("gates")}>
                Gates only · {plan.gates.stats.jumps}
              </button>
            </div>
          ) : null}
          {route ? (
            <RouteTable route={route} actFor={actFor} onAvoid={(n) => setAvoid([...state.avoid, n])} onCopy={() => copyText(routeText(route))} />
          ) : null}
          <ActivityNote activity={activity} />
        </>
      ) : null}
    </div>
  );
}

/** The Route Planner's pointer to the Pochven tab, when Pochven beats the gates. */
export function PochvenLine({ pochven, constrained = false, onOpen }) {
  return (
    <div className={styles.notice}>
      <b>△ Via Pochven ≈ {fmtJumps(pochven.expected)} jumps</b> with a {pochven.label} filament — about{" "}
      {fmtJumps(pochven.saved)} fewer on average than the shortest {pochven.viaHoles ? "route with the holes" : "gate route"} ({pochven.baseline}),
      plus scanning for the exit. Null-sec, subcapitals only
      {constrained ? "; it ignores Prefer high-sec and your avoid list" : ""}.{" "}
      {onOpen ? <button type="button" className={styles.btnGhost} onClick={onOpen}>Plan it in Pochven →</button> : null}
    </div>
  );
}

function copyText(text) {
  navigator.clipboard?.writeText(text).then(
    () => showToast("Route copied — paste it into the fleet ping"),
    () => showToast("Couldn't copy — your browser blocked the clipboard"),
  );
}

/** Where the hole list stands — never silent about a stale or missing list. */
export function HolesLine({ holes, plan, onRefresh }) {
  const p = holes.payload;
  if (!p) {
    return (
      <div className={styles.notice} data-warn="1">
        {holes.loading ? "Reading the live Thera and Turnur holes…" : <><b>No wormhole list</b>{holes.error ? ` (${holes.error})` : ""} — routes below are gates only.</>}
      </div>
    );
  }
  const total = p.signatures?.length ?? 0;
  const sk = plan?.holes?.skipped;
  const skipped = [];
  if (sk?.size) skipped.push(`${sk.size} too small`);
  if (sk?.hours) skipped.push(`${sk.hours} closing soon`);
  if (sk?.jspace) skipped.push(`${sk.jspace} into J-space`);
  const age = p.fetchedAt ? Math.max(0, Math.round((Date.now() - Date.parse(p.fetchedAt)) / 60000)) : null;
  return (
    <div className={styles.notice} data-warn={p.degraded || holes.error ? "1" : undefined}>
      {p.degraded ? <><b>EVE-Scout didn&apos;t answer</b> — this is the previous list. </> : null}
      {holes.error ? <><b>Refresh failed</b> ({holes.error}) — still showing the list below. </> : null}
      <b>{plan?.holes ? plan.holes.usable : "—"}</b> of {total} live connections usable for this fleet
      {skipped.length ? ` (${skipped.join(", ")})` : ""}
      {age != null ? ` · read ${age < 1 ? "just now" : `${age} min ago`}` : ""}. EVE-Scout doesn&apos;t report a hole&apos;s mass — scout it before the fleet commits.{" "}
      <button type="button" className={styles.btnGhost} onClick={onRefresh} disabled={holes.loading}>↻ Refresh</button>
    </div>
  );
}

export function Summary({ plan, pace }) {
  const v = verdict(plan);
  const g = plan.gates?.stats;
  const b = plan.best?.stats;
  const t = (jumps) => fmtDuration((jumps * pace) / 60);
  const hub = (r, name) => (r ? `${name}: ${plural(r.stats.jumps, "jump")}` : null);
  const hubs = [hub(plan.hubs?.thera, "via Thera"), hub(plan.hubs?.turnur, "via Turnur")].filter(Boolean);
  return (
    <section className={styles.summary}>
      {v ? <div className={styles.verdict} data-tone={v.tone}>{v.text}</div> : null}
      <div className={styles.tiles}>
        <StatTile label="Gates only" tone={g ? "buy" : undefined} value={g ? plural(g.jumps, "jump") : "No route"} sub={g ? `~${t(g.jumps)} · ${g.insecure} low/null` : "no gate route"} />
        <StatTile
          label="With wormholes"
          big
          value={!plan.holesKnown ? "Not checked" : b ? plural(b.jumps, "jump") : "No route"}
          sub={!plan.holesKnown ? "no wormhole list" : b ? `~${t(b.jumps)} · ${plural(b.holes, "hole")} · ${b.insecure} low/null` : null}
        />
        <StatTile
          label="Saved"
          tone={plan.saved > 0 ? "sell" : undefined}
          value={plan.saved == null ? "—" : plan.saved < 0 ? `${plural(-plan.saved, "jump")} longer` : plural(plan.saved, "jump")}
          sub={plan.saved < 0 ? "for fewer low/null systems" : plan.savedMin == null ? null : `~${fmtDuration(plan.savedMin)} at this pace`}
        />
      </div>
      {hubs.length ? <div className={styles.hubs}>Best through one hub alone — {hubs.join(" · ")}</div> : null}
    </section>
  );
}

export function RouteTable({ route, actFor, onAvoid, onCopy }) {
  return (
    <section className={styles.section}>
      <div className={styles.sectionHead}>
        <h2 className={styles.sectionTitle}>Route</h2>
        <span className={styles.meta}>{plural(route.stats.jumps, "jump")}{route.stats.holes ? ` · ${plural(route.stats.holes, "wormhole")}` : ""}</span>
        <button type="button" className={styles.btnGhost} onClick={onCopy}>⧉ Copy route</button>
      </div>
      <RiskLegend />
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>#</th>
              <th className={styles.left}>System</th>
              <th className={styles.left}>How</th>
              <th>Kills 24h</th>
              <th>Last h</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {route.rows.map((r, idx) => {
              const a = actFor(r.sys);
              const end = idx === 0 || idx === route.rows.length - 1;
              return (
                <tr key={`${r.node}-${idx}`} data-wh={r.how === "wh" ? "1" : undefined}>
                  <td className={styles.riskCell} data-risk={riskLevel(a)} title={riskTitle(a)}>{r.k}</td>
                  <td className={styles.left}>
                    <span className={styles.sys}>
                      <b>{r.sys.name}</b>{" "}
                      <span className={styles.sec} style={{ color: secColor(r.sys.sec) }}>{fmtSec(r.sys.sec)}</span>
                      <span className={styles.region}>{r.sys.region}</span>
                    </span>
                  </td>
                  <td className={styles.left}><How r={r} /></td>
                  <td>{a.kills24 == null ? <span className={styles.dim}>—</span> : <span className={a.kills24 > 0 ? styles.kills : undefined}>{a.kills24 > 0 ? "⚔ " : ""}{fmtInt(a.kills24)}</span>}</td>
                  <td>{a.killsLastHour == null ? <span className={styles.dim}>—</span> : a.killsLastHour > 0 ? <span className={styles.hot}>⚔ {a.killsLastHour}</span> : <span className={styles.dim}>0</span>}</td>
                  <td>
                    {!end && r.sys.id !== THERA_ID ? (
                      <button type="button" className={styles.btnGhost} onClick={() => onAvoid(r.sys.name)} title={`Route around ${r.sys.name}`}>
                        Avoid
                      </button>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function How({ r }) {
  if (r.how === "start") return <span className={styles.dim}>start</span>;
  if (r.how === "gate") return <span className={styles.dim}>gate</span>;
  const h = r.hole;
  return (
    <span className={styles.hole}>
      <b>◌ Wormhole</b>
      {h.sigHere ? <> · scan <code>{h.sigHere}</code> in {h.fromName}</> : ` · from ${h.fromName}, signature not reported`}
      {h.size ? <> · {SIZE_LABELS[h.size] ?? h.size}</> : null}
      {" · "}
      <span className={h.tight ? styles.tight : undefined}>{h.tight ? "⚠ " : ""}{fmtHoursLeft(h.hours)} left</span>
    </span>
  );
}

export function ActivityNote({ activity }) {
  const p = activity.payload;
  if (p?.window?.killHours) {
    return <div className={styles.foot}>Kills are ship kills over the last {p.window.killHours} of 24 hours EVE published. Thera has no reading.</div>;
  }
  return <div className={styles.foot}>{activity.loading ? "Reading kills…" : "No kill reading — the Kills columns are blank, not quiet."}</div>;
}
