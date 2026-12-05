import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import styles from "./HunterToolkit.module.css";
import { PageActions } from "./PageHeader.jsx";
import SkeletonRows from "./SkeletonRows.jsx";
import SetDestination, { runSetDestination } from "./SetDestination.jsx";
import {
  SENSITIVITY, SENSITIVITY_ORDER, normalizeSensitivity, sensitivityRule, classify, deltaOf,
  fmtInt, signed, pctText, hourLabel, secColor, fmtSec, secBand, holderLabel,
  groupRows, situation, risingByDistance, routeTo, hostileRows,
  layoutRadar, dotRadius, placeRadarLabels, ALERT_MODES, isDataStale, killsStalled,
  readPref, writePref, HUNTER_TRACKING_KEY, MAX_RADIUS, DEFAULT_RADIUS, clampRadius, clampMinNpc,
  normalizeView, initialView, initialRegion, regionForSwitch, isRegionData, areaOf, placeText, placeShort, groupRegions, layoutRegionMap,
} from "./hunterLogic.js";
import { useLocationTracking } from "../lib/whTracking.js";
import { useHunterData, useHunterRegions } from "../lib/useHunterData.js";
import { useHunterAlerts, notificationsSupported } from "../lib/useHunterAlerts.js";
import { useNow } from "../lib/useNow.js";
import { readUrlParam, writeUrlParams } from "../lib/urlParams.js";
import { NARROW_QUERY } from "../lib/navMenus.js";

// Hunter's Toolkit (0.115.0): where you are, and which systems near you just got
// busier with NPC kills — someone ratting. Its own look on purpose (see the
// stylesheet header): a status bar, then five numbered sections.
//
//   01 Quick look       (Situation)       — the numbers, over every system in range
//   02 Hunting grounds  (TargetsTable)    — the list, grouped Rising / Steady / Falling / Unknown
//   03 Radar            (Radar)           — the same systems by jump distance
//   04 Closer look      (TargetPanel)     — one system: its 24h, why it's flagged, the route there
//   05 Fights nearby    (HostileActivity) — where ships or pods died this hour
//
// The members found "Situation" too serious and "Targets" / "Target" too easy
// to confuse, so the titles changed; the component names did not.
//
// Two views (0.116.0), picked at the top of the page: **Whole region** — the
// default: every system in one region, picked from a list, with no tracking
// and no radius — and **Near me** — all of the above around the tracked (or
// typed) system, within a jump radius. The region view swaps 03 Radar for a region map
// (RegionMap — the map tab's coordinates, since a region has no "you" to draw
// rings around) and names systems by constellation where the radius view says
// "N jumps from you". Both read the same rows (see hunterLogic.js's header).
//
// The page never works anything out across a missing hour and never shows a
// number it doesn't have: see hunterLogic.js for the rules, and
// hunter/_assemble.js for how the server decides which hour is "last hour".
//
// Sub-components are exported so hunterRender.test.js can mount each one.

const HOUR_MS = 3600_000;
const DEFAULT_MIN_NPC = 50;
const ALERT_LABELS = { off: "Off", sound: "Sound", desktop: "Desktop", both: "Sound + desktop" };

function useMediaQuery(query) {
  const [matches, setMatches] = useState(() => {
    try { return typeof window !== "undefined" && !!window.matchMedia?.(query).matches; } catch { return false; }
  });
  useEffect(() => {
    let mq = null;
    try { mq = window.matchMedia?.(query); } catch { mq = null; }
    if (!mq) return undefined;
    const on = () => setMatches(mq.matches);
    on();
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, [query]);
  return matches;
}

const plural = (n, one, many = `${one}s`) => `${fmtInt(n)} ${n === 1 ? one : many}`;
/** Can a change be worked out this hour? Not before a kills hour, nor across a missing one. */
const comparableOf = (data) => !!data?.hours?.last && !data.hours.missingPrev;
const dotlanUrl = (name) => `https://evemaps.dotlan.net/system/${encodeURIComponent(String(name).replace(/ /g, "_"))}`;
const zkillUrl = (id) => `https://zkillboard.com/system/${id}/`;

// ── Small pieces ─────────────────────────────────────────────────────────────

/** Crossed swords. The PvP colour is never used without this beside it. */
export function PvpIcon({ size = 11, title, muted = false }) {
  return (
    <span className={`${styles.pvpIcon} ${muted ? styles.pvpIconMuted : ""}`}>
      <svg width={size} height={size} viewBox="0 0 12 12" aria-hidden={title ? undefined : "true"} role={title ? "img" : undefined} aria-label={title} style={{ verticalAlign: "-1px" }}>
        <g stroke="currentColor" strokeLinecap="round" fill="none">
          <path d="M2 2L9 9M10 2L3 9" strokeWidth="1.5" />
          <path d="M6.4 10.6L10.6 6.4M1.4 6.4L5.6 10.6" strokeWidth="1.3" />
          <path d="M9 9L11 11M3 9L1 11" strokeWidth="2" />
        </g>
      </svg>
    </span>
  );
}

const SWATCH = { rising: styles.swRising, steady: styles.swSteady, falling: styles.swFalling, unknown: styles.swUnknown };
function Swatch({ state }) {
  return <span className={`${styles.swatch} ${SWATCH[state] ?? styles.swUnknown}`} aria-hidden="true" />;
}

function Sec({ sec, className }) {
  return <span className={className ?? styles.sec1} style={{ color: secColor(sec) }}>{fmtSec(sec)}</span>;
}

function SectionHead({ num, title, meta, aside }) {
  return (
    <div className={styles.secHead}>
      <span className={styles.secNum}>{num}</span>
      <h2 className={styles.secTitle}>{title}</h2>
      {meta ? <span className={styles.secMeta}>{meta}</span> : null}
      {aside ? <span className={styles.secAside}>{aside}</span> : null}
    </div>
  );
}

/** The last 24 hours as tiny bars. A missing hour is a grey sliver, not a zero. */
function MiniBars({ values, state, w = 64, h = 18 }) {
  const vals = values || [];
  if (!vals.length) return <span className={styles.none}>—</span>;
  const max = Math.max(1, ...vals.filter((v) => v != null));
  const bw = w / vals.length;
  return (
    <svg className={styles.mini} width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      {vals.map((v, i) => {
        const x = (i * bw).toFixed(1);
        const width = Math.max(0.5, bw - 1).toFixed(1);
        if (v == null) return <rect key={i} x={x} y={h - 1} width={width} height={1} className={styles.barMissing} />;
        const bh = Math.max(v > 0 ? 1.5 : 0.6, (v / max) * (h - 1));
        const cls = i === vals.length - 1 ? (state === "rising" ? styles.barRising : styles.barLast) : styles.barQuiet;
        return <rect key={i} x={x} y={(h - bh).toFixed(1)} width={width} height={bh.toFixed(1)} rx="0.6" className={cls} />;
      })}
    </svg>
  );
}

/** Diverging bar for the change column: rises right of zero, drops left. */
function DeltaBar({ delta, state, maxAbs, w = 44 }) {
  const half = w / 2;
  const len = delta == null || !(maxAbs > 0) ? 0 : Math.min(1, Math.abs(delta) / maxAbs) * (half - 2);
  const x = (delta ?? 0) >= 0 ? half : half - len;
  const cls = state === "rising" ? styles.dbarRising : (delta ?? 0) < 0 ? styles.dbarFalling : styles.dbarSteady;
  return (
    <svg width={w} height="10" viewBox={`0 0 ${w} 10`} aria-hidden="true">
      <line x1={half} x2={half} y1="0" y2="10" className={styles.dbarAxis} />
      {len > 0 ? <rect x={x.toFixed(1)} y="2" width={Math.max(1.5, len).toFixed(1)} height="6" rx="2" className={cls} /> : null}
    </svg>
  );
}

// ── Status bar ───────────────────────────────────────────────────────────────

/**
 * The control band. Everything a hunter changes mid-flight is here; the Data
 * cell says which EVE hour the page is showing and when the next one is due.
 */
export function StatusBar({
  tracking, following, pinned, onFollow, home, typed, onTyped, onSubmitSystem, suggestions,
  radius, onRadius, minNpc, onMinNpc, sens, onSens, risingOnly, onRisingOnly, hidePvp, onHidePvp,
  alertMode, onAlertMode, soundBlocked, hours, nowMs = Date.now(),
  view = "near", regionName = "", regions = null, onRegion, regionInfo = null,
}) {
  const liveFresh = tracking.lastSeenAt && nowMs - tracking.lastSeenAt < 30_000;
  let trackControl;
  if (following) {
    trackControl = (
      <button type="button" className={styles.trackOn} onClick={() => tracking.setEnabled(false)} title="Stop following your pilot">
        📍 Tracking
      </button>
    );
  } else if (tracking.enabled && pinned) {
    trackControl = (
      <button type="button" className={styles.trackBtn} onClick={onFollow} title="This link named a system — go back to following your pilot">
        📍 Follow me
      </button>
    );
  } else {
    trackControl = (
      <button type="button" className={styles.trackBtn} onClick={() => tracking.setEnabled(true)} title="Re-center on your pilot each time you jump">
        📍 Track me
      </button>
    );
  }

  const next = hours?.nextExpected ? Date.parse(hours.nextExpected) : NaN;
  const read = hours?.killsFetchedAt ? Date.parse(hours.killsFetchedAt) : NaN;
  const span = next - read;
  const fill = Number.isFinite(span) && span > 0 ? Math.max(0, Math.min(1, (nowMs - read) / span)) : 0;

  // The region view swaps You + Radius for Region + Systems: two cells for
  // two, so every responsive layout still fills its rows exactly.
  const areaCells = view === "region" ? (
    <>
      <div className={`${styles.cell} ${styles.cellYou}`}>
        <span className={styles.cellLabel}>Region</span>
        <span className={styles.cellValue}>
          <RegionSelect value={regionName} regions={regions} onChange={onRegion} />
        </span>
      </div>
      <div className={styles.cell}>
        <span className={styles.cellLabel}>Systems</span>
        <span className={styles.cellValue}>
          {regionInfo ? (
            <><b>{fmtInt(regionInfo.systems)}</b><span className={styles.dim}>{SPACE_LABEL[regionInfo.space] ?? ""}</span></>
          ) : <span className={styles.faint}>—</span>}
        </span>
      </div>
    </>
  ) : null;

  return (
    <div className={styles.status} role="group" aria-label="Hunter controls">
      {areaCells ?? (
        <>
          <div className={`${styles.cell} ${styles.cellYou}`}>
            <span className={styles.cellLabel}>You</span>
            <span className={styles.cellValue}>
              {trackControl}
              {following && home ? (
                <>
                  <span className={`${styles.live} ${tracking.failing || !liveFresh ? styles.liveStale : ""}`} aria-hidden="true" />
                  <b>{home.name}</b>
                  <Sec sec={home.security} />
                  <span className={styles.dim}>{home.region}</span>
                </>
              ) : following ? <span className={styles.faint}>{tracking.systemId ? "updating…" : "locating…"}</span> : null}
              <form
                className={styles.sysForm}
                onSubmit={(e) => { e.preventDefault(); onSubmitSystem(typed); }}
                role="search"
              >
                <input
                  className={styles.input}
                  value={typed}
                  onChange={(e) => onTyped(e.target.value)}
                  placeholder={following ? "or type a system" : "type a system"}
                  list="hunter-system-suggestions"
                  aria-label="Home system"
                  autoComplete="off"
                  spellCheck="false"
                />
                <datalist id="hunter-system-suggestions">
                  {(suggestions || []).map((n) => <option key={n} value={n} />)}
                </datalist>
                <button type="submit" className={styles.goBtn}>Go</button>
              </form>
            </span>
          </div>

          <div className={styles.cell}>
            <span className={styles.cellLabel}>Radius</span>
            <span className={styles.cellValue}>
              <select className={styles.select} value={radius} onChange={(e) => onRadius(clampRadius(e.target.value))} aria-label="Radius in jumps">
                {Array.from({ length: MAX_RADIUS }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>{n} jump{n === 1 ? "" : "s"}</option>
                ))}
              </select>
            </span>
          </div>
        </>
      )}

      <div className={styles.cell}>
        <span className={styles.cellLabel}>Min NPC / hour</span>
        <span className={styles.cellValue}>
          <input
            className={`${styles.input} ${styles.inputNarrow}`}
            type="number"
            min="0"
            step="10"
            value={minNpc}
            onChange={(e) => onMinNpc(clampMinNpc(e.target.value))}
            aria-label="Hide systems under this many NPC kills an hour"
            title="Systems under this in both hours are hidden from the list (rising ones always show)"
          />
        </span>
      </div>

      <div className={styles.cell}>
        <span className={styles.cellLabel}>Sensitivity</span>
        <span className={styles.cellValue}>
          <span className={styles.seg} role="radiogroup" aria-label="How big a rise counts">
            {SENSITIVITY_ORDER.map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={sens === k}
                className={`${styles.segBtn} ${sens === k ? styles.segOn : ""}`}
                onClick={() => onSens(k)}
                title={`Rising = ${sensitivityRule(k)}`}
              >
                {SENSITIVITY[k].label}
              </button>
            ))}
          </span>
        </span>
      </div>

      <div className={styles.cell}>
        <span className={styles.cellLabel}>Show</span>
        <span className={styles.toggles}>
          <label className={styles.tick}>
            <input type="checkbox" checked={risingOnly} onChange={(e) => onRisingOnly(e.target.checked)} /> Rising only
          </label>
          <label className={styles.tick}>
            <input type="checkbox" checked={hidePvp} onChange={(e) => onHidePvp(e.target.checked)} /> Hide PvP systems
          </label>
        </span>
      </div>

      <div className={styles.cell}>
        <span className={styles.cellLabel}>Alerts</span>
        <span className={styles.cellValue}>
          <select
            className={styles.select}
            value={alertMode}
            onChange={(e) => onAlertMode(e.target.value)}
            aria-label="Alert when a system starts rising"
            title={view === "region"
              ? "Rings / notifies when a new EVE hour brings a rising system in this region — while this page is open, even in a background tab. Never for a settings change."
              : "Rings / notifies when a new EVE hour brings a rising system in range — while this page is open, even in a background tab. Never for a jump or a settings change."}
          >
            {ALERT_MODES.filter((m) => notificationsSupported() || m === "off" || m === "sound").map((m) => (
              <option key={m} value={m}>{ALERT_LABELS[m]}</option>
            ))}
          </select>
          {soundBlocked ? <span className={styles.faint} title="Browsers only allow sound after you interact with the page">click anywhere to enable sound</span> : null}
        </span>
      </div>

      <div className={`${styles.cell} ${styles.cellData}`}>
        <span className={styles.cellLabel}>Data · EVE hour</span>
        <span className={styles.cellValue}>
          {hours?.last ? (
            <>
              <b>{hourLabel(hours.last)}</b>
              <span className={styles.dim}>
                {Number.isFinite(read) ? `read ${hourLabel(new Date(read).toISOString())}` : "read —"}
                {Number.isFinite(next) ? ` · next ~${hourLabel(new Date(next).toISOString())}` : ""}
              </span>
              {Number.isFinite(span) && span > 0 ? (
                <span className={styles.meter} title="Time until EVE publishes the next hour" aria-hidden="true">
                  <span className={styles.meterFill} style={{ width: `${Math.round(fill * 100)}%` }} />
                </span>
              ) : null}
            </>
          ) : <span className={styles.faint}>—</span>}
        </span>
      </div>
    </div>
  );
}

const SPACE_LABEL = { null: "null-sec", empire: "high & low-sec", pochven: "Pochven" };

/**
 * The region picker: every mapped region, grouped by space. Before the list
 * has loaded (or if it couldn't be), the chosen region is its only option, so
 * the select never shows a blank or a different region than the one on screen.
 */
export function RegionSelect({ value, regions, onChange }) {
  const groups = groupRegions(regions);
  const known = (regions || []).some((r) => r.name === value);
  return (
    <select
      className={`${styles.select} ${styles.regionSelect}`}
      value={value || ""}
      onChange={(e) => { if (e.target.value) onChange?.(e.target.value); }}
      aria-label="Region"
    >
      {!value ? <option value="">Pick a region…</option> : null}
      {value && !known ? <option value={value}>{value}</option> : null}
      {groups.map((g) => (
        <optgroup key={g.key} label={g.label}>
          {g.regions.map((r) => <option key={r.id} value={r.name}>{r.name}</option>)}
        </optgroup>
      ))}
    </select>
  );
}

/** The two variants of the page, at its top. */
export function ViewSwitch({ view, onView }) {
  return (
    <span className={styles.viewSwitch} role="radiogroup" aria-label="What to show">
      {[["region", "▦ Whole region", "Every system in one region — no tracking, no radius"], ["near", "📍 Near me", "Around your pilot (or a system you type), within a jump radius"]].map(([k, label, tip]) => (
        <button
          key={k}
          type="button"
          role="radio"
          aria-checked={view === k}
          className={`${styles.segBtn} ${view === k ? styles.segOn : ""}`}
          onClick={() => onView(k)}
          title={tip}
        >{label}</button>
      ))}
    </span>
  );
}

// ── Notices ──────────────────────────────────────────────────────────────────

/** Every caveat on the numbers, said in words above them. Returns null when there are none. */
export function HourNotice({ data, error, status, tracking, following, alertBlocked, nowMs = Date.now() }) {
  const out = [];
  const hours = data?.hours;
  if (error) {
    if (status === 503) out.push({ k: "err", cls: styles.noticeWarn, body: error });
    else if (status === 404) out.push({ k: "err", cls: styles.noticeErr, body: error });
    else if (status === 403) out.push({ k: "err", cls: styles.noticeErr, body: "This page needs corp membership or active guest access." });
    else out.push({ k: "err", cls: styles.noticeErr, body: <>{error}{data ? " — showing the last reading that worked." : ""}</> });
  }
  if (following && tracking.failing) {
    out.push({
      k: "loc", cls: styles.noticeWarn,
      body: tracking.lastSeenAt ? (
        <>📍 Location not updated since <b>{hourLabel(new Date(tracking.lastSeenAt).toISOString())}</b> (EVE didn&apos;t answer).
          {data?.home ? <> Still centered on your last known system, <b>{data.home.name}</b>.</> : null}</>
      ) : (
        <>📍 EVE hasn&apos;t said where you are yet.
          {data?.home ? <> Showing <b>{data.home.name}</b>, the last system this page showed, until it does.</> : " Type a system to look around meanwhile."}</>
      ),
    });
  }
  if (data?.reason === "wormhole") {
    out.push({ k: "wh", cls: "", body: <><b>{data.home?.name}</b> is in wormhole space: there are no stargates to search from, and EVE publishes no NPC kill counts there. Jump back into k-space, or type a k-space system.</> });
  } else if (data?.reason === "no-gates") {
    out.push({ k: "ng", cls: "", body: <><b>{data.home?.name}</b> has no stargates, so there is nothing within jumps of it.</> });
  }
  if (data && !data.reason && !hours?.last) {
    out.push({ k: "nohour", cls: styles.noticeWarn, body: "No hour of NPC kills has been recorded yet. The numbers appear once the background job reads EVE's next hour." });
  }
  if (hours?.waitingOnKills && hours.newestTraffic && hours.last) {
    out.push({
      k: "half", cls: "",
      body: <>EVE&apos;s <b>{hourLabel(hours.newestTraffic)}</b> hour is half in: traffic has landed, NPC kills haven&apos;t yet. Comparing <b>{hourLabel(hours.last)}</b> with the hour before until they do{killsStalled(hours, nowMs) ? " — the kill counts are running late, so this may take a while" : " (usually a few minutes)"}.</>,
    });
  }
  if (hours?.last && hours.missingPrev) {
    out.push({
      k: "gap", cls: styles.noticeWarn,
      body: <>There is no reading for <b>{hourLabel(new Date(Date.parse(hours.last) - HOUR_MS).toISOString())}</b>, so no change can be worked out this hour. Counts are shown as they are.</>,
    });
  }
  if (hours?.last && isDataStale(hours, nowMs)) {
    out.push({ k: "stale", cls: styles.noticeWarn, body: <>The newest NPC kill reading is from <b>{hourLabel(hours.last)}</b> — the background job looks behind, so these numbers are old.</> });
  }
  if (data?.truncated) {
    out.push({ k: "cap", cls: "", body: <>Showing the nearest <b>{fmtInt(data.maxSystems)}</b> systems — there are more within {data.radius} jumps of <b>{data.home?.name}</b>. Lower the radius to see every system.</> });
  }
  if (alertBlocked) {
    const why = {
      denied: "Desktop notifications are blocked for this site in your browser settings",
      reverted: "This browser no longer allows notifications from this site",
      unsupported: "This browser can't show desktop notifications here",
    }[alertBlocked.reason] ?? "Desktop notifications aren't available";
    const then = alertBlocked.mode === "both" ? "alerts will only make a sound" : "alerts are off";
    const fix = alertBlocked.reason === "unsupported" ? "" : alertBlocked.reason === "denied"
      ? " Allow notifications for this site, then pick Desktop again."
      : " Pick Desktop again to allow them.";
    out.push({ k: "perm", cls: styles.noticeWarn, body: `${why}, so ${then}.${fix}` });
  }
  if (!out.length) return null;
  return (
    <div className={styles.notices} role="status">
      {out.map((n) => <div key={n.k} className={`${styles.notice} ${n.cls}`}>{n.body}</div>)}
    </div>
  );
}

// ── Track consent ────────────────────────────────────────────────────────────

/** Asked before EVE's consent screen, naming exactly what is asked for. */
export function TrackConsent({ guest, scopeTier, onContinue, onCancel }) {
  // Three starting points, three honest sentences: a paying guest (asked for
  // exactly two permissions), a member who came in through the guest door (no
  // permissions at all, so this is the normal member sign-in), and a member
  // whose session predates the location scope.
  const lead = guest
    ? "Your guest sign-in gave this site no EVE permissions. To track you, EVE will ask you to allow exactly two:"
    : scopeTier === "guest" || scopeTier === "hunter"
      ? "You signed in without the member permissions. EVE will ask you to sign in again as a member, which includes these two:"
      : "Your sign-in predates the location permission. EVE will ask you to sign in again so this page can read where you are:";
  return (
    <section className={`${styles.sec} ${styles.consent}`} aria-labelledby="hunter-consent">
      <div className={styles.secHead}>
        <span className={styles.secNum}>?</span>
        <h2 className={styles.secTitle} id="hunter-consent">Follow your pilot as you jump?</h2>
      </div>
      <div className={styles.secBody}>
        <p className={styles.consentText}>{lead}</p>
      </div>
      <div className={styles.perm}>
        <span aria-hidden="true">📍</span>
        <span className={styles.permName}>Read your current location</span>
        <span className={styles.permWhy}>so this page re-centers on you each time you jump</span>
        <code className={styles.permScope}>esi-location.read_location.v1</code>
      </div>
      <div className={styles.perm}>
        <span aria-hidden="true">⌖</span>
        <span className={styles.permName}>Set waypoints in your client</span>
        <span className={styles.permWhy}>so ⌖ can plot a route to a target</span>
        <code className={styles.permScope}>esi-ui.write_waypoint.v1</code>
      </div>
      <div className={styles.sub}>
        <p className={styles.consentText} style={{ marginBottom: 10 }}>
          {guest
            ? "Nothing else: not your wallet, assets, mail, contracts or corp. You can type your system instead and skip this."
            : "Your other permissions stay as they are. You can type your system instead and skip this."}
        </p>
        <div className={styles.actRow}>
          <button type="button" className={styles.solidBtn} onClick={onContinue}>Continue to EVE</button>
          <button type="button" className={styles.ghostBtn} onClick={onCancel}>Not now</button>
        </div>
      </div>
    </section>
  );
}

// ── 01 Quick look ────────────────────────────────────────────────────────────

/** "⚔ 3 died here" under a target that lost ships this hour — someone may
 *  already be hunting it. Its own line: tacked onto the detail it wrapped and
 *  left a dangling "·". */
/** Spaces that must not break: a tile's detail line wraps only at its "·"
 *  separators, never inside "5 jumps" or "Outer Ring". */
const nb = (s) => String(s).replace(/ /g, "\u00a0");

/** One line of a tile's detail: what first, then where — so a line never
 *  wraps on a "·" and the tiles in a row come out the same height. */
function TileLine({ children }) {
  return <span className={styles.tileLine}>{children}</span>;
}
/** Where a tile's system is: "3 jumps from you", or its constellation in a region. */
const awayText = (sys) => nb(placeText(sys));

/** The tile's own colour, beside its label. */
function TileMark() {
  return <span className={styles.tileMark} aria-hidden="true" />;
}

function DiedChip({ sys }) {
  const n = (sys?.ship || 0) + (sys?.pod || 0);
  if (!n) return null;
  return <span className={styles.tileHot}><PvpIcon />{fmtInt(n)} died here</span>;
}

export const Situation = React.memo(function Situation({ data, sens, narrow }) {
  const systems = data?.systems || [];
  const s = situation(systems, sens);
  const area = areaOf(data);
  const inRegion = area.kind === "region";
  const killsKnown = !!data?.hours?.last; // before any kills hour, ship/pod are unknown, not 0
  // No change can be worked out across a missing hour, so "nothing rising"
  // would claim a reading we don't have: the rise tiles say so instead.
  const comparable = killsKnown && !data.hours.missingPrev;
  const prevLabel = comparable ? hourLabel(new Date(Date.parse(data.hours.last) - HOUR_MS).toISOString()) : null;
  const rule = SENSITIVITY[normalizeSensitivity(sens)];
  // Around a pilot: the nearest hole. In a region: the holes inside it.
  const holes = inRegion ? data?.thera?.holes || [] : null;
  const exit = inRegion ? holes[0] ?? null : data?.thera?.exits?.[0] ?? null;
  const pvpLive = killsKnown && s.pvpSystems > 0;
  const busiest = s.busiest && s.busiest.last > 0 ? s.busiest : null;
  // Each tile has its own colour (data-tile → --tile in the stylesheet), and
  // wears it in full only while it has something to report (data-live); a
  // quiet tile keeps its marker and dims the rest.
  const tiles = [
    {
      key: "rising",
      live: comparable && s.rising > 0,
      label: <><TileMark />{inRegion ? "Rising in region" : "Rising nearby"}</>,
      value: comparable
        ? <>{fmtInt(s.rising)}<small>of {fmtInt(s.total)}</small></>
        : <span className={styles.tileValueNone}>—</span>,
      detail: comparable ? `${nb(`up ≥${rule.minRise} kills`)} ${nb(`and ≥${Math.round(rule.minPct * 100)}%`)}` : "no comparison this hour",
    },
    {
      key: "pvp",
      live: pvpLive,
      label: <><PvpIcon muted={!pvpLive} />PvP this hour</>,
      value: killsKnown
        ? <>{fmtInt(s.pvpSystems)}<small>{s.pvpSystems === 1 ? "system" : "systems"}</small></>
        : <span className={styles.tileValueNone}>—</span>,
      detail: killsKnown ? `${nb(plural(s.ships, "ship"))}, ${nb(`${plural(s.pods, "pod")} died`)}` : "no reading yet",
    },
    {
      key: "top",
      live: comparable && !!s.top,
      label: <><TileMark />Top riser</>,
      value: s.top ? s.top.name : <span className={styles.tileValueNone}>{comparable ? "None" : "—"}</span>,
      detail: s.top
        ? <><TileLine><span className={styles.tileDelta}>{nb(`▲ ${signed(deltaOf(s.top))}`)}</span> · {fmtInt(s.top.last)}/h</TileLine><TileLine>{awayText(s.top)}</TileLine><DiedChip sys={s.top} /></>
        : comparable ? "nothing rising this hour" : "no comparison this hour",
    },
    {
      key: "busiest",
      // A quiet radius (every system at 0/h) has no busiest system to name.
      live: busiest != null,
      label: <><TileMark />Busiest</>,
      value: busiest ? busiest.name : <span className={styles.tileValueNone}>—</span>,
      detail: busiest
        ? <><TileLine>{fmtInt(busiest.last)}/h · <span className={styles.tileState}><Swatch state={s.busiestState} />{s.busiestState}</span></TileLine><TileLine>{awayText(busiest)}</TileLine><DiedChip sys={busiest} /></>
        : s.busiest ? `no NPC kills ${inRegion ? area.phrase : "in range"} this hour` : "no readings",
    },
  ];
  // `thera: null` is "EVE-Scout's list couldn't be read" — a dash, never
  // "no hole", which would claim a reading we don't have.
  if (data && data.thera !== undefined && !narrow) {
    const known = data.thera != null;
    const exitSys = inRegion && exit ? systems.find((x) => x.id === exit.systemId) : null;
    const more = inRegion && exit ? (data.thera.total ?? holes.length) - 1 : 0;
    tiles.push({
      key: "thera",
      live: !!exit,
      label: <><TileMark />{inRegion ? "Thera in region" : "Nearest Thera"}</>,
      value: exit ? exit.systemName : <span className={styles.tileValueNone}>{known ? "None" : "—"}</span>,
      detail: !known
        ? "no EVE-Scout reading"
        : !exit
          ? (inRegion ? "no Thera or Turnur hole here" : "no hole into k-space in reach")
          : inRegion
            ? <><TileLine>{exitSys ? awayText(exitSys) : nb(area.name)}</TileLine><TileLine>{exit.hub}{more > 0 ? nb(` · ${more} more`) : ""}</TileLine></>
            : <><TileLine>{awayText(exit)}</TileLine><TileLine>{exit.region ? `${nb(exit.region)} · ` : ""}{exit.hub}</TileLine></>,
    });
  }
  // The desktop order puts the two counts first and the two names after; the
  // mockup read Rising, Top riser, Busiest, PvP, Thera — keep that on desktop.
  const order = narrow ? ["rising", "pvp", "top", "busiest"] : ["rising", "top", "busiest", "pvp", "thera"];
  const shown = order.map((k) => tiles.find((t) => t.key === k)).filter(Boolean);
  // Rising by distance means nothing without a "you" — no strip in a region.
  const strip = narrow && comparable && !inRegion ? risingByDistance(systems, data?.radius ?? DEFAULT_RADIUS, sens) : null;

  return (
    <section className={styles.sec} aria-label="Quick look">
      <SectionHead
        num="01"
        title="Quick look"
        meta={narrow ? null : inRegion ? `${plural(s.total, "system")} ${area.phrase}` : `${plural(s.total, "system")} within ${data?.radius ?? "—"} jumps of ${data?.home?.name ?? "—"}`}
        aside={!narrow && prevLabel ? `change = EVE's ${hourLabel(data.hours.last)} count vs ${prevLabel}` : null}
      />
      <div className={`${styles.tiles} ${shown.length === 4 ? styles.tiles4 : ""}`}>
        {shown.map((t) => (
          <div key={t.key} className={styles.tile} data-tile={t.key} data-live={t.live ? "true" : undefined}>
            <span className={styles.tileLabel}>{t.label}</span>
            <span className={styles.tileValue}>{t.value}</span>
            <span className={styles.tileDetail}>{t.detail}</span>
          </div>
        ))}
      </div>
      {strip ? (
        <>
          <div className={`${styles.tileLabel} ${styles.sub}`} style={{ paddingBottom: 0 }}>Rising by distance</div>
          <div className={styles.strip} style={{ gridTemplateColumns: `repeat(${strip.length}, minmax(0, 1fr))`, borderTop: 0 }}>
            {strip.map((b) => (
              <div key={b.d} className={styles.stripCell}>
                <span className={`${styles.stripN} ${b.n ? styles.stripRising : styles.stripZero}`}>{b.n}</span>
                <span className={styles.stripLabel}>{b.d}j of {b.all}</span>
              </div>
            ))}
          </div>
        </>
      ) : null}
    </section>
  );
});

// ── 02 Hunting grounds ───────────────────────────────────────────────────────

const GROUPS = [
  { key: "rising", label: "Rising", aside: "biggest rise first" },
  { key: "steady", label: "Steady", aside: "busiest first", note: "little change; still worth a look when busy" },
  { key: "falling", label: "Falling", aside: "biggest drop first" },
  { key: "unknown", label: "No comparison", aside: "nearest first", note: "no reading for the hour before" },
];

function groupNote(key, sens) {
  const s = SENSITIVITY[normalizeSensitivity(sens)];
  if (key === "rising") return sensitivityRule(sens);
  if (key === "falling") return `down ≥${s.minRise} kills and ≥${Math.round(s.minPct * 80)}% — the ratter may have left`;
  return GROUPS.find((g) => g.key === key)?.note ?? "";
}

function Died({ sys }) {
  if (sys.ship == null) return <span className={styles.none}>—</span>;
  if ((sys.ship || 0) + (sys.pod || 0) === 0) return <span className={styles.none}>–</span>;
  return (
    <span className={styles.died} title={`${plural(sys.ship, "ship")} and ${plural(sys.pod, "pod")} died here this hour`}>
      <PvpIcon />{sys.ship}/{sys.pod}
    </span>
  );
}

function Change({ row, maxAbs }) {
  if (row.delta == null) {
    return <span className={styles.none} title="No reading for the hour before, so no change">—</span>;
  }
  return (
    <span className={styles.change}>
      <span className={`${styles.dv} ${row.state === "rising" ? "" : styles.dvQuiet}`}>{signed(row.delta)}</span>
      <DeltaBar delta={row.delta} state={row.state} maxAbs={maxAbs} />
      <span className={styles.pct}>{pctText(row)}</span>
      {row.repeat ? <span className={styles.repeat} title="Same count as the hour before — possibly a repeated EVE value">same</span> : null}
    </span>
  );
}

function GoButton({ auth, sys, relogin }) {
  if (sys.jumps === 0) return null;
  return (
    <button
      type="button"
      className={styles.goBtnRow}
      onClick={(e) => { e.stopPropagation(); runSetDestination(auth, sys.id, "set", sys.name, relogin); }}
      title={`Set destination to ${sys.name} in your EVE client`}
      aria-label={`Set destination to ${sys.name}`}
    >⌖</button>
  );
}

function rowKeyDown(e, onSelect, id) {
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect(id); }
}

function TableRow({ row, auth, selectedId, onSelect, maxAbs, sovKnown, relogin, inRegion }) {
  const cls = [styles.row, row.state === "rising" ? styles.rowRising : "", row.id === selectedId ? styles.rowActive : ""].join(" ");
  return (
    <tr className={cls} onClick={() => onSelect(row.id)} onKeyDown={(e) => rowKeyDown(e, onSelect, row.id)} tabIndex={0} aria-current={row.id === selectedId ? "true" : undefined}>
      <td>
        <span className={styles.sys}>{row.name}</span>
        {row.jumps === 0 ? <span className={styles.you}>YOU</span> : null}
      </td>
      <td className={styles.colSec}><Sec sec={row.sec} /></td>
      {inRegion
        ? <td className={styles.colConst}><span className={styles.holder} title={row.constellation ?? ""}>{row.constellation ?? "—"}</span></td>
        : <td>{row.jumps}</td>}
      <td>{fmtInt(row.last)}</td>
      <td><Change row={row} maxAbs={maxAbs} /></td>
      <td><MiniBars values={row.npc} state={row.state} /></td>
      <td><Died sys={row} /></td>
      <td className={styles.colTraffic}>{fmtInt(row.traffic)}</td>
      <td className={styles.colSov}><span className={styles.holder} title={holderLabel(row, sovKnown)}>{holderLabel(row, sovKnown)}</span></td>
      <td className={styles.goCell}><GoButton auth={auth} sys={row} relogin={relogin} /></td>
    </tr>
  );
}

function Card({ row, auth, selectedId, onSelect, sovKnown, relogin }) {
  const cls = [styles.card, row.state === "rising" ? styles.cardRising : "", row.id === selectedId ? styles.cardActive : ""].join(" ");
  return (
    <div className={cls} onClick={() => onSelect(row.id)} onKeyDown={(e) => rowKeyDown(e, onSelect, row.id)} tabIndex={0} aria-current={row.id === selectedId ? "true" : undefined}>
      <div className={styles.cardRow}>
        <span className={styles.sys}>{row.name}</span>
        {row.jumps === 0 ? <span className={styles.you}>YOU</span> : null}
        <Sec sec={row.sec} />
        <span className={styles.cardJumps}>{placeShort(row)}</span>
      </div>
      <div className={styles.cardRow} style={{ marginTop: 6, alignItems: "baseline" }}>
        <span className={styles.cardDelta}>{signed(row.delta)}</span>
        <span className={styles.pct}>{pctText(row)}</span>
        {row.repeat ? <span className={styles.repeat}>same</span> : null}
        <span className={styles.cardNpc}>{fmtInt(row.last)} <span className={styles.faint}>NPC/h</span></span>
      </div>
      <div className={styles.cardRow} style={{ marginTop: 6 }}>
        <MiniBars values={row.npc} state={row.state} w={210} h={20} />
        <span style={{ marginLeft: "auto" }}><GoButton auth={auth} sys={row} relogin={relogin} /></span>
      </div>
      <div className={styles.cardMeta}>
        {row.ship == null ? "PvP — · " : (row.ship || 0) + (row.pod || 0) > 0 ? <><Died sys={row} /> died · </> : "No PvP this hour · "}
        {nb(`traffic ${fmtInt(row.traffic)}`)} · {nb(holderLabel(row, sovKnown))}
      </div>
    </div>
  );
}

/**
 * The list. Grouped, not sorted by one column: a hunter's question is "what
 * is rising", then "what is busy", and Falling is mostly noise (collapsed).
 */
export const TargetsTable = React.memo(function TargetsTable({ data, auth, sens, minNpc, risingOnly, hidePvp, selectedId, onSelect, narrow, relogin }) {
  const sovKnown = !!data?.sovRefreshedAt;
  const area = areaOf(data);
  const inRegion = area.kind === "region";
  const [fallingOpen, setFallingOpen] = useState(false);
  const g = useMemo(
    () => groupRows(data?.systems || [], { sens, minNpc, risingOnly, hidePvp }),
    [data, sens, minNpc, risingOnly, hidePvp],
  );
  // Scaled to the rows on screen: a collapsed Falling group's −533 would
  // otherwise shrink every visible bar to a sliver.
  const maxAbs = useMemo(() => {
    let m = 0;
    for (const k of fallingOpen ? ["rising", "steady", "falling"] : ["rising", "steady"]) {
      for (const r of g[k]) m = Math.max(m, Math.abs(r.delta ?? 0));
    }
    return m;
  }, [g, fallingOpen]);
  const last = data?.hours?.last;
  // With no reading for the hour before, nothing can be called rising.
  const comparable = !!last && !data.hours.missingPrev;
  const prevLabel = comparable ? hourLabel(new Date(Date.parse(last) - HOUR_MS).toISOString()) : null;
  const noRiseText = `Nothing rising ${area.phrase} this hour.`;
  const hiddenNote = g.hidden ? ` · ${fmtInt(g.hidden)} hidden by your filters` : "";

  // Rising is listed even when empty ("nothing rising" is news) — but only when
  // a change can be worked out; otherwise every row is under No comparison.
  const groups = GROUPS.filter((gr) => g[gr.key].length > 0 || (gr.key === "rising" && comparable));
  const COLS = 10;

  // On a phone the header is the label and count only — the rule is in the
  // Sensitivity tooltip and the Quick look tile, and wrapped it read as a row.
  const head = (gr) => {
    const rows = g[gr.key];
    const isFalling = gr.key === "falling";
    return (
      <>
        <span className={styles.groupLabel}><Swatch state={gr.key} />{gr.label}</span>
        <span className={styles.groupCount}>{rows.length}{narrow ? "" : ` · ${groupNote(gr.key, sens)}`}</span>
        {isFalling ? (
          <button type="button" className={styles.groupToggle} onClick={() => setFallingOpen((v) => !v)} aria-expanded={fallingOpen}>
            {fallingOpen ? "▾ hide" : "▸ show"}
          </button>
        ) : narrow ? null : <span className={styles.groupAside}>{gr.aside}</span>}
      </>
    );
  };

  const collapsedText = g.falling.map((r) => `${r.name} ${signed(r.delta)}`).join(" · ");

  return (
    <section className={`${styles.sec} ${styles.targets}`} aria-label="Hunting grounds">
      <SectionHead
        num="02"
        title="Hunting grounds"
        meta={`${fmtInt(g.shown)} shown${hiddenNote}`}
        aside={narrow ? null : "click a row for its details"}
      />
      {narrow ? (
        <div>
          {groups.map((gr) => (
            <React.Fragment key={gr.key}>
              <div className={styles.groupHead}>{head(gr)}</div>
              {gr.key === "rising" && !g.rising.length ? <div className={styles.empty}>{noRiseText}</div> : null}
              {gr.key === "falling" && !fallingOpen
                ? <div className={styles.cardMeta} style={{ padding: "8px 12px" }}>{collapsedText}</div>
                : g[gr.key].map((r) => <Card key={r.id} row={r} auth={auth} selectedId={selectedId} onSelect={onSelect} sovKnown={sovKnown} relogin={relogin} />)}
            </React.Fragment>
          ))}
        </div>
      ) : (
        <table className={`uiTable ${styles.table}`}>
          <thead>
            <tr>
              <th scope="col">System</th>
              <th className={styles.colSec} scope="col">Sec</th>
              {inRegion ? <th className={styles.colConst} scope="col">Constellation</th> : <th scope="col">Jumps</th>}
              <th scope="col">NPC / h</th>
              <th className={styles.thOn} scope="col">{prevLabel ? `Change vs ${prevLabel}` : "Change"}</th>
              <th scope="col">Last 24 h</th>
              <th scope="col"><PvpIcon /> Died</th>
              <th className={styles.colTraffic} scope="col">Traffic</th>
              <th className={styles.colSov} scope="col">Sov</th>
              <th scope="col" aria-label="Set destination" />
            </tr>
          </thead>
          <tbody>
            {groups.map((gr) => (
              <React.Fragment key={gr.key}>
                <tr className={styles.groupRow}><td colSpan={COLS}>{head(gr)}</td></tr>
                {gr.key === "rising" && !g.rising.length ? (
                  <tr className={styles.collapsedRow}><td colSpan={COLS}>{noRiseText}</td></tr>
                ) : null}
                {gr.key === "falling" && !fallingOpen
                  ? <tr className={styles.collapsedRow}><td colSpan={COLS}>{collapsedText}</td></tr>
                  : g[gr.key].map((r) => <TableRow key={r.id} row={r} auth={auth} selectedId={selectedId} onSelect={onSelect} maxAbs={maxAbs} sovKnown={sovKnown} relogin={relogin} inRegion={inRegion} />)}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      )}
      <div className={styles.foot}>
        <span>⌖ sets destination in your EVE client</span>
        <span>NPC / h = EVE&apos;s hourly NPC kill count for {hourLabel(last)} (EVE time)</span>
      </div>
    </section>
  );
});

// ── 03 Radar ─────────────────────────────────────────────────────────────────

const RADAR_SIZE = 360;
const RADAR_PAD = 24;

/** Every system by jump distance. Positions are jumps, not the in-game map. */
export const Radar = React.memo(function Radar({ data, sens, minNpc, selectedId, onSelect }) {
  const systems = useMemo(() => data?.systems || [], [data]);
  const radius = data?.radius ?? DEFAULT_RADIUS;
  const view = useMemo(() => {
    const pos = layoutRadar(systems, { size: RADAR_SIZE, radius, pad: RADAR_PAD });
    const maxLast = Math.max(0, ...systems.map((s) => s.last ?? 0));
    const c = RADAR_SIZE / 2;
    const step = (RADAR_SIZE / 2 - RADAR_PAD) / Math.max(1, radius);
    const dots = systems.filter((s) => s.jumps > 0 && pos.has(s.id)).map((s) => {
      const state = classify(s, sens);
      const quiet = state !== "rising" && (s.last ?? 0) < minNpc && (s.prev ?? 0) < minNpc;
      const pvp = (s.ship || 0) + (s.pod || 0) > 0;
      return { s, state, quiet, pvp, r: dotRadius(s.last, maxLast), ...pos.get(s.id) };
    });
    // Rising on top, then by size, so a big grey dot never hides a cyan one.
    dots.sort((a, b) => (a.state === "rising") - (b.state === "rising") || (a.s.last ?? 0) - (b.s.last ?? 0));
    const obstacles = dots.map((d) => {
      const rr = d.r + (d.pvp || d.s.id === selectedId ? 5 : 1);
      return [d.x - rr, d.y - rr - (d.pvp ? 14 : 0), d.x + rr, d.y + rr];
    });
    obstacles.push([c - 12, c - 12, c + 12, c + 28]);
    for (let d = 1; d <= radius; d++) obstacles.push([c + 2, c + d * step - 14, c + 20, c + d * step - 1]);
    const wanted = dots
      .filter((d) => d.state === "rising" || d.s.id === selectedId || d.pvp)
      .sort((a, b) => (b.s.id === selectedId) - (a.s.id === selectedId) || (b.state === "rising") - (a.state === "rising") || (b.s.last ?? 0) - (a.s.last ?? 0))
      .map((d) => ({ id: d.s.id, name: d.s.name, x: d.x, y: d.y, r: d.r + (d.pvp || d.s.id === selectedId ? 4 : 0) }));
    const labels = placeRadarLabels(wanted, obstacles, { size: RADAR_SIZE });
    const route = selectedId != null ? routeTo(systems, selectedId) : [];
    return { pos, dots, labels, route, c, step };
  }, [systems, radius, sens, minNpc, selectedId]);

  const { pos, dots, labels, route, c, step } = view;
  const home = systems.find((s) => s.jumps === 0);
  const names = new Map(systems.map((s) => [s.id, s.name]));

  return (
    <section className={styles.sec} aria-label="Radar">
      <SectionHead num="03" title="Radar" meta="rings = jumps from you" />
      <div className={styles.radarBody}>
        <svg
          className={styles.radarSvg}
          width={RADAR_SIZE}
          height={RADAR_SIZE}
          viewBox={`0 0 ${RADAR_SIZE} ${RADAR_SIZE}`}
          role="img"
          aria-label={comparableOf(data)
            ? `${dots.filter((d) => d.state === "rising").length} rising systems within ${radius} jumps — the Hunting grounds list has every one`
            : `${dots.length} systems within ${radius} jumps — no comparison this hour`}
        >
          {Array.from({ length: radius }, (_, i) => i + 1).map((d) => (
            <g key={d}>
              <circle cx={c} cy={c} r={d * step} className={styles.ring} />
              <text x={c + 4} y={c + d * step - 4} className={styles.ringLabel}>{d}j</text>
            </g>
          ))}
          {systems.map((s) => {
            if (s.parent == null || !pos.has(s.id) || !pos.has(s.parent)) return null;
            const a = pos.get(s.id);
            const b = pos.get(s.parent);
            return <line key={s.id} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className={styles.edge} />;
          })}
          {route.slice(1).map((s, i) => {
            const a = pos.get(s.id);
            const b = pos.get(route[i].id);
            if (!a || !b) return null;
            return <line key={`r${s.id}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className={styles.edgeRoute} />;
          })}
          {dots.map((d) => {
            const fill = d.state === "rising" ? styles.dotRising
              : d.state === "unknown" ? styles.dotUnknown
                : d.quiet ? styles.dotQuiet
                  : d.state === "falling" ? styles.dotFalling : styles.dotSteady;
            const tip = `${d.s.name} · ${d.s.jumps}j · ${fmtInt(d.s.last)} NPC/h (${signed(deltaOf(d.s))})${d.pvp ? ` · ${d.s.ship} ships, ${d.s.pod} pods died` : ""}`;
            return (
              <g key={d.s.id} onClick={() => onSelect(d.s.id)} style={{ cursor: "pointer" }}>
                <title>{tip}</title>
                <circle cx={d.x} cy={d.y} r={d.r.toFixed(1)} className={`${styles.dot} ${fill}`} />
                {d.pvp ? (
                  <>
                    <circle cx={d.x} cy={d.y} r={(d.r + 4).toFixed(1)} className={styles.pvpRing} />
                    <svg x={d.x - 5.5} y={d.y - d.r - 18} width="11" height="11" viewBox="0 0 12 12" className={styles.pvpIcon} aria-hidden="true">
                      <g stroke="currentColor" strokeLinecap="round" fill="none">
                        <path d="M2 2L9 9M10 2L3 9" strokeWidth="1.5" />
                        <path d="M6.4 10.6L10.6 6.4M1.4 6.4L5.6 10.6" strokeWidth="1.3" />
                        <path d="M9 9L11 11M3 9L1 11" strokeWidth="2" />
                      </g>
                    </svg>
                  </>
                ) : null}
                {d.s.id === selectedId ? <circle cx={d.x} cy={d.y} r={(d.r + 4).toFixed(1)} className={styles.selRing} /> : null}
              </g>
            );
          })}
          {[...labels].map(([id, l]) => (
            <text
              key={`l${id}`}
              x={l.x}
              y={l.y}
              textAnchor={l.anchor}
              className={`${styles.radarLabel} ${id === selectedId ? styles.radarLabelSel : ""}`}
              pointerEvents="none"
            >{names.get(id)}</text>
          ))}
          {home ? (
            <g onClick={() => onSelect(home.id)} style={{ cursor: "pointer" }}>
              <title>{`${home.name} (you) · ${fmtInt(home.last)} NPC/h`}</title>
              <circle cx={c} cy={c} r="6" className={styles.homeDot} />
              <circle cx={c} cy={c} r="11" className={styles.homeRing} />
              <text x={c} y={c + 23} textAnchor="middle" className={styles.homeLabel}>YOU</text>
            </g>
          ) : null}
        </svg>
      </div>
      <div className={styles.sub}>
        <div className={styles.legend}>
          <span className={styles.legendItem}><span className={`${styles.legendDot} ${styles.swRising}`} />Rising</span>
          <span className={styles.legendItem}><span className={`${styles.legendDot} ${styles.swSteady}`} />Steady</span>
          <span className={styles.legendItem}><span className={`${styles.legendDot} ${styles.swFalling}`} />Falling</span>
          <span className={styles.legendItem}><span className={styles.legendDot} style={{ background: "var(--quiet)" }} />Under {fmtInt(minNpc)}/h</span>
          <span className={styles.legendItem}><span className={styles.legendRing} /><PvpIcon /> PvP this hour</span>
          <span className={styles.legendItem}><span className={styles.legendLine} />Route to selected</span>
        </div>
        <div className={styles.legendNote}>Dot size = NPC kills last hour. Positions are by jumps, not by the in-game map.</div>
      </div>
    </section>
  );
});

// ── 03 Region map (region view) ──────────────────────────────────────────────

const MAP_W = 372;
const MAP_MAX_H = 440;

/**
 * The region view's 03: every system at its place on the Map tab's region
 * layout, joined by the region's own gates. The radar's encoding, unchanged —
 * colour is the state, size the NPC kills, a red ring + ⚔ a death this hour —
 * so a pilot switching views reads both the same way. Names are drawn only
 * where they fit (placeRadarLabels): rising, selected and PvP systems first.
 */
export const RegionMap = React.memo(function RegionMap({ data, sens, minNpc, selectedId, onSelect }) {
  const systems = useMemo(() => data?.systems || [], [data]);
  const edges = useMemo(() => data?.edges || [], [data]);
  const view = useMemo(() => {
    const { pos, width, height } = layoutRegionMap(systems, { width: MAP_W, maxHeight: MAP_MAX_H });
    const maxLast = Math.max(0, ...systems.map((s) => s.last ?? 0));
    const dots = systems.filter((s) => pos.has(s.id)).map((s) => {
      const state = classify(s, sens);
      const quiet = state !== "rising" && (s.last ?? 0) < minNpc && (s.prev ?? 0) < minNpc;
      const pvp = (s.ship || 0) + (s.pod || 0) > 0;
      return { s, state, quiet, pvp, r: dotRadius(s.last, maxLast, { min: 2.5, span: 7 }), ...pos.get(s.id) };
    });
    dots.sort((a, b) => (a.state === "rising") - (b.state === "rising") || (a.s.last ?? 0) - (b.s.last ?? 0));
    const obstacles = dots.map((d) => {
      const rr = d.r + (d.pvp || d.s.id === selectedId ? 5 : 1);
      return [d.x - rr, d.y - rr - (d.pvp ? 14 : 0), d.x + rr, d.y + rr];
    });
    const wanted = dots
      .filter((d) => d.state === "rising" || d.s.id === selectedId || d.pvp)
      .sort((a, b) => (b.s.id === selectedId) - (a.s.id === selectedId) || (b.state === "rising") - (a.state === "rising") || (b.s.last ?? 0) - (a.s.last ?? 0))
      .map((d) => ({ id: d.s.id, name: d.s.name, x: d.x, y: d.y, r: d.r + (d.pvp || d.s.id === selectedId ? 4 : 0) }));
    const labels = placeRadarLabels(wanted, obstacles, { width, height });
    return { pos, width, height, dots, labels };
  }, [systems, sens, minNpc, selectedId]);

  const { pos, width, height, dots, labels } = view;
  const names = new Map(systems.map((s) => [s.id, s.name]));
  const area = areaOf(data);
  const rising = dots.filter((d) => d.state === "rising").length;

  return (
    <section className={styles.sec} aria-label="Region map">
      <SectionHead num="03" title="Region map" meta={`${area.name} · its own gates`} />
      <div className={styles.radarBody}>
        <svg
          className={styles.radarSvg}
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={comparableOf(data)
            ? `${rising} rising systems ${area.phrase} — the Hunting grounds list has every one`
            : `${dots.length} systems ${area.phrase} — no comparison this hour`}
        >
          {edges.map(([a, b]) => {
            const p = pos.get(a);
            const q = pos.get(b);
            if (!p || !q) return null;
            return <line key={`${a}-${b}`} x1={p.x} y1={p.y} x2={q.x} y2={q.y} className={styles.edge} />;
          })}
          {dots.map((d) => {
            const fill = d.state === "rising" ? styles.dotRising
              : d.state === "unknown" ? styles.dotUnknown
                : d.quiet ? styles.dotQuiet
                  : d.state === "falling" ? styles.dotFalling : styles.dotSteady;
            const tip = `${d.s.name}${d.s.constellation ? ` · ${d.s.constellation}` : ""} · ${fmtInt(d.s.last)} NPC/h (${signed(deltaOf(d.s))})${d.pvp ? ` · ${d.s.ship} ships, ${d.s.pod} pods died` : ""}`;
            return (
              <g key={d.s.id} onClick={() => onSelect(d.s.id)} style={{ cursor: "pointer" }}>
                <title>{tip}</title>
                <circle cx={d.x} cy={d.y} r={d.r.toFixed(1)} className={`${styles.dot} ${styles.dotMap} ${fill}`} />
                {d.pvp ? (
                  <>
                    <circle cx={d.x} cy={d.y} r={(d.r + 3.5).toFixed(1)} className={styles.pvpRing} />
                    <svg x={d.x - 5.5} y={d.y - d.r - 17} width="11" height="11" viewBox="0 0 12 12" className={styles.pvpIcon} aria-hidden="true">
                      <g stroke="currentColor" strokeLinecap="round" fill="none">
                        <path d="M2 2L9 9M10 2L3 9" strokeWidth="1.5" />
                        <path d="M6.4 10.6L10.6 6.4M1.4 6.4L5.6 10.6" strokeWidth="1.3" />
                        <path d="M9 9L11 11M3 9L1 11" strokeWidth="2" />
                      </g>
                    </svg>
                  </>
                ) : null}
                {d.s.id === selectedId ? <circle cx={d.x} cy={d.y} r={(d.r + 3.5).toFixed(1)} className={styles.selRing} /> : null}
              </g>
            );
          })}
          {[...labels].map(([id, l]) => (
            <text
              key={`l${id}`}
              x={l.x}
              y={l.y}
              textAnchor={l.anchor}
              className={`${styles.radarLabel} ${id === selectedId ? styles.radarLabelSel : ""}`}
              pointerEvents="none"
            >{names.get(id)}</text>
          ))}
        </svg>
      </div>
      <div className={styles.sub}>
        <div className={styles.legend}>
          <span className={styles.legendItem}><span className={`${styles.legendDot} ${styles.swRising}`} />Rising</span>
          <span className={styles.legendItem}><span className={`${styles.legendDot} ${styles.swSteady}`} />Steady</span>
          <span className={styles.legendItem}><span className={`${styles.legendDot} ${styles.swFalling}`} />Falling</span>
          <span className={styles.legendItem}><span className={styles.legendDot} style={{ background: "var(--quiet)" }} />Under {fmtInt(minNpc)}/h</span>
          <span className={styles.legendItem}><span className={styles.legendRing} /><PvpIcon /> PvP this hour</span>
        </div>
        <div className={styles.legendNote}>Dot size = NPC kills last hour. Laid out like the Map tab&apos;s region view; gates out of the region aren&apos;t drawn.</div>
      </div>
    </section>
  );
});

// ── 04 Closer look ───────────────────────────────────────────────────────────

/** "24 h average", or "3 h average" while fewer hours have been recorded. */
const avgLabel = (n) => `${n >= 24 ? 24 : n} h average`;

function DayChart({ sys, last, state, W = 372 }) {
  const vals = sys.npc || [];
  const known = vals.filter((v) => v != null);
  if (!known.length) return <div className={styles.empty}>No hourly readings yet.</div>;
  const max = Math.max(1, ...known);
  const mean = known.reduce((a, b) => a + b, 0) / known.length;
  const PAD = 6;
  const TOP = 20; // room above the tallest bar for the average's legend
  const H = 96;
  const IW = W - 2 * PAD;
  const bw = IW / vals.length;
  const end = last ? Date.parse(last) : NaN;
  const label = (i) => (Number.isFinite(end) ? hourLabel(new Date(end - (vals.length - 1 - i) * HOUR_MS).toISOString()) : "");
  const my = H - (mean / max) * (H - TOP);
  const lastV = vals[vals.length - 1];
  return (
    <svg className={styles.chart} viewBox={`0 0 ${W} ${H + 18}`} role="img" aria-label={`NPC kills per hour over the last ${vals.length} hours for ${sys.name}`}>
      <g transform={`translate(${PAD},0)`}>
        <line x1="0" y1={H} x2={IW} y2={H} className={styles.chartAxis} />
        {vals.map((v, i) => {
          const tip = `${label(i)} · ${v == null ? "no reading" : `${fmtInt(v)} NPC kills`}`;
          if (v == null) {
            return <rect key={i} x={i * bw + 1} y={H - 1} width={Math.max(0.5, bw - 2)} height={1} className={styles.barMissing}><title>{tip}</title></rect>;
          }
          const h = Math.max(v > 0 ? 1.5 : 0.6, (v / max) * (H - TOP));
          const cls = i === vals.length - 1 ? (state === "rising" ? styles.barRising : styles.barLast)
            : i === vals.length - 2 ? styles.barPrev : styles.barQuiet;
          return <rect key={i} x={i * bw + 1} y={H - h} width={Math.max(0.5, bw - 2)} height={h} rx="2" className={cls}><title>{tip}</title></rect>;
        })}
        <line x1="0" y1={my} x2={IW} y2={my} className={styles.chartMean} />
        {/* A legend above the bars rather than a label on the line: on the line
            it sat on top of whatever bars the average crossed. */}
        <line x1="0" y1="7" x2="14" y2="7" className={styles.chartMean} />
        <text x="19" y="10" className={styles.chartMeanText}>{avgLabel(known.length)} {fmtInt(mean)}/h</text>
        {lastV != null ? (
          <text x={IW} y={Math.max(10, H - (lastV / max) * (H - TOP) - 4)} textAnchor="end" className={styles.chartValue}>{fmtInt(lastV)}</text>
        ) : null}
        {[0, 6, 12, 18, vals.length - 1].filter((i) => i < vals.length).map((i) => (
          <text key={`t${i}`} x={i * bw + bw / 2} y={H + 13} textAnchor="middle" className={styles.chartText}>{label(i)}</text>
        ))}
      </g>
    </svg>
  );
}

function whyLines(sys, state, prevLabel, mean, hoursKnown) {
  const out = [];
  const d = deltaOf(sys);
  if (state === "rising") {
    const times = mean > 0 ? `, ${(sys.last / mean).toFixed(1)}× the ${avgLabel(hoursKnown)}` : "";
    out.push({ k: "npc", icon: "▲", cls: styles.whyRising, text: `NPC kills up ${fmtInt(d)} on ${prevLabel} (${pctText(sys)})${times}` });
  } else if (state === "falling") {
    out.push({ k: "npc", icon: "▼", text: `NPC kills down ${fmtInt(-d)} on ${prevLabel} — the ratter may have left` });
  } else if (state === "unknown") {
    out.push({ k: "npc", icon: "?", text: `No reading for ${prevLabel}, so no change can be worked out` });
  } else {
    out.push({ k: "npc", icon: "–", text: `Little change on ${prevLabel} (${signed(d)})` });
  }
  if (sys.last != null && sys.last > 0 && sys.last === sys.prev) {
    out.push({ k: "rep", icon: "=", text: `Same count as ${prevLabel} — possibly a repeated EVE value` });
  }
  if ((sys.ship || 0) + (sys.pod || 0) > 0) {
    out.push({ k: "pvp", icon: <PvpIcon />, text: `${plural(sys.ship, "ship")} + ${plural(sys.pod, "pod")} died here this hour` });
  } else if (sys.ship != null) {
    out.push({ k: "pvp", icon: "○", text: "No ships or pods died here this hour" });
  }
  if (sys.traffic != null) {
    const prev = sys.trafficPrev;
    const tail = prev == null ? "" : sys.traffic > prev ? `, up from ${fmtInt(prev)} at ${prevLabel}` : sys.traffic < prev ? `, down from ${fmtInt(prev)} at ${prevLabel}` : `, same as ${prevLabel}`;
    out.push({ k: "tr", icon: "↔", text: `Traffic ${plural(sys.traffic, "jump")}${tail}` });
  }
  return out;
}

const BAND_RANK = { "high-sec": 0, "low-sec": 1, "null-sec": 2 };

/** One system in detail: its 24 hours, why it's flagged, the way there. */
export const TargetPanel = React.memo(function TargetPanel({ data, auth, sens, selectedId, onNavigate, relogin, onView }) {
  const systems = data?.systems || [];
  const sys = systems.find((s) => s.id === selectedId) ?? null;
  if (!sys) {
    return (
      <section className={styles.sec} aria-label="Closer look">
        <SectionHead num="04" title="Closer look" aside="click any row or dot" />
        <div className={styles.empty}>Pick a system in the list or on the {isRegionData(data) ? "map" : "radar"}.</div>
      </section>
    );
  }
  const state = classify(sys, sens);
  const last = data?.hours?.last;
  const prevLabel = last ? hourLabel(new Date(Date.parse(last) - HOUR_MS).toISOString()) : "the hour before";
  const known = (sys.npc || []).filter((v) => v != null);
  const mean = known.length ? known.reduce((a, b) => a + b, 0) / known.length : null;
  const route = routeTo(systems, sys.id);
  const worst = route.reduce((w, s) => {
    const b = secBand(s.sec);
    return b && (w == null || BAND_RANK[b] > BAND_RANK[w]) ? b : w;
  }, null);
  const allSame = route.length > 0 && route.every((s) => secBand(s.sec) === worst);
  const warn = route.filter((s) => s.id !== sys.id && (s.ship || 0) + (s.pod || 0) > 0);
  const inRegion = isRegionData(data);
  // Around a pilot: the nearest holes. In a region: every hole inside it.
  const exits = inRegion ? [] : data?.thera?.exits || [];
  const holes = inRegion ? data?.thera?.holes || [] : [];
  const intel = exits.length > 0 || holes.length > 0;
  const stateLabel = { rising: "Rising", steady: "Steady", falling: "Falling", unknown: "No comparison" }[state];
  const where = placeText(sys);

  return (
    <section className={styles.sec} aria-label="Closer look" id="hunter-target">
      <SectionHead num="04" title="Closer look" aside="click any row or dot" />
      <div className={styles.secBody}>
        <div className={styles.targetHead}>
          <h3 className={styles.targetName}>{sys.name}</h3>
          <Sec sec={sys.sec} />
          <span className={styles.stateChip}><Swatch state={state} />{stateLabel}</span>
        </div>
        <div className={styles.targetMeta}>
          {where.charAt(0).toUpperCase() + where.slice(1)} · {sys.region} · {holderLabel(sys, !!data?.sovRefreshedAt)}
        </div>
      </div>

      <div className={styles.sub}>
        <div className={styles.subHead}>Activity <span className={styles.subNote}>NPC kills per hour, EVE time</span></div>
        <div className={styles.stats}>
          <div className={styles.stat}>
            <span className={styles.statLabel}>Last hour</span>
            <span className={styles.statValue}>{fmtInt(sys.last)}</span>
          </div>
          <div className={styles.stat}>
            <span className={styles.statLabel}>vs {prevLabel}</span>
            <span className={styles.statValue}>{signed(deltaOf(sys))}</span>
            <span className={styles.statUnit}>{pctText(sys)}</span>
          </div>
          <div className={styles.stat}>
            <span className={styles.statLabel}>{avgLabel(known.length)}</span>
            <span className={styles.statValue}>{fmtInt(mean)}</span>
            <span className={styles.statUnit}>/h</span>
          </div>
        </div>
        <DayChart sys={sys} last={last} state={state} />
      </div>

      <div className={styles.sub}>
        <div className={styles.subHead}>Why it&apos;s {state === "rising" ? "flagged" : "listed"}</div>
        <ul className={styles.why}>
          {whyLines(sys, state, prevLabel, mean, known.length).map((w) => (
            <li key={w.k} className={styles.whyItem}>
              <span className={`${styles.whyIcon} ${w.cls ?? ""}`} aria-hidden="true">{w.icon}</span>
              <span>{w.text}</span>
            </li>
          ))}
        </ul>
      </div>

      {sys.jumps > 0 ? (
        <div className={styles.sub}>
          <div className={styles.subHead}>
            Route &amp; risk
            <span className={styles.subNote}>
              {plural(route.length - 1, "jump")}{worst ? ` · ${allSame ? `all ${worst}` : `through ${worst}`}` : ""}
            </span>
          </div>
          <div className={styles.route}>
            {route.map((s) => {
              const kill = s.id !== sys.id && (s.ship || 0) + (s.pod || 0) > 0;
              return (
                <div key={s.id} className={styles.hop} title={`${s.name} ${fmtSec(s.sec)}`}>
                  <span className={styles.hopKill}>{kill ? <PvpIcon /> : null}</span>
                  <span className={`${styles.hopSq} ${s.jumps === 0 ? styles.hopYou : s.id === sys.id && state === "rising" ? styles.hopRising : ""}`} />
                  <span className={`${styles.hopName} ${s.id === sys.id ? styles.hopDest : ""}`}>{s.name}</span>
                  <Sec sec={s.sec} className={styles.hopSec} />
                </div>
              );
            })}
          </div>
          {warn.map((s) => (
            <div key={s.id} className={styles.routeNote}>
              <PvpIcon />
              <span>{plural(s.ship, "ship")} + {plural(s.pod, "pod")} died in <b>{s.name}</b> this hour</span>
            </div>
          ))}
          <div className={styles.routeMore} style={{ marginTop: 8, marginBottom: 0 }}>
            Shortest route by gates. Your client may pick another if your autopilot avoids systems.
          </div>
        </div>
      ) : null}

      <div className={`${styles.sub} ${intel ? "" : styles.subHud}`}>
        <div className={styles.subHead}>Act</div>
        <div className={styles.actRow}>
          {/* Not for the system you're in; a region view has no "you", so every system gets it. */}
          {sys.jumps !== 0 ? <SetDestination auth={auth} systemId={sys.id} name={sys.name} relogin={relogin} /> : null}
        </div>
        <div className={styles.links}>
          {onView ? (
            inRegion
              ? <button type="button" className={styles.link} onClick={() => onView("near", { sys: sys.name, sel: sys.id })} title="Switch to Near me, centered on this system">Hunt around {sys.name} ↗</button>
              : <button type="button" className={styles.link} onClick={() => onView("region", { region: sys.region, sel: sys.id })} title="Switch to Whole region">All of {sys.region} ↗</button>
          ) : null}
          <button type="button" className={styles.link} onClick={() => onNavigate?.("pvp", { sys: sys.name, ksys: sys.id })}>killboard in Fights ↗</button>
          <a className={styles.link} href={dotlanUrl(sys.name)} target="_blank" rel="noreferrer">Dotlan ↗</a>
          <a className={styles.link} href={zkillUrl(sys.id)} target="_blank" rel="noreferrer">zKill ↗</a>
        </div>
      </div>

      {intel ? (
        <div className={`${styles.sub} ${styles.subHud}`}>
          <div className={styles.subHead}>Intel <span className={styles.subNote}>EVE-Scout</span></div>
          <div className={styles.intel}>
            {exits.map((x) => (
              <span key={`${x.hub}-${x.systemId}`}>
                Nearest {x.hub} hole: <b>{x.systemName}</b>{x.region ? ` (${x.region})` : ""} · {plural(x.jumps, "jump")} from you
              </span>
            ))}
            {holes.map((x) => (
              <span key={`${x.hub}-${x.systemId}`}>
                {x.hub} hole in <b>{x.systemName}</b>{x.systemId === sys.id ? " — this system" : ""}{x.shipSize ? ` · ${x.shipSize} ships` : ""}
              </span>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
});

// ── 05 Fights nearby ─────────────────────────────────────────────────────────

export const HostileActivity = React.memo(function HostileActivity({ data, selectedId, onSelect, onNavigate }) {
  const rows = hostileRows(data?.systems || [], selectedId);
  const area = areaOf(data);
  const inRegion = area.kind === "region";
  const target = (data?.systems || []).find((s) => s.id === selectedId);
  const last = data?.hours?.last;
  const prevLabel = last ? hourLabel(new Date(Date.parse(last) - HOUR_MS).toISOString()) : null;
  return (
    <section className={styles.sec} aria-label="Fights nearby">
      <SectionHead
        num="05"
        title="Fights nearby"
        meta={`died ${area.phrase} this hour`}
        aside={inRegion ? (
          <button type="button" className={styles.link} onClick={() => onNavigate?.("map", { reg: area.name, ov: "kills" })}>kills on the Map ↗</button>
        ) : data?.home ? (
          <button type="button" className={styles.link} onClick={() => onNavigate?.("pvp", { sys: data.home.name })}>killmails: Fights ↗</button>
        ) : null}
      />
      {!data?.hours?.last ? (
        <div className={styles.empty}>No reading of ships or pods lost yet — it arrives with EVE&apos;s first hourly kill count.</div>
      ) : rows.length ? (
        <table className={`uiTable ${styles.hostile} scrollTable`}>
          <thead>
            <tr>
              <th scope="col">System</th>
              <th scope="col">{inRegion ? "Constellation" : "Jumps"}</th>
              <th scope="col"><PvpIcon /> Died this hour</th>
              <th scope="col">Traffic</th>
              {inRegion ? null : <th scope="col">Route</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={styles.row} onClick={() => onSelect(r.id)} onKeyDown={(e) => rowKeyDown(e, onSelect, r.id)} tabIndex={0}>
                <td><span className={styles.sys}>{r.name}</span>{r.jumps === 0 ? <span className={styles.you}>YOU</span> : null}</td>
                <td>{inRegion ? r.constellation ?? "—" : r.jumps}</td>
                <td><span className={styles.died}><PvpIcon />{plural(r.ship, "ship")} · {plural(r.pod, "pod")}</span></td>
                <td>{fmtInt(r.traffic)}{r.trafficPrev != null && prevLabel ? <span className={styles.faint}> · {fmtInt(r.trafficPrev)} at {prevLabel}</span> : null}</td>
                {inRegion ? null : (
                  <td>
                    {r.onRoute && target
                      ? <span className={styles.onRoute}>on your route to {target.name}</span>
                      : r.id === selectedId ? <span className={styles.onRoute}>your target</span>
                        : <span className={styles.none}>not on route</span>}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className={styles.empty}>No ships or pods died {area.phrase} this hour.</div>
      )}
    </section>
  );
});

// ── Welcome ──────────────────────────────────────────────────────────────────

export function Welcome({ onTrack, guest }) {
  return (
    <section className={styles.sec} aria-label="Getting started">
      <SectionHead num="00" title="Where are you?" />
      <div className={`${styles.secBody} ${styles.welcome}`}>
        <p>This page finds systems near you where NPC kills just went up — someone ratting — from the hourly counts EVE publishes.</p>
        <p>
          Press <b>📍 Track me</b> to follow your pilot as you jump{guest ? " (EVE will ask for two permissions first)" : ""}, or type a system above.
        </p>
        <div className={styles.actRow}>
          <button type="button" className={styles.solidBtn} onClick={onTrack}>📍 Track me</button>
        </div>
      </div>
    </section>
  );
}

export function RegionWelcome({ regions, onRegion, error = null, onRetry }) {
  return (
    <section className={styles.sec} aria-label="Pick a region">
      <SectionHead num="00" title="Which region?" />
      <div className={`${styles.secBody} ${styles.welcome}`}>
        <p>Every system in one region at once — where NPC kills just went up, and where ships died this hour — with no tracking and no jump limit.</p>
        {error && !regions?.length ? (
          <div className={`${styles.notice} ${styles.noticeErr}`} role="status">
            Couldn&apos;t load the list of regions ({error}).{" "}
            {onRetry ? <button type="button" className={styles.link} onClick={onRetry}>↻ Try again</button> : null}
          </div>
        ) : null}
        <div className={styles.actRow}>
          <RegionSelect value="" regions={regions} onChange={onRegion} />
        </div>
        <p>Or switch to <b>📍 Near me</b> above to follow your pilot as you jump.</p>
      </div>
    </section>
  );
}

// ── The page ─────────────────────────────────────────────────────────────────

export default function HunterToolkit({ auth, onNavigate }) {
  const member = !!auth?.isCorpMember;
  const narrow = useMediaQuery(NARROW_QUERY);
  const nowMs = useNow(30_000);

  // A link that names a system other than the one this browser last looked at
  // is somebody showing you a place: show it, rather than jumping straight back
  // to your own pilot. "Follow me" ends that, for this visit only. A link
  // naming a region (or `view=region`) opens the region view; with neither,
  // the view this browser used last, and the region view the first time — on
  // the region chosen last, else the one Near me last hunted in.
  const [initial] = useState(() => {
    const urlSys = readUrlParam("sys");
    const urlReg = readUrlParam("reg");
    const lastHome = readPref("home", null);
    return {
      view: initialView({ view: readUrlParam("view"), reg: urlReg, sys: urlSys, saved: readPref("view", null) }),
      region: initialRegion({ reg: urlReg, savedRegion: readPref("region", ""), savedHome: lastHome }),
      sys: urlSys || lastHome || "",
      pinned: !!urlSys && urlSys.toLowerCase() !== String(lastHome || "").toLowerCase(),
      radius: clampRadius(readUrlParam("r") ?? readPref("radius", DEFAULT_RADIUS)),
      sel: parseInt(readUrlParam("sel") ?? "", 10),
    };
  });
  const [view, setViewState] = useState(initial.view);
  const [regionName, setRegionName] = useState(initial.region.name);
  // A region guessed from Near me's last system (nobody picked it) yields to
  // the system on screen when the pilot switches views.
  const [regionGuessed, setRegionGuessed] = useState(initial.region.guessed);
  const [manualSys, setManualSys] = useState(initial.sys);
  const [typed, setTyped] = useState(initial.sys);
  const [pinned, setPinned] = useState(initial.pinned);
  const [radius, setRadiusState] = useState(initial.radius);
  const [minNpc, setMinNpcState] = useState(() => clampMinNpc(readPref("minNpc", DEFAULT_MIN_NPC)));
  const [sens, setSensState] = useState(() => normalizeSensitivity(readPref("sens", null)));
  const [risingOnly, setRisingOnlyState] = useState(() => readPref("risingOnly", false) === true);
  const [hidePvp, setHidePvpState] = useState(() => readPref("hidePvp", false) === true);
  const [selected, setSelected] = useState(Number.isFinite(initial.sel) ? initial.sel : null);
  const [suggestions, setSuggestions] = useState([]);
  const inRegionView = view === "region";

  // The region view needs no location: the poll stops while it is open (the
  // pilot's on/off choice is kept for when they come back to Near me).
  const tracking = useLocationTracking(auth, {
    enabled: !inRegionView,
    storageKey: HUNTER_TRACKING_KEY,
    tier: member ? "member" : "hunter",
    returnTab: "hunter",
  });
  const following = !inRegionView && tracking.enabled && !pinned && !tracking.needsScope;
  const regionList = useHunterRegions(auth, inRegionView);
  const regions = regionList.regions;

  // Following: wait for the pilot's own location rather than showing the
  // remembered system under "Tracking" — that would be a claim about where
  // they are that nothing has read. Only once EVE has failed to answer does
  // the page fall back to the last system it showed (and says so).
  const home = useMemo(() => {
    if (following) {
      if (tracking.systemId) return { sysId: tracking.systemId };
      return tracking.failing && manualSys ? { sys: manualSys } : null;
    }
    return manualSys ? { sys: manualSys } : null;
  }, [following, tracking.systemId, tracking.failing, manualSys]);
  const target = useMemo(
    () => (inRegionView ? (regionName ? { region: regionName } : null) : home),
    [inRegionView, regionName, home],
  );

  // Refresh in a background tab while alerts are on (set from the alerts hook
  // below, read by the data hook when a refresh comes due).
  const keepAliveHiddenRef = useRef(false);
  const read = useHunterData(auth, target, radius, {
    settleMs: following ? 1500 : 0, keepAliveHiddenRef,
  });
  const { error, status, loading, refreshing } = read;
  // The hook keeps its last answer on screen during a re-read; across a view
  // switch that answer is the other view's, so it isn't shown at all.
  const data = read.data && isRegionData(read.data) === inRegionView ? read.data : null;
  const waiting = !data && (loading || (refreshing && !!target));
  // A region the endpoint doesn't know (a stale or hand-typed `reg`, a
  // wormhole system): say so, and offer the picker rather than a dead end.
  const regionUnknown = inRegionView && status === 404 && !data;

  const systems = useMemo(() => data?.systems || [], [data]);
  const rising = useMemo(
    () => systems
      .filter((s) => classify(s, sens) === "rising")
      .map((s) => ({ id: s.id, name: s.name, delta: deltaOf(s), jumps: s.jumps, where: placeShort(s) })),
    [systems, sens],
  );
  // What the reading is of: a jump, a new radius, a new region or a new
  // sensitivity re-arms the alerts instead of ringing for risers that are only
  // new to the pilot.
  const alertContext = data?.region
    ? `region:${data.region.id}|${sens}`
    : data?.home ? `${data.home.id}|${data.radius}|${sens}` : null;
  const alerts = useHunterAlerts({
    hour: data?.hours?.last ?? null, rising, context: alertContext,
    area: data?.region ? `in ${data.region.name}` : "near you",
  });
  keepAliveHiddenRef.current = alerts.mode !== "off";

  // The "Log in again" a ⌖ offers when the session lacks the waypoint scope:
  // a paid guest is asked for the two Hunter scopes, never the member set.
  const relogin = useMemo(() => ({ tier: member ? "member" : "hunter", returnTab: "hunter" }), [member]);

  // Selection: the pilot's pick while it is in range, else the system a region
  // link named, else the top riser, else the busiest — so the Closer look panel
  // always has something useful in it.
  const selectedId = useMemo(() => {
    if (selected != null && systems.some((s) => s.id === selected)) return selected;
    if (data?.focusSystemId != null && systems.some((s) => s.id === data.focusSystemId)) return data.focusSystemId;
    const s = situation(systems, sens);
    return s.top?.id ?? s.busiest?.id ?? systems[0]?.id ?? null;
  }, [selected, systems, sens, data]);

  // Keep the URL shareable and remember the last home / region (see `initial`).
  useEffect(() => {
    const has = (id) => id != null && systems.some((s) => s.id === id);
    // A region link that named a system keeps naming it once the URL says
    // the region instead.
    const sel = has(selected) ? selected : has(data?.focusSystemId) ? data.focusSystemId : null;
    if (data?.region) {
      writeUrlParams({ view: "region", reg: data.region.name, sys: null, r: null, sel });
      writePref("region", data.region.name);
      return;
    }
    if (!data?.home) return;
    writeUrlParams({ view: null, reg: null, sys: data.home.name, r: radius === DEFAULT_RADIUS ? null : radius, sel });
    // A wormhole or gateless home (`reason`) isn't kept: it has no region for
    // the region view to open on, and nothing to hunt around next visit.
    if (!pinned && !data.reason) writePref("home", data.home.name);
  }, [data, radius, selected, systems, pinned]);

  // The view on screen is the one this browser used last — however it was
  // chosen. A Near me link followed by EVE's consent screen comes back to a
  // bare ?tab=hunter, which must reopen Near me, not the default.
  useEffect(() => { writePref("view", view); }, [view]);

  // While following, the box shows where you are.
  useEffect(() => {
    if (following && data?.home?.name) setTyped(data.home.name);
  }, [following, data?.home?.name]);

  // Type-ahead over the bundled system list (no upstream call).
  useEffect(() => {
    const q = typed.trim();
    if (inRegionView || q.length < 2 || q === data?.home?.name) { setSuggestions([]); return undefined; }
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const token = await auth.getAccessToken();
        const res = await fetch(`/api/pvp/systems?q=${encodeURIComponent(q)}`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (!res.ok) return;
        const body = await res.json();
        if (!cancelled) setSuggestions((body.systems || []).map((s) => s.name));
      } catch { /* type-ahead is best-effort */ }
    }, 250);
    return () => { cancelled = true; clearTimeout(t); };
  }, [typed, auth, data?.home?.name, inRegionView]);

  const onSelect = useCallback((id) => {
    setSelected(id);
    if (narrow) {
      // On a phone the Closer look panel sits under the list; take the pilot to it.
      requestAnimationFrame(() => document.getElementById("hunter-target")?.scrollIntoView({ behavior: "smooth", block: "start" }));
    }
  }, [narrow]);

  const submitSystem = useCallback((value) => {
    const v = String(value || "").trim();
    if (!v) return;
    if (tracking.enabled) tracking.setEnabled(false);
    setPinned(false);
    setManualSys(v);
    setSelected(null);
  }, [tracking]);

  const chooseRegion = useCallback((name) => {
    setRegionName(name);
    setRegionGuessed(false);
    setSelected(null);
  }, []);

  // Between the two views. The region view opens on the region asked for,
  // else the one chosen before, else the region of the system on screen (which
  // also beats a region only guessed from last visit's system); Near me opens
  // on the system asked for (shown, not followed — like a link), else where it
  // was.
  const switchView = useCallback((next, opts = {}) => {
    const v = normalizeView(next);
    if (v === "region") {
      const onScreen = data && !data.reason && !isRegionData(data) ? data.home?.region ?? null : null;
      const r = regionForSwitch({ asked: opts.region || null, current: regionName, guessed: regionGuessed, onScreen });
      setRegionName(r.name);
      setRegionGuessed(r.guessed);
    } else if (opts.sys) {
      setManualSys(opts.sys);
      setTyped(opts.sys);
      setPinned(tracking.enabled);
    }
    if (opts.sel !== undefined) setSelected(opts.sel);
    setViewState(v);
    // Said in the URL straight away, so a reload before the new view's data
    // lands opens the same view (the effect below fills in the rest). Near me
    // has to say so: with no `view`, a link opens the default region view.
    writeUrlParams(v === "region" ? { view: "region" } : { view: "near", reg: null });
  }, [regionName, regionGuessed, data, tracking.enabled]);

  const setRadius = (r) => { setRadiusState(r); writePref("radius", r); };
  const setMinNpc = (n) => { setMinNpcState(n); writePref("minNpc", n); };
  const setSens = (k) => { setSensState(k); writePref("sens", k); };
  const setRisingOnly = (v) => { setRisingOnlyState(v); writePref("risingOnly", v); };
  const setHidePvp = (v) => { setHidePvpState(v); writePref("hidePvp", v); };
  const startTracking = () => { setPinned(false); tracking.setEnabled(true); };

  const shownHome = data?.home ?? null;
  const hasRadius = !!data && !data.reason && systems.length > 0;

  const statusBar = (
    <StatusBar
      tracking={tracking}
      following={following}
      pinned={pinned}
      onFollow={() => setPinned(false)}
      // Only the system EVE says the pilot is in: the reading on screen is
      // still the previous one for the moment after a jump.
      home={following && shownHome && shownHome.id === tracking.systemId ? shownHome : null}
      typed={typed}
      onTyped={setTyped}
      onSubmitSystem={submitSystem}
      suggestions={suggestions}
      radius={radius}
      onRadius={setRadius}
      minNpc={minNpc}
      onMinNpc={setMinNpc}
      sens={sens}
      onSens={setSens}
      risingOnly={risingOnly}
      onRisingOnly={setRisingOnly}
      hidePvp={hidePvp}
      onHidePvp={setHidePvp}
      alertMode={alerts.mode}
      onAlertMode={alerts.setMode}
      soundBlocked={alerts.soundBlocked}
      hours={data?.hours}
      nowMs={nowMs}
      view={view}
      regionName={regionUnknown ? "" : data?.region?.name ?? regionName}
      regions={regions}
      onRegion={chooseRegion}
      regionInfo={data?.region ?? null}
    />
  );

  const targets = <TargetsTable data={data} auth={auth} sens={sens} minNpc={minNpc} risingOnly={risingOnly} hidePvp={hidePvp} selectedId={selectedId} onSelect={onSelect} narrow={narrow} relogin={relogin} />;
  const targetPanel = <TargetPanel data={data} auth={auth} sens={sens} selectedId={selectedId} onNavigate={onNavigate} relogin={relogin} onView={switchView} />;
  const hostile = <HostileActivity data={data} selectedId={selectedId} onSelect={onSelect} onNavigate={onNavigate} />;
  const picture = inRegionView
    ? <RegionMap data={data} sens={sens} minNpc={minNpc} selectedId={selectedId} onSelect={onSelect} />
    : <Radar data={data} sens={sens} minNpc={minNpc} selectedId={selectedId} onSelect={onSelect} />;
  const consentAsked = !inRegionView && tracking.enabled && tracking.needsScope;

  return (
    <div className={styles.page}>
      <PageActions><ViewSwitch view={view} onView={switchView} /></PageActions>
      <p className={styles.pageNote}>
        {inRegionView ? "NPC kills rising across a region, hour by hour · EVE time" : "NPC kills rising near you, hour by hour · EVE time"}
      </p>

      {statusBar}

      {consentAsked ? (
        <TrackConsent guest={!member} scopeTier={auth?.scopeTier} onContinue={tracking.reauthorize} onCancel={() => tracking.setEnabled(false)} />
      ) : null}

      <HourNotice
        data={data}
        error={error}
        status={status}
        tracking={tracking}
        following={following}
        alertBlocked={alerts.blocked}
        nowMs={nowMs}
      />

      {inRegionView ? (
        !regionName || regionUnknown
          ? <RegionWelcome regions={regions} onRegion={chooseRegion} error={regionList.error} onRetry={regionList.retry} />
          : null
      ) : !home && !data && !consentAsked ? (
        tracking.enabled && !tracking.needsScope
          ? <div className={styles.notice}>📍 Finding your pilot…</div>
          : <Welcome onTrack={startTracking} guest={!member} />
      ) : null}

      {waiting ? <SkeletonRows rows={8} label={inRegionView ? "Loading the region" : "Loading nearby systems"} /> : null}

      {hasRadius ? (
        <div className={`${styles.body} ${refreshing ? styles.refreshing : ""}`} aria-busy={refreshing || undefined}>
            <Situation data={data} sens={sens} narrow={narrow} />
            {narrow ? (
              <>
                {targets}
                {targetPanel}
                {hostile}
              </>
            ) : (
              <div className={styles.cols}>
                <div className={styles.colL}>
                  {targets}
                  {hostile}
                </div>
                <div className={styles.colR}>
                  {picture}
                  {targetPanel}
                </div>
              </div>
            )}
        </div>
      ) : null}
    </div>
  );
}
