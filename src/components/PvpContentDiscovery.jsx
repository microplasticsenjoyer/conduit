import React, { useState, useEffect, useCallback, useRef, useMemo } from "react";
import styles from "./PvpContentDiscovery.module.css";
import { fmtIsk, timeAgo } from "../lib/format.js";
import SkeletonRows from "./SkeletonRows.jsx";
import SortTh from "./SortTh.jsx";
import { mergeRecent, pendingSet } from "./pvpNearby.js";

// Ship-class buckets, in display order. Mirrors functions/api/pvp/_shipClasses.js
// CLASSES. Drives the drill-down's class toggles.
const CLASS_ORDER = [
  "Frigate", "Destroyer", "Cruiser", "Battlecruiser", "Battleship",
  "Capital", "Supercapital", "Industrial", "Capsule", "Shuttle", "Other",
];
const CAPITAL_CLASSES = ["Capital", "Supercapital"];

const STORAGE_HOME = "conduit:pvp:home";
const STORAGE_RADIUS = "conduit:pvp:radius";
const STORAGE_WINDOW = "conduit:pvp:window";
const STORAGE_CAPS = "conduit:pvp:caps";
const STORAGE_QUIET = "conduit:pvp:quiet";
const STORAGE_SEC = "conduit:pvp:sec";
const STORAGE_MIN = "conduit:pvp:min";
const STORAGE_REGION = "conduit:pvp:region";

// Short labels for the nearby-list composition tag.
const CLASS_SHORT = {
  Frigate: "Frigates", Destroyer: "Destroyers", Cruiser: "Cruisers",
  Battlecruiser: "Battlecruisers", Battleship: "Battleships",
  Industrial: "Industrials", Shuttle: "Shuttles", Other: "Mixed",
};

// Time windows for the zKill-derived columns (ISK, solo/gang) + the killboard.
// Values (seconds) mirror ALLOWED_WINDOWS in functions/api/pvp/_zkill.js.
const WINDOW_OPTIONS = [
  { v: 3600, label: "1 hour" },
  { v: 14400, label: "4 hours" },
  { v: 43200, label: "12 hours" },
  { v: 86400, label: "24 hours" },
  { v: 604800, label: "7 days" },
];
const DEFAULT_WINDOW = 3600;
function windowLabel(sec) {
  return WINDOW_OPTIONS.find((o) => o.v === sec)?.label ?? `${sec}s`;
}

function readStored(key, fallback) {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}
function writeStored(key, value) {
  try { localStorage.setItem(key, String(value ?? "")); } catch {}
}

// A scan + its filters are sharable via the URL: a query param wins over the
// stored value so a pasted link reproduces someone else's view, otherwise we
// fall back to what the browser last used.
function initParam(urlKey, storeKey, fallback) {
  try {
    const u = new URLSearchParams(window.location.search).get(urlKey);
    if (u != null) return u;
  } catch {}
  return readStored(storeKey, fallback);
}
function setOrDel(params, key, value) {
  if (value == null || value === "") params.delete(key);
  else params.set(key, value);
}

// Derive the compact "what's dying here" tag from a system's cached recent
// summary. Capitals/supers always win; otherwise the dominant sampled hull
// class (with a "+mix" hint when it isn't a clear majority). Returns null when
// there's nothing to show. `title` carries the full sampled distribution.
function compTag(recent) {
  if (!recent) return null;
  if (recent.superKills > 0) return { text: "⚡ Supers", cap: true, title: `${recent.superKills} supercapital kill(s)` };
  if (recent.capKills > 0) return { text: "⚡ Caps", cap: true, title: `${recent.capKills} capital kill(s)` };
  const c = recent.composition;
  if (!c || !c.sampled) return null;
  const entries = Object.entries(c).filter(([k]) => k !== "sampled" && k !== "Capsule");
  const total = entries.reduce((s, [, v]) => s + v, 0);
  if (!total) return null;
  entries.sort((a, b) => b[1] - a[1]);
  const [topClass, topCount] = entries[0];
  const short = CLASS_SHORT[topClass] || topClass;
  const title = entries.map(([k, v]) => `${k} ${v}`).join(" · ") + ` (sampled ${c.sampled})`;
  return { text: topCount / total >= 0.6 ? short : `${short} +mix`, cap: false, title };
}

// EVE security classes: high >= 0.5, low 0.1–0.4, null <= 0.0. Used for the
// Security filter band (not for coloring — see secColor).
function secClass(sec) {
  if (sec >= 0.5) return "high";
  if (sec >= 0.1) return "low";
  return "null";
}

// In-game security-status colors, keyed by the displayed (rounded-to-0.1)
// value, so the table matches what a pilot sees in the client: 1.0 teal →
// 0.5 yellow → 0.4 orange → 0.1 red, anything ≤ 0.0 deep red. (The old
// 3-bucket coloring tinted all of 0.1–0.4 blue, making 0.4 look like high-sec.)
const SEC_COLORS = {
  "1.0": "#2fefef", "0.9": "#48f0c0", "0.8": "#00ef47", "0.7": "#00f000",
  "0.6": "#8fef2f", "0.5": "#efef00", "0.4": "#d77700", "0.3": "#f06000",
  "0.2": "#f04800", "0.1": "#d73000", "0.0": "#f00000",
};
function secColor(sec) {
  if (!(sec > 0)) return SEC_COLORS["0.0"]; // null-sec (incl. negative) → deep red
  const key = (Math.round(sec * 10) / 10).toFixed(1);
  return SEC_COLORS[key] ?? SEC_COLORS["0.0"];
}

// Short faction tags for the FW warzone badge in the nearby list.
const FACTION_SHORT = {
  500001: "CAL", 500002: "MIN", 500003: "AMA", 500004: "GAL",
  500010: "GURISTAS", 500011: "ANGELS",
};

// Compact warzone badge for a scanned system, from the Warzone tab's cached
// FW status (s.fw — absent when the system isn't in a warzone or the cache is
// cold). Insurgency corruption beats contested beats plain FW.
function fwBadge(fw) {
  if (!fw) return null;
  if (fw.corruptionState > 0) {
    return {
      text: `☠ C${fw.corruptionState}`,
      cls: "fwInsurgency",
      title: `${FACTION_SHORT[fw.pirateFactionId] || "Pirate"} insurgency — corruption stage ${fw.corruptionState}/5${fw.suppressionState > 0 ? `, suppression stage ${fw.suppressionState}/5` : ""}`,
    };
  }
  const occ = FACTION_SHORT[fw.occupierFactionId] || "FW";
  if (fw.contested === "Contested") {
    return {
      text: `FW·${occ} ${Math.round((fw.contestedAmount || 0) * 100)}%`,
      cls: "fwContested",
      title: `Faction warfare — ${occ} held, ${((fw.contestedAmount || 0) * 100).toFixed(1)}% contested`,
    };
  }
  return { text: `FW·${occ}`, cls: "fwQuiet", title: `Faction warfare — ${occ} held, uncontested` };
}

export default function PvpContentDiscovery({ auth }) {
  const [input, setInput] = useState(() => initParam("sys", STORAGE_HOME, ""));
  const [radius, setRadius] = useState(() => parseInt(initParam("r", STORAGE_RADIUS, "5"), 10) || 5);
  const [timeWindow, setTimeWindow] = useState(() => parseInt(initParam("w", STORAGE_WINDOW, String(DEFAULT_WINDOW)), 10) || DEFAULT_WINDOW);

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);   // phase one — the table itself
  const [enriching, setEnriching] = useState(false); // phase two — the zKill columns
  const [error, setError] = useState(null);

  const [hideQuiet, setHideQuiet] = useState(() => initParam("quiet", STORAGE_QUIET, "0") === "1");
  const [capsOnly, setCapsOnly] = useState(() => initParam("caps", STORAGE_CAPS, "0") === "1");
  const [secBand, setSecBand] = useState(() => initParam("sec", STORAGE_SEC, "all")); // all | high | low | null
  const [minKills, setMinKills] = useState(() => { const m = initParam("min", STORAGE_MIN, ""); return m === "0" ? "" : m; }); // empty = no floor
  const [region, setRegion] = useState(() => initParam("reg", STORAGE_REGION, "all"));
  const [suggestions, setSuggestions] = useState([]);

  const [sort, setSort] = useState({ key: "shipKills", dir: "desc" });

  // Drill-down state.
  const [selected, setSelected] = useState(null); // { id, name }
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(null);
  const [classFilter, setClassFilter] = useState(() => new Set(CLASS_ORDER));

  const abortRef = useRef(null);
  // ?ksys=<systemId> deep-links an open killboard drill-down; captured once at
  // mount and consumed after the first scan restores.
  const pendingKsysRef = useRef(new URLSearchParams(window.location.search).get("ksys"));

  // A scan runs in two phases against /api/pvp/nearby. Phase one (`enrich=0`)
  // makes no upstream calls and paints the table; phase two (`enrich=1`) is the
  // zKill fan-out that used to hold the whole thing up for 10+ seconds, and its
  // results are merged into the rows already on screen. Both share one
  // AbortController, so a re-scan, a window change or unmount cancels either.
  const search = useCallback(async (name, rad, win) => {
    const q = (name ?? "").trim();
    if (!q) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    // A phase that lost the race must not write state over a newer scan — and
    // the signal check covers unmount, where nothing replaces abortRef.
    const current = () => abortRef.current === ctrl && !ctrl.signal.aborted;
    setLoading(true);
    setEnriching(false);
    setError(null);
    setSelected(null);
    setDetail(null);
    setSuggestions([]);

    const base = `/api/pvp/nearby?sys=${encodeURIComponent(q)}&radius=${rad}&window=${win}`;
    let token;
    let body;
    try {
      token = await auth.getAccessToken();
      const res = await fetch(`${base}&enrich=0`, {
        headers: { Authorization: `Bearer ${token}` }, signal: ctrl.signal,
      });
      body = await res.json();
      if (!res.ok) throw new Error(body.error || "Lookup failed");
      setData(body);
      writeStored(STORAGE_HOME, body.home?.name ?? q);
      writeStored(STORAGE_RADIUS, rad);
      writeStored(STORAGE_WINDOW, win);
      // The URL (sys + radius + window + filters) is kept in sync by an effect.
    } catch (err) {
      if (err.name !== "AbortError") setError(err.message);
      if (current()) setLoading(false);
      return;
    }
    if (current()) setLoading(false);
    if (!body.enrichPending || !current()) return;

    setEnriching(true);
    try {
      const res = await fetch(`${base}&enrich=1`, {
        headers: { Authorization: `Bearer ${token}` }, signal: ctrl.signal,
      });
      const enriched = await res.json();
      if (!res.ok) throw new Error(enriched.error || "Enrichment failed");
      if (current()) setData((prev) => mergeRecent(prev, enriched));
    } catch (err) {
      // A failed phase two leaves phase one's table standing, so it belongs in
      // the "some recent data unavailable" note rather than the error banner —
      // the banner would replace results the user can still act on.
      if (err.name !== "AbortError" && current()) {
        setData((prev) => (prev ? { ...prev, partial: true } : prev));
      }
    }
    if (current()) setEnriching(false);
  }, [auth]);

  // On mount: prefer ?sys= URL param, else the stored home system.
  useEffect(() => {
    const urlSys = new URLSearchParams(window.location.search).get("sys");
    const initial = urlSys || readStored(STORAGE_HOME, "");
    if (initial) {
      setInput(initial);
      search(initial, radius, timeWindow);
    }
    return () => abortRef.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openSystem = useCallback(async (sys) => {
    setSelected(sys);
    setDetail(null);
    setDetailError(null);
    setDetailLoading(true);
    setClassFilter(new Set(CLASS_ORDER));
    try {
      const token = await auth.getAccessToken();
      const res = await fetch(`/api/pvp/system?sysId=${sys.id}&window=${timeWindow}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Failed to load system");
      setDetail(body);
    } catch (err) {
      setDetailError(err.message);
    } finally {
      setDetailLoading(false);
    }
  }, [auth, timeWindow]);

  const onSubmit = (e) => {
    e.preventDefault();
    search(input, radius, timeWindow);
  };

  // Changing the time window re-scans immediately when results are on screen,
  // so the zKill-derived columns refresh without a second click.
  const changeWindow = (win) => {
    setTimeWindow(win);
    writeStored(STORAGE_WINDOW, win);
    if (data) search(data.home?.name || input, radius, win);
  };

  // Debounced type-ahead for the home-system box. Hits the bundled-SDE lookup
  // endpoint (no external calls) and feeds a <datalist>.
  useEffect(() => {
    const q = input.trim();
    if (q.length < 2) { setSuggestions([]); return; }
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const token = await auth.getAccessToken();
        const res = await fetch(`/api/pvp/systems?q=${encodeURIComponent(q)}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) return;
        const body = await res.json();
        if (!cancelled) setSuggestions((body.systems || []).map((s) => s.name));
      } catch { /* type-ahead is best-effort */ }
    }, 250);
    return () => { cancelled = true; clearTimeout(t); };
  }, [input, auth]);

  // Restore a deep-linked drill-down once the initial scan lands. The system
  // may sit outside the scan radius — /api/pvp/system accepts any known id, so
  // fall back to a name-less stub and let the response fill the title in.
  useEffect(() => {
    if (!data || !pendingKsysRef.current) return;
    const id = parseInt(pendingKsysRef.current, 10);
    pendingKsysRef.current = null;
    if (!Number.isFinite(id)) return;
    const sys = data.systems.find((s) => s.id === id);
    openSystem(sys ? { id: sys.id, name: sys.name } : { id, name: "" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  // Distinct regions present in the current scan, for the region filter.
  const regionOptions = useMemo(() => {
    if (!data?.systems) return [];
    return [...new Set(data.systems.map((s) => s.regionName))].sort();
  }, [data]);

  // Persist the scan + filters to localStorage and reflect them in the URL, so
  // the view is both sticky across reloads and shareable as a link. Only runs
  // once a scan exists (so we never clobber the URL before the first SCAN).
  useEffect(() => {
    if (!data) return;
    writeStored(STORAGE_CAPS, capsOnly ? "1" : "0");
    writeStored(STORAGE_QUIET, hideQuiet ? "1" : "0");
    writeStored(STORAGE_SEC, secBand);
    writeStored(STORAGE_MIN, minKills);
    writeStored(STORAGE_REGION, region);
    try {
      const params = new URLSearchParams(window.location.search);
      params.set("tab", "pvp");
      setOrDel(params, "sys", data.home?.name || null);
      params.set("r", String(radius));
      params.set("w", String(timeWindow));
      setOrDel(params, "caps", capsOnly ? "1" : null);
      setOrDel(params, "quiet", hideQuiet ? "1" : null);
      setOrDel(params, "sec", secBand !== "all" ? secBand : null);
      setOrDel(params, "min", minKills ? String(parseInt(minKills, 10) || "") : null);
      setOrDel(params, "reg", region !== "all" ? region : null);
      setOrDel(params, "ksys", selected?.id != null ? String(selected.id) : null);
      window.history.replaceState({}, "", `?${params.toString()}`);
    } catch {}
  }, [data, radius, timeWindow, capsOnly, hideQuiet, secBand, minKills, region, selected]);

  const capsOf = (s) => (s.recent?.capKills || 0) + (s.recent?.superKills || 0);

  // Capital-activity alert across the whole scan (not just the filtered rows).
  const capAlert = useMemo(() => {
    if (!data?.systems) return null;
    let capKills = 0, superKills = 0, systemsWith = 0;
    for (const s of data.systems) {
      const n = capsOf(s);
      if (n > 0) { systemsWith++; capKills += s.recent?.capKills || 0; superKills += s.recent?.superKills || 0; }
    }
    if (!systemsWith) return null;
    return { capKills, superKills, systemsWith };
  }, [data]);

  const sortedSystems = useMemo(() => {
    if (!data?.systems) return [];
    const floor = parseInt(minKills, 10);
    const hasFloor = Number.isFinite(floor);
    // Apply all filters, but always keep the home system visible.
    const rows = data.systems.filter((s) => {
      if (s.id === data.home.id) return true;
      if (hideQuiet && s.shipKills === 0) return false;
      // Cap counts arrive with phase two, so applying this filter mid-scan
      // would empty the table for a beat and then refill it.
      if (capsOnly && !enriching && capsOf(s) === 0) return false;
      if (secBand !== "all" && secClass(s.security) !== secBand) return false;
      if (hasFloor && s.shipKills < floor) return false;
      if (region !== "all" && s.regionName !== region) return false;
      return true;
    });
    const { key, dir } = sort;
    const mul = dir === "asc" ? 1 : -1;
    const val = (s) => {
      switch (key) {
        case "name": return s.name.toLowerCase();
        case "jumps": return s.jumps;
        case "security": return s.security;
        case "podKills": return s.podKills;
        case "iskDestroyed": return s.recent?.iskDestroyed ?? -1;
        case "caps": return capsOf(s);
        default: return s.shipKills;
      }
    };
    rows.sort((a, b) => {
      const va = val(a), vb = val(b);
      if (va < vb) return -1 * mul;
      if (va > vb) return 1 * mul;
      return a.jumps - b.jumps; // tiebreak: closer first
    });
    return rows;
  }, [data, sort, hideQuiet, capsOnly, enriching, secBand, minKills, region]);

  // Exactly the systems phase two is fetching — those cells shimmer instead of
  // showing the "no data" dash.
  const pending = useMemo(() => pendingSet(data, enriching), [data, enriching]);

  const toggleSort = (key) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: "desc" }));

  const sortArrow = (key) => (sort.key === key ? (sort.dir === "asc" ? " ▲" : " ▼") : "");

  return (
    <div className={styles.wrap}>
      <form className={styles.controls} onSubmit={onSubmit}>
        <div className={styles.field}>
          <label className={styles.label}>Home system</label>
          <input
            className={styles.input}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="e.g. Tama"
            spellCheck={false}
            autoComplete="off"
            list="pvp-system-suggestions"
          />
          <datalist id="pvp-system-suggestions">
            {suggestions.map((name) => <option key={name} value={name} />)}
          </datalist>
        </div>
        <div className={styles.field}>
          <label className={styles.label}>Radius (jumps)</label>
          <select className={styles.input} value={radius} aria-label="Jump radius" onChange={(e) => setRadius(parseInt(e.target.value, 10))}>
            {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
        </div>
        <div className={styles.field}>
          <label className={styles.label}>Time window</label>
          <select className={styles.input} value={timeWindow} aria-label="Time window" onChange={(e) => changeWindow(parseInt(e.target.value, 10))}>
            {WINDOW_OPTIONS.map((o) => (
              <option key={o.v} value={o.v}>{o.label}</option>
            ))}
          </select>
        </div>
        <button className={styles.btn} type="submit" disabled={loading || !input.trim()}>
          {loading ? "SCANNING…" : "SCAN"}
        </button>
        {data && (
          <>
            <label className={styles.toggle}>
              <input type="checkbox" checked={hideQuiet} onChange={(e) => setHideQuiet(e.target.checked)} />
              Hide quiet systems
            </label>
            <label className={styles.toggle}>
              <input type="checkbox" checked={capsOnly} onChange={(e) => setCapsOnly(e.target.checked)} />
              Capitals only
              {capsOnly && enriching && <span className={styles.enriching}> (pending)</span>}
            </label>
            <div className={styles.field}>
              <label className={styles.label}>Security</label>
              <select className={styles.input} value={secBand} aria-label="Security band" onChange={(e) => setSecBand(e.target.value)}>
                <option value="all">All</option>
                <option value="high">High-sec</option>
                <option value="low">Low-sec</option>
                <option value="null">Null-sec</option>
              </select>
            </div>
            <div className={styles.field}>
              <label className={styles.label}>Min ship kills</label>
              <input
                className={styles.input}
                type="number"
                min="0"
                value={minKills}
                onChange={(e) => setMinKills(e.target.value)}
                placeholder="0"
                style={{ width: 90 }}
              />
            </div>
            <div className={styles.field}>
              <label className={styles.label}>Region</label>
              <select className={styles.input} value={region} onChange={(e) => setRegion(e.target.value)}>
                <option value="all">All regions</option>
                {regionOptions.map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </div>
          </>
        )}
      </form>

      {error && <div className={styles.error}>⚠ {error}</div>}

      {(loading || enriching) && <div className={styles.progress}><span className={styles.progressBar} /></div>}

      {loading && !data && <SkeletonRows rows={8} label="Scanning nearby systems" />}

      {data && (
        <>
          <div className={styles.subtitle}>
            {sortedSystems.length === data.systems.length
              ? data.systems.length
              : `${sortedSystems.length} of ${data.systems.length}`}{" "}
            systems within {data.radius} jumps of <strong>{data.home.name}</strong> · ship kills
            last hour (ESI) · ISK, solo/gang &amp; caps over last {windowLabel(data.window ?? timeWindow)} (zKill)
            {data.generatedAt && (
              <span title={`scan ran ${new Date(data.generatedAt).toLocaleString()}`}> · data from {timeAgo(data.generatedAt)}</span>
            )}
            {enriching && <span className={styles.enriching}> · loading killboard data…</span>}
            {!enriching && data.partial && <span className={styles.partial}> · some recent data unavailable</span>}
          </div>

          {capAlert && (
            <div className={styles.capAlert}>
              ⚡ <strong>{capAlert.superKills > 0 ? `${capAlert.superKills} supercapital ` : ""}{capAlert.capKills} capital</strong> kill{capAlert.capKills === 1 && capAlert.superKills === 0 ? "" : "s"} across{" "}
              <strong>{capAlert.systemsWith}</strong> system{capAlert.systemsWith === 1 ? "" : "s"} within {data.radius} jumps · last {windowLabel(data.window ?? timeWindow)}
            </div>
          )}

          <div className={styles.tableWrap}>
            <table className={`uiTable ${styles.table}`}>
              <thead>
                <tr>
                  <SortTh className={styles.thLeft} onClick={() => toggleSort("name")} active={sort.key === "name"} dir={sort.dir}>System{sortArrow("name")}</SortTh>
                  <SortTh className={styles.thLeft} onClick={() => toggleSort("security")} active={sort.key === "security"} dir={sort.dir}>Sec{sortArrow("security")}</SortTh>
                  <th className={styles.thLeft}>Region</th>
                  <SortTh onClick={() => toggleSort("jumps")} active={sort.key === "jumps"} dir={sort.dir}>Jumps{sortArrow("jumps")}</SortTh>
                  <SortTh onClick={() => toggleSort("shipKills")} active={sort.key === "shipKills"} dir={sort.dir}>Ship Kills{sortArrow("shipKills")}</SortTh>
                  <SortTh onClick={() => toggleSort("podKills")} active={sort.key === "podKills"} dir={sort.dir}>Pods{sortArrow("podKills")}</SortTh>
                  <SortTh onClick={() => toggleSort("caps")} active={sort.key === "caps"} dir={sort.dir}>Caps{sortArrow("caps")}</SortTh>
                  <th>Composition</th>
                  <SortTh onClick={() => toggleSort("iskDestroyed")} active={sort.key === "iskDestroyed"} dir={sort.dir}>ISK Lost{sortArrow("iskDestroyed")}</SortTh>
                  <th>Solo / Gang</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {sortedSystems.map((s) => {
                  const r = s.recent;
                  const total = r ? r.soloKills + r.gangKills : 0;
                  const soloPct = total ? Math.round((r.soloKills / total) * 100) : null;
                  const caps = capsOf(s);
                  const capClass = r?.superKills > 0 ? styles.classCap : caps > 0 ? styles.hot : "";
                  const tag = compTag(r);
                  // Phase two hasn't reported on this system yet: shimmer
                  // rather than claim "no kills".
                  const waiting = !r && pending.has(s.id);
                  const blank = waiting ? <span className={styles.cellPending} /> : "—";
                  return (
                    <tr
                      key={s.id}
                      className={`${styles.row} ${selected?.id === s.id ? styles.rowActive : ""} ${s.id === data.home.id ? styles.rowHome : ""}`}
                      onClick={() => openSystem({ id: s.id, name: s.name })}
                    >
                      <td className={styles.tdLeft}>
                        {/* Real button so the drill-down works from the keyboard;
                            the whole-row onClick stays as the pointer shortcut. */}
                        <button
                          type="button"
                          className={styles.sysLink}
                          onClick={(e) => { e.stopPropagation(); openSystem({ id: s.id, name: s.name }); }}
                        >
                          {s.name}
                        </button>
                        {s.id === data.home.id && <span className={styles.homeTag}>HOME</span>}
                        {(() => {
                          const b = fwBadge(s.fw);
                          return b ? <span className={`${styles.fwTag} ${styles[b.cls]}`} title={b.title}>{b.text}</span> : null;
                        })()}
                      </td>
                      <td className={styles.tdLeft}>
                        <span className={styles.sec} style={{ color: secColor(s.security) }}>{s.security.toFixed(1)}</span>
                      </td>
                      <td className={styles.tdLeft}>{s.regionName}</td>
                      <td>{s.jumps}</td>
                      <td className={s.shipKills > 0 ? styles.hot : ""}>{s.shipKills || "—"}</td>
                      <td>{s.podKills || "—"}</td>
                      <td className={capClass}>{caps || blank}</td>
                      <td>
                        {tag ? (
                          <span className={`${styles.compTag} ${tag.cap ? styles.compCap : ""}`} title={tag.title}>{tag.text}</span>
                        ) : blank}
                      </td>
                      <td>{r ? fmtIsk(r.iskDestroyed) : blank}</td>
                      <td>
                        {soloPct == null ? blank : (
                          <span className={styles.split}>
                            <span className={styles.solo}>{soloPct}% solo</span>
                            <span className={styles.gang}>{100 - soloPct}% gang</span>
                          </span>
                        )}
                      </td>
                      <td className={styles.tdLink}>view ›</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {selected && (
        <SystemDetail
          system={selected}
          detail={detail}
          loading={detailLoading}
          error={detailError}
          classFilter={classFilter}
          setClassFilter={setClassFilter}
          onClose={() => { setSelected(null); setDetail(null); }}
        />
      )}
    </div>
  );
}

function SystemDetail({ system, detail, loading, error, classFilter, setClassFilter, onClose }) {
  const toggleClass = (cls) =>
    setClassFilter((prev) => {
      const next = new Set(prev);
      if (next.has(cls)) next.delete(cls); else next.add(cls);
      return next;
    });

  const breakdown = detail?.classBreakdown || {};
  const presentClasses = CLASS_ORDER.filter((c) => breakdown[c]?.kills > 0);
  const visibleKills = (detail?.kills || []).filter((k) => classFilter.has(k.className));

  return (
    <div className={styles.detail}>
      <div className={styles.detailHead}>
        <div className={styles.detailTitle}>
          {system.name || detail?.system?.name || `System ${system.id}`} <span className={styles.detailDim}>killboard</span>
          {detail?.cachedAt && !detail?.degraded && (
            <span
              className={detail.stale ? styles.partial : styles.detailDim}
              title={`data fetched ${new Date(detail.cachedAt).toLocaleString()}`}
            > · data from {timeAgo(detail.cachedAt)}{detail.stale ? " (stale — zKill unreachable)" : ""}</span>
          )}
        </div>
        <div className={styles.detailActions}>
          <a
            className={styles.btnGhost}
            href={`https://zkillboard.com/system/${system.id}/`}
            target="_blank"
            rel="noreferrer"
          >zKill ↗</a>
          <button className={styles.btnGhost} onClick={onClose}>✕ close</button>
        </div>
      </div>

      {loading && (
        <>
          <div className={styles.progress}><span className={styles.progressBar} /></div>
          <SkeletonRows rows={6} label="Loading killboard" />
        </>
      )}
      {error && <div className={styles.error}>⚠ {error}</div>}

      {detail && !loading && (
        detail.degraded ? (
          <div className={styles.empty}>
            ⚠ zKillboard is unavailable right now — no recent-kill data for{" "}
            {system.name || detail.system?.name || "this system"}. Try again in a minute.
          </div>
        ) : detail.totalKills === 0 ? (
          <div className={styles.empty}>No recent kills found in {system.name}.</div>
        ) : (
          <>
            <div className={styles.detailStats}>
              <span><strong>{detail.totalKills}</strong> recent kills</span>
              <span><strong>{fmtIsk(detail.iskDestroyed)}</strong> ISK destroyed</span>
              {detail.lastKillTime && <span>last kill {timeAgo(detail.lastKillTime)}</span>}
            </div>

            {detail.topAttackers?.length > 0 && (
              <div className={styles.gangs}>
                <div className={styles.gangsLabel}>Active gangs <span className={styles.detailDim}>(top killers, this window)</span></div>
                <div className={styles.gangList}>
                  {detail.topAttackers.map((g) => (
                    <a
                      key={`${g.type}:${g.id}`}
                      className={styles.gangChip}
                      href={`https://zkillboard.com/${g.type}/${g.id}/`}
                      target="_blank"
                      rel="noreferrer"
                      title={`${g.name} — ${g.kills} kills · ${g.finalBlows} final blows · ${fmtIsk(g.isk)} ISK`}
                    >
                      <span className={styles.gangName}>{g.name}</span>
                      <span className={`${styles.gangBadge} ${g.type === "alliance" ? styles.gangAlliance : ""}`}>{g.type === "alliance" ? "alliance" : "corp"}</span>
                      <span className={styles.gangMeta}>
                        {g.kills} kill{g.kills === 1 ? "" : "s"}{g.finalBlows > 0 ? ` · ${g.finalBlows} FB` : ""}
                      </span>
                    </a>
                  ))}
                </div>
              </div>
            )}

            <div className={styles.filters}>
              <button
                className={styles.preset}
                onClick={() => setClassFilter(new Set(CLASS_ORDER))}
              >All</button>
              <button
                className={styles.preset}
                onClick={() => setClassFilter(new Set(CAPITAL_CLASSES))}
              >Capitals only</button>
              <span className={styles.filterDivider} />
              {presentClasses.map((c) => (
                <button
                  key={c}
                  className={`${styles.chip} ${classFilter.has(c) ? styles.chipOn : ""}`}
                  onClick={() => toggleClass(c)}
                >
                  {c} <span className={styles.chipCount}>{breakdown[c].kills}</span>
                </button>
              ))}
            </div>

            <div className={styles.tableWrap}>
              <table className={`uiTable ${styles.table}`}>
                <thead>
                  <tr>
                    <th className={styles.thLeft}>When</th>
                    <th className={styles.thLeft}>Ship</th>
                    <th className={styles.thLeft}>Victim</th>
                    <th className={styles.thLeft}>Class</th>
                    <th>Value</th>
                    <th>Gang</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {visibleKills.map((k) => (
                    <tr key={k.killId} className={styles.row}>
                      <td className={styles.tdLeft}>{k.time ? timeAgo(k.time) : "—"}</td>
                      <td className={styles.tdLeft}>{k.shipName || `Type ${k.shipTypeId ?? "?"}`}</td>
                      <td className={styles.tdLeft}>
                        {k.victimName && k.victimId ? (
                          <a
                            href={`https://zkillboard.com/character/${k.victimId}/`}
                            target="_blank"
                            rel="noreferrer"
                            title={k.victimCorpName ? `${k.victimName} · ${k.victimCorpName}` : k.victimName}
                          >{k.victimName}</a>
                        ) : (
                          k.victimCorpName || "—" // structures/NPCs have no pilot; "—" also covers pre-feature cache rows
                        )}
                      </td>
                      <td className={styles.tdLeft}>
                        <span className={`${styles.classTag} ${CAPITAL_CLASSES.includes(k.className) ? styles.classCap : ""}`}>{k.className}</span>
                      </td>
                      <td>{fmtIsk(k.value)}</td>
                      <td>{k.solo ? "solo" : k.gangSize || "—"}</td>
                      <td className={styles.tdLink}>
                        <a href={k.url} target="_blank" rel="noreferrer">km ↗</a>
                      </td>
                    </tr>
                  ))}
                  {visibleKills.length === 0 && (
                    <tr><td colSpan={7} className={styles.empty}>No kills match the selected classes.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )
      )}
    </div>
  );
}
