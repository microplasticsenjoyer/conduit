import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import SetDestination, { MapContextMenu } from "./SetDestination.jsx";
import styles from "./UniverseMap.module.css";
import { PageActions } from "./PageHeader.jsx";
import { usePanZoom } from "../lib/usePanZoom.js";
import { useLongPress } from "../lib/useLongPress.js";
import { useVisibleInterval } from "../lib/visiblePoll.js";
import { useUnitsPerPixel } from "../lib/useUnitsPerPixel.js";
import { facKey, factionName } from "./warzoneFactions.js";
import Sparkline from "./Sparkline.jsx";
import {
  OVERLAYS, overlayValue, rampStep, sovColorIndex, isCategorical, categoryBreakdown,
  MAP_WINDOWS, windowSec, isWindowed, freshness, fmtAge, placeLabels,
  barPct, nodeSeries, seriesDelta, fmtDelta,
} from "./mapOverlays.js";

// Dotlan-style map of New Eden: a region overview (every k-space region as a
// node on the region jump graph) that drills into one region's system map.
// Four overlays paint both levels — recent PvP kills, ship traffic,
// sovereignty and faction-warfare status.
//
// Drill-down rather than one giant canvas: the overview is ~70 nodes and a
// region is 1-189 systems, so no view ever renders the ~5,500-system universe
// at once. Coordinates come from the bundled SDE (see functions/api/map/), so
// the only live data is the overlays.
//
// URL state: ?tab=map&reg=<region>&msys=<system>&ov=<overlay>&lbl=0.

// The server caches the whole computed payload for an hour (the overlays it's
// built from are on 1h TTLs too), so polling faster than this just re-sends
// identical bytes — at ~300KB of Supabase reads a pop when it does miss. The
// ⟳ button is there for anyone who wants it now.
const REFRESH_MS = 15 * 60 * 1000;

export default function UniverseMap({ auth }) {
  const initial = useRef(new URLSearchParams(window.location.search));
  const [regionName, setRegionName] = useState(() => initial.current.get("reg") || null);
  const [overlay, setOverlay] = useState(() => {
    const o = initial.current.get("ov");
    return OVERLAYS.some((x) => x.key === o) ? o : "kills";
  });
  // Names on by default — a map without them is a dot plot. Lifted here rather
  // than held per map so the choice survives drilling into a region and back.
  const [showLabels, setShowLabels] = useState(() => initial.current.get("lbl") !== "0");
  const [win, setWin] = useState(() => {
    const w = initial.current.get("w");
    return MAP_WINDOWS.some((x) => x.key === w) ? w : "1h";
  });
  const [overview, setOverview] = useState(null);
  const [region, setRegion] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  // Right-click menu on a region-view system: { id, x, y } (viewport px) or null.
  const [ctx, setCtx] = useState(null);
  // A system picked from the ranked list rather than the map: the map recentres
  // on it, since the row that named it gives no clue where in the region it is
  // and it may well be outside the current viewport. Selecting a dot on the map
  // deliberately doesn't set this — the viewport is already where you're
  // looking, and yanking it would be disorienting. `at` makes re-picking the
  // same system fire again.
  const [focus, setFocus] = useState(null);
  const selectFromList = useCallback((id) => {
    setSelectedId(id);
    setFocus({ id, at: Date.now() });
  }, []);

  const pendingSysRef = useRef(initial.current.get("msys"));

  const fetchJson = useCallback(async (url) => {
    const token = await auth.getAccessToken();
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || "Request failed");
    return body;
  }, [auth]);

  // Both endpoints take the same query: the kills/traffic window, plus the ⟳
  // button's `refresh=1`, which skips the server's computed-payload cache (but
  // not the overlay caches beneath it) so it re-derives rather than re-serving.
  const query = useCallback(
    (force) => `?window=${windowSec(win)}${force ? "&refresh=1" : ""}`,
    [win]
  );

  const loadOverview = useCallback(async (silent = false, force = false) => {
    if (!silent) { setLoading(true); setError(null); }
    try {
      setOverview(await fetchJson(`/api/map/regions${query(force)}`));
    } catch (err) {
      if (!silent) setError(err.message);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [fetchJson, query]);

  // Latest-request-wins: clicking two regions in quick succession used to let
  // whichever answered last win, which is not always the one clicked last.
  const regionSeq = useRef(0);
  const loadRegion = useCallback(async (name, silent = false, force = false) => {
    if (!name) { regionSeq.current += 1; setRegion(null); return; }
    const mine = ++regionSeq.current;
    if (!silent) { setLoading(true); setError(null); }
    try {
      const body = await fetchJson(
        `/api/map/region/${encodeURIComponent(name)}${query(force)}`
      );
      if (mine !== regionSeq.current) return;
      setRegion(body);
      // The endpoint also accepts a system name, in which case it answers with
      // that system's region and tells us which system to select. Reflect both
      // so the URL and the breadcrumb match what's actually on screen.
      if (body.region?.name && body.region.name !== name) setRegionName(body.region.name);
      if (body.focusSystemId) setSelectedId(body.focusSystemId);
    } catch (err) {
      if (!silent && mine === regionSeq.current) setError(err.message);
    } finally {
      if (!silent && mine === regionSeq.current) setLoading(false);
    }
  }, [fetchJson, query]);

  useEffect(() => { loadOverview(); }, [loadOverview]);
  useEffect(() => {
    // Skip when what's loaded already answers for the requested name AND
    // window. Searching a system sets regionName to that system's region once
    // the response lands, and without this that rename would fire a second,
    // identical fetch — but a window switch has to get through.
    if (region && region.region?.name === regionName && region.window === windowSec(win)) return;
    loadRegion(regionName);
  }, [loadRegion, regionName, region, win]);

  // Silent overlay refresh — the server caches absorb these. Paused while the
  // browser tab is hidden.
  useVisibleInterval(() => {
    loadOverview(true);
    if (regionName) loadRegion(regionName, true);
  }, REFRESH_MS);

  // Reflect region / system / overlay in the URL so a view is sharable.
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      params.set("tab", "map");
      params.set("ov", overlay);
      if (regionName) params.set("reg", regionName); else params.delete("reg");
      const sysName = selectedId != null
        ? region?.systems.find((s) => s.id === selectedId)?.name
        : null;
      if (sysName) params.set("msys", sysName); else params.delete("msys");
      // Only the non-default carries: a shared link shouldn't spell out "labels
      // on" for everyone who never touched the toggle.
      if (showLabels) params.delete("lbl"); else params.set("lbl", "0");
      if (win === "1h") params.delete("w"); else params.set("w", win);
      window.history.replaceState({}, "", `?${params.toString()}`);
    } catch { /* history API unavailable */ }
  }, [regionName, selectedId, overlay, region, showLabels, win]);

  // Resolve a ?msys= deep link once its region is loaded.
  useEffect(() => {
    if (!region || !pendingSysRef.current) return;
    const want = pendingSysRef.current.toLowerCase();
    pendingSysRef.current = null;
    const hit = region.systems.find((s) => s.name.toLowerCase() === want);
    if (hit) setSelectedId(hit.id);
  }, [region]);

  const openRegion = useCallback((name) => {
    setRegionName(name);
    setSelectedId(null);
    // A leftover focus from a ranked-list pick would re-fire on the next
    // RegionMap mount and yank the viewport to a system nobody just picked.
    setFocus(null);
    setRegion(null);
  }, []);

  const selected = selectedId != null
    ? region?.systems.find((s) => s.id === selectedId) || null
    : null;

  const shown = region || overview;
  const refreshedAt = shown?.refreshedAt;
  const coverage = shown?.coverage || null;

  return (
    <div className={styles.wrap}>
      <PageActions>
        <div className={styles.topActions}>
          <div className={styles.overlayPicker} role="group" aria-label="Overlay">
            {OVERLAYS.map((o) => (
              <button
                key={o.key}
                type="button"
                className={`${styles.overlayBtn} ${o.key === overlay ? styles.overlayBtnOn : ""}`}
                aria-pressed={o.key === overlay}
                title={o.hint}
                onClick={() => setOverlay(o.key)}
              >
                {o.label}
              </button>
            ))}
          </div>
          {isWindowed(overlay) && (
            <div className={styles.windowPicker} role="group" aria-label="Time window">
              {MAP_WINDOWS.map((w) => (
                <button
                  key={w.key}
                  type="button"
                  className={`${styles.overlayBtn} ${w.key === win ? styles.overlayBtnOn : ""}`}
                  aria-pressed={w.key === win}
                  title={w.key === "1h"
                    ? "ESI's own last-hour snapshot"
                    : "Summed from the hourly snapshots this site records"}
                  onClick={() => setWin(w.key)}
                >
                  {w.label}
                </button>
              ))}
            </div>
          )}
          <FreshnessChip refreshedAt={refreshedAt} overlay={overlay} coverage={coverage} />
          <button
            className={styles.btnGhost}
            onClick={() => { loadOverview(false, true); if (regionName) loadRegion(regionName, false, true); }}
            disabled={loading}
          >
            {loading ? "⟳ loading…" : "⟳ refresh"}
          </button>
        </div>
      </PageActions>

      {loading && (
        <div className={styles.progressTrack} role="progressbar" aria-label="Loading map">
          <div className={styles.progressBar} />
        </div>
      )}
      {error && <div className={styles.error}>⚠ {error}</div>}
      {loading && !overview && (
        <div className={`skeletonRow ${styles.skeletonMap}`} aria-busy="true" aria-label="Loading map" />
      )}

      {overview && (
        <div className={styles.crumbs}>
          {/* The trail only inside a region (0.162.0): on the overview a lone
              "New Eden" crumb just repeated where you already are. */}
          {regionName && (
            <>
              <button
                className={styles.crumb}
                onClick={() => openRegion(null)}
              >
                New Eden
              </button>
              <span className={styles.crumbSep}>›</span>
              <span className={`${styles.crumb} ${styles.crumbOn}`}>{regionName}</span>
              <span className={styles.crumbDim}>
                {region ? `${region.systems.length} systems · ${region.gateways.length} outbound gates` : "…"}
              </span>
            </>
          )}
          <RegionSearch
            regions={overview.regions}
            systems={region?.systems}
            onPick={openRegion}
          />
        </div>
      )}

      {overview && (
        <div className={styles.body}>
          {regionName
            ? (region && (
                <RegionMap
                  key={region.region.id}
                  data={region}
                  overlay={overlay}
                  selectedId={selectedId}
                  focus={focus}
                  onSelect={setSelectedId}
                  onContext={(id, x, y) => { setSelectedId(id); setCtx({ id, x, y }); }}
                  onOpenRegion={openRegion}
                  showLabels={showLabels}
                  onToggleLabels={() => setShowLabels((v) => !v)}
                />
              ))
            : (
              <OverviewMap
                data={overview}
                overlay={overlay}
                onOpenRegion={openRegion}
                showLabels={showLabels}
                onToggleLabels={() => setShowLabels((v) => !v)}
              />
            )}
          {ctx && region && (() => {
            const cs = region.systems.find((s) => s.id === ctx.id);
            return cs ? (
              <MapContextMenu
                auth={auth}
                systemId={cs.id}
                name={cs.name}
                x={ctx.x}
                y={ctx.y}
                onClose={() => setCtx(null)}
                extra={[
                  { label: "⚔ PvP scan here", href: `?tab=pvp&sys=${encodeURIComponent(cs.name)}` },
                  ...(cs.fw ? [{ label: "Warzone map", href: `?tab=warzone&wsys=${encodeURIComponent(cs.name)}` }] : []),
                  { label: "Dotlan ↗", href: `https://evemaps.dotlan.net/system/${encodeURIComponent(cs.name)}`, external: true },
                  { label: "zKill ↗", href: `https://zkillboard.com/system/${cs.id}/`, external: true },
                ]}
              />
            ) : null;
          })()}
          {selected
            ? (
              <SystemPanel
                auth={auth}
                system={selected}
                region={region}
                window={win}
                onClose={() => setSelectedId(null)}
              />
            )
            : (
              <SidePanel
                overlay={overlay}
                overview={overview}
                region={region}
                onOpenRegion={openRegion}
                onSelectSystem={selectFromList}
              />
            )}
        </div>
      )}
    </div>
  );
}

// --- freshness -----------------------------------------------------------

// How old the numbers on screen are, and when the next ones are due. The
// payload is cached server-side for an hour and this component keeps it for
// another 15 minutes, so "ESI hourly" could mean anything from a minute to an
// hour and a half old — the point of showing the real age is that a quiet
// region and a stale map look identical otherwise.
//
// Ticks on its own so the age keeps counting up between refreshes.
function FreshnessChip({ refreshedAt, overlay, coverage }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  const f = freshness(refreshedAt, { nowMs: now, overlay });
  if (f.oldestMins == null) return null;

  const breakdown = f.sources.map((s) => `${s.label}: ${fmtAge(s.mins)} old`).join("\n");
  const coverageNote = coverage
    ? `\n\nWindow: ${coverage.buckets} of ${coverage.hours} hourly snapshots recorded` +
      (coverage.buckets < coverage.hours ? " (still filling up)" : "")
    : "";

  return (
    <span
      className={styles.updated}
      title={
        `${breakdown}\n\nEVE publishes these counts once an hour, so they can lag ` +
        `up to an hour behind the game.${coverageNote}`
      }
    >
      <span className={styles.updatedDot} aria-hidden="true" />
      {fmtAge(f.oldestMins)} old
      {f.nextInMins != null && (
        <span className={styles.updatedNext}>
          {f.nextInMins > 0 ? ` · next in ~${fmtAge(f.nextInMins)}` : " · due now"}
        </span>
      )}
      {coverage && coverage.buckets < coverage.hours && (
        <span className={styles.updatedWarn}>{` · ${coverage.buckets}/${coverage.hours}h`}</span>
      )}
    </span>
  );
}

// --- region type-ahead ---------------------------------------------------

// Accepts a region name or a system name — the endpoint resolves both, so
// typing "Tama" opens The Citadel with Tama selected. The datalist offers every
// region plus the systems of whichever region is open (offering all ~5,500
// systems would be a huge DOM for a hint list).
function RegionSearch({ regions, systems, onPick }) {
  const [q, setQ] = useState("");
  const names = useMemo(
    () => [...regions.map((r) => r.name), ...(systems || []).map((s) => s.name)].sort(),
    [regions, systems]
  );

  const submit = (e) => {
    e.preventDefault();
    const hit = names.find((n) => n.toLowerCase() === q.trim().toLowerCase());
    if (hit) { onPick(hit); setQ(""); }
  };

  return (
    <form className={styles.searchForm} onSubmit={submit}>
      <input
        className={styles.searchInput}
        value={q}
        onChange={(e) => {
          const v = e.target.value;
          setQ(v);
          // Picking from the datalist fires change with the exact name.
          const hit = names.find((n) => n.toLowerCase() === v.trim().toLowerCase());
          if (hit) { onPick(hit); setQ(""); }
        }}
        placeholder="jump to region / system…"
        list="universe-region-jump"
        spellCheck={false}
        autoComplete="off"
        aria-label="Jump to region"
      />
      <datalist id="universe-region-jump">
        {names.map((n) => <option key={n} value={n} />)}
      </datalist>
    </form>
  );
}

// --- overview (regions) --------------------------------------------------

// Labels are sized in CSS pixels, not map units. SVG text scales with the
// viewBox, so a fixed `font-size` renders differently at every zoom step and on
// every screen — on a phone the old 9-unit region label came out around 3px,
// which is the real reason names looked missing. Converting a target pixel size
// through the current units-per-pixel keeps them legible and constant at any
// zoom, which is what lets them stay on all the time.
const REGION_LABEL_PX = 10;
const SYSTEM_LABEL_PX = 9;

function OverviewMap({ data, overlay, onOpenRegion, showLabels, onToggleLabels }) {
  const box = data.box;
  const { vb, svgRef, handlers, zoomBy, reset } = usePanZoom({ w: box, h: box });
  const byId = useMemo(
    () => new Map(data.regions.map((r) => [r.id, r])),
    [data]
  );

  // Scale each overlay to its own maximum so a quiet hour still shows contrast.
  const max = useMemo(() => {
    let m = 0;
    for (const r of data.regions) m = Math.max(m, overlayValue(r, overlay));
    return m;
  }, [data, overlay]);

  const unitsPerPx = useUnitsPerPixel(svgRef, vb);
  const labelSize = unitsPerPx ? unitsPerPx * REGION_LABEL_PX : vb.w * 0.009;

  // Which names actually fit at this zoom, busiest region first. Keyed on the
  // label size rather than the viewBox, so panning never re-places (or pops) a
  // label — only zooming changes what there's room for.
  const labels = useMemo(() => {
    if (!showLabels) return new Map();
    return placeLabels(
      data.regions.map((r) => ({
        id: r.id,
        x: r.x,
        y: r.y,
        r: isCategorical(overlay) ? 7 : 5 + rampStep(overlayValue(r, overlay), max) * 0.9,
        text: r.name,
        priority: overlayValue(r, overlay) || r.shipKills || r.jumps || 0,
      })),
      labelSize,
      { x: 0, y: 0, w: box, h: box }
    );
  }, [data, overlay, max, labelSize, showLabels, box]);

  return (
    <div className={styles.mapWrap}>
      <svg
        ref={svgRef}
        className={styles.map}
        viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
        {...handlers}
      >
        {data.jumps.map(([a, b], i) => {
          const ra = byId.get(a);
          const rb = byId.get(b);
          if (!ra || !rb) return null;
          return <line key={i} className={styles.link} x1={ra.x} y1={ra.y} x2={rb.x} y2={rb.y} />;
        })}
        {data.regions.map((r) => {
          const v = overlayValue(r, overlay);
          const step = rampStep(v, max);
          // Magnitude reads as both colour and size, so the busiest regions
          // stand out at a glance.
          const dotR = isCategorical(overlay) ? 7 : 5 + step * 0.9;
          return (
            <g
              key={r.id}
              className={styles.node}
              onClick={(e) => { e.stopPropagation(); onOpenRegion(r.name); }}
            >
              <title>
                {`${r.name}\n${r.systems} systems · ${r.shipKills} ship kills/h · ${r.jumps} jumps/h` +
                  (r.sovHolderName ? `\nsov: ${r.sovHolderName} (${r.sovShare}/${r.systems})` : "") +
                  (r.fwSystems ? `\nFW: ${r.fwSystems} systems, ${r.fwContested} contested` : "")}
              </title>
              <circle
                className={`${styles.regionDot} ${styles[`ramp${step}`]} ${overlay === "sov" && r.sovHolder ? styles[`sov${sovColorIndex(r.sovHolder)}`] : ""}`}
                cx={r.x}
                cy={r.y}
                r={dotR}
              />
              {labels.has(r.id) && (
                <text
                  className={styles.regionLabel}
                  x={labels.get(r.id).x}
                  y={labels.get(r.id).y}
                  textAnchor={labels.get(r.id).anchor}
                  fontSize={labelSize}
                  strokeWidth={labelSize / 3}
                >
                  {r.name}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <MapControls
        zoomBy={zoomBy}
        reset={reset}
        showLabels={showLabels}
        onToggleLabels={onToggleLabels}
      />
    </div>
  );
}

// --- region detail (systems) --------------------------------------------

function RegionMap({
  data, overlay, selectedId, focus, onSelect, onContext, onOpenRegion, showLabels, onToggleLabels,
}) {
  // Memoised: it's a dependency of the label placement pass, and a fresh
  // object literal every render would re-place every name on every pan frame.
  const world = useMemo(() => data.bounds || { x: 0, y: 0, w: data.box, h: data.box }, [data]);
  const { vb, svgRef, handlers, zoomBy, reset, focusOn } = usePanZoom(world);
  const byId = useMemo(() => new Map(data.systems.map((s) => [s.id, s])), [data]);
  // Touch has no right-click: a long press on a system opens the same menu.
  const longPress = useLongPress((id, x, y) => onContext?.(id, x, y));

  // Recentre when a system is picked from the ranked list (see `focus` above).
  useEffect(() => {
    if (!focus) return;
    const s = byId.get(focus.id);
    if (s) focusOn(s.x, s.y, 4);
  }, [focus, byId, focusOn]);

  const max = useMemo(() => {
    let m = 0;
    for (const s of data.systems) m = Math.max(m, overlayValue(s, overlay));
    return m;
  }, [data, overlay]);

  const unitsPerPx = useUnitsPerPixel(svgRef, vb);
  const labelSize = unitsPerPx ? unitsPerPx * SYSTEM_LABEL_PX : vb.w * 0.0075;

  // Same pass as the overview, plus one rule: the selected system always keeps
  // its name, however crowded its corner of the region is.
  const labels = useMemo(() => {
    if (!showLabels) return new Map();
    return placeLabels(
      data.systems.map((s) => ({
        id: s.id,
        x: s.x,
        y: s.y,
        r: isCategorical(overlay) || overlay === "none"
          ? 5
          : 4 + rampStep(overlayValue(s, overlay), max) * 0.7,
        text: s.name,
        must: s.id === selectedId,
        priority: (overlayValue(s, overlay) || 0) * 1000 + (s.shipKills || 0) + (s.jumps || 0),
      })),
      labelSize,
      world
    );
  }, [data, overlay, max, labelSize, showLabels, selectedId, world]);

  return (
    <div className={styles.mapWrap}>
      <svg
        ref={svgRef}
        className={styles.map}
        viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
        {...handlers}
      >
        {data.jumps.map(([a, b], i) => {
          const sa = byId.get(a);
          const sb = byId.get(b);
          if (!sa || !sb) return null;
          return <line key={i} className={styles.link} x1={sa.x} y1={sa.y} x2={sb.x} y2={sb.y} />;
        })}
        {/* Out-of-region gates: a short stub pointing away from the map edge. */}
        {data.gateways.map((g, i) => {
          const from = byId.get(g.from);
          if (!from) return null;
          return (
            <g key={`gw-${i}`} className={styles.gateway}>
              <title>{`${from.name} → ${g.name || "?"} (${g.regionName || "unknown region"})`}</title>
              <circle
                className={styles.gatewayDot}
                cx={from.x}
                cy={from.y}
                r={11}
                onClick={(e) => { e.stopPropagation(); if (g.regionName) onOpenRegion(g.regionName); }}
              />
            </g>
          );
        })}
        {data.systems.map((s) => {
          const v = overlayValue(s, overlay);
          const step = rampStep(v, max);
          const cls =
            overlay === "sov" && s.sov
              ? styles[`sov${sovColorIndex(s.sov.allianceId || s.sov.corporationId)}`]
              : overlay === "fw" && s.fw
                ? styles[`fw_${facKey(s.fw.occupierFactionId)}`]
                : overlay === "none"
                  ? styles[`sec_${s.secClass}`]
                  : styles[`ramp${step}`];
          const dotR = isCategorical(overlay) || overlay === "none" ? 5 : 4 + step * 0.7;
          return (
            <g
              key={s.id}
              className={`${styles.node} ${selectedId === s.id ? styles.nodeSelected : ""}`}
              {...longPress(s.id)}
              onClick={(e) => { e.stopPropagation(); onSelect(s.id); }}
              onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); onContext?.(s.id, e.clientX, e.clientY); }}
            >
              <title>
                {`${s.name} (${s.sec == null ? "?" : Number(s.sec).toFixed(1)})\n` +
                  `${s.shipKills} ship kills/h · ${s.jumps} jumps/h` +
                  (s.sov?.name ? `\nsov: ${s.sov.name}` : "") +
                  (s.fw ? `\nFW: ${factionName(s.fw.occupierFactionId)}${s.fw.contested === "Contested" ? " · contested" : ""}` : "")}
              </title>
              <circle
                className={`${styles.sysDot} ${cls}`}
                cx={s.x}
                cy={s.y}
                r={dotR}
              />
              {labels.has(s.id) && (
                <text
                  className={`${styles.sysLabel} ${selectedId === s.id ? styles.sysLabelOn : ""}`}
                  x={labels.get(s.id).x}
                  y={labels.get(s.id).y}
                  textAnchor={labels.get(s.id).anchor}
                  fontSize={labelSize}
                  strokeWidth={labelSize / 3}
                >
                  {s.name}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <MapControls
        zoomBy={zoomBy}
        reset={reset}
        showLabels={showLabels}
        onToggleLabels={onToggleLabels}
      />
    </div>
  );
}

function MapControls({ zoomBy, reset, showLabels, onToggleLabels }) {
  return (
    <div className={styles.mapControls}>
      <button className={styles.zoomBtn} onClick={() => zoomBy(0.7)} title="Zoom in" aria-label="Zoom in">+</button>
      <button className={styles.zoomBtn} onClick={() => zoomBy(1 / 0.7)} title="Zoom out" aria-label="Zoom out">−</button>
      <button
        className={`${styles.zoomBtn} ${styles.labelBtn} ${showLabels ? styles.labelBtnOn : ""}`}
        onClick={onToggleLabels}
        aria-pressed={showLabels}
        title={showLabels ? "Hide names" : "Show names"}
        aria-label="Toggle names"
      >
        Aa
      </button>
      <button className={styles.resetBtn} onClick={reset} title="Reset view">⤢ reset</button>
    </div>
  );
}

// --- side panels ---------------------------------------------------------

function SystemPanel({ auth, system, region, window: win, onClose }) {
  const s = system;
  // The stat list is read over whichever window the map is on — labelling it
  // "(1h)" while the 24h toggle is lit would misreport the numbers under it.
  const winLabel = win === "24h" ? "24h" : "1h";
  const killSeries = nodeSeries(region?.history, s.id, "kills");
  const trafficSeries = nodeSeries(region?.history, s.id, "traffic");
  const killDelta = seriesDelta(killSeries);
  const trafficDelta = seriesDelta(trafficSeries);

  return (
    <div className={styles.panel}>
      <div className={styles.panelHead}>
        <div>
          <div className={styles.panelTitle}>
            <span className={`${styles.secDot} ${styles[`sec_${s.secClass}`]}`} />
            {s.name}
          </div>
          <div className={styles.panelSub}>
            {region?.region.name}
            {s.constellation ? ` › ${s.constellation}` : ""} ·{" "}
            <span className={styles[`sec_text_${s.secClass}`]}>
              {s.sec == null ? "?" : Number(s.sec).toFixed(1)}
            </span>
          </div>
        </div>
        <button className={styles.btnGhost} onClick={onClose}>✕</button>
      </div>

      <dl className={styles.statList}>
        <div><dt>{`Ship kills (${winLabel})`}</dt><dd>{s.shipKills}</dd></div>
        <div><dt>{`Pod kills (${winLabel})`}</dt><dd>{s.podKills}</dd></div>
        <div><dt>{`NPC kills (${winLabel})`}</dt><dd>{s.npcKills}</dd></div>
        <div><dt>{`Ship jumps (${winLabel})`}</dt><dd>{s.jumps}</dd></div>
      </dl>

      {/* Only the busiest systems carry history (see MAP_HISTORY_TOP_N), which
          is also the only place an hour-by-hour shape says anything. */}
      {(killSeries || trafficSeries) && (
        <div className={styles.block}>
          <div className={styles.blockLabel}>Last 24h · hourly</div>
          <div className={styles.trendList}>
            <TrendRow label="Kills" series={killSeries} delta={killDelta} />
            <TrendRow label="Jumps" series={trafficSeries} delta={trafficDelta} />
          </div>
        </div>
      )}

      {s.sov && (
        <div className={styles.block}>
          <div className={styles.blockLabel}>Sovereignty</div>
          <div className={styles.blockBody}>{s.sov.name || `Alliance ${s.sov.allianceId}`}</div>
        </div>
      )}

      {s.fw && (
        <div className={styles.block}>
          <div className={styles.blockLabel}>Faction warfare</div>
          <div className={styles.blockBody}>
            <span className={styles[`fw_text_${facKey(s.fw.occupierFactionId)}`]}>
              {factionName(s.fw.occupierFactionId)}
            </span>
            {s.fw.contested === "Contested" && (
              <> · contested {s.fw.contestedAmount == null ? "" : `${(s.fw.contestedAmount * 100).toFixed(1)}%`}</>
            )}
            {s.fw.pirateFactionId && <> · ☠ insurgency</>}
          </div>
        </div>
      )}

      <div className={styles.links}>
        <SetDestination auth={auth} systemId={s.id} name={s.name} compact />
      </div>
      <div className={styles.links}>
        <a className={styles.btnGhost} href={`?tab=pvp&sys=${encodeURIComponent(s.name)}`}>
          PvP scan
        </a>
        {s.fw && (
          <a className={styles.btnGhost} href={`?tab=warzone&wsys=${encodeURIComponent(s.name)}`}>
            Warzone
          </a>
        )}
        <a
          className={styles.btnGhost}
          href={`https://zkillboard.com/system/${s.id}/`}
          target="_blank"
          rel="noreferrer"
        >
          zKill ↗
        </a>
        <a
          className={styles.btnGhost}
          href={`https://evemaps.dotlan.net/system/${encodeURIComponent(s.name)}`}
          target="_blank"
          rel="noreferrer"
        >
          Dotlan ↗
        </a>
      </div>
    </div>
  );
}

// One row of a ranked list: rank, name, value — over a bar sized against the
// list's own maximum, so the shape of the distribution reads at a glance
// instead of having to be inferred from twelve numbers. Magnitude rows also
// carry an hourly sparkline and a half-over-half delta when history has them.
//
// The bar takes the same ramp colour the node has on the map, so a row and the
// dot it refers to are recognisably the same thing; length carries the
// magnitude on its own, the colour is the cross-reference.
function LeaderRow({
  rank, name, value, pct, step, series, delta, swatch, title, onOpen, disabled,
}) {
  const Tag = onOpen ? "button" : "div";
  return (
    <Tag
      className={onOpen ? styles.leaderBtn : styles.leaderRow}
      onClick={onOpen}
      disabled={onOpen ? disabled : undefined}
      title={title}
      type={onOpen ? "button" : undefined}
    >
      <span
        className={`${styles.leaderBar} ${step == null ? styles.barCat : styles[`ramp${step}`]}`}
        style={{ width: `${pct}%` }}
        aria-hidden="true"
      />
      {rank != null && <span className={styles.leaderRank}>{rank}</span>}
      {swatch}
      <span className={styles.leaderName}>{name}</span>
      {series && (
        <span className={styles.leaderSpark}>
          <Sparkline values={series} width={44} height={13} />
        </span>
      )}
      {delta && (
        <span className={`${styles.leaderDelta} ${styles[`delta_${delta.dir}`]}`}>
          {fmtDelta(delta)}
        </span>
      )}
      <span className={styles.leaderVal}>{value}</span>
    </Tag>
  );
}

// Idle panel: a summary of the active overlay plus its legend. Magnitude
// overlays (kills/traffic) rank the top regions/systems; categorical ones
// (sov/FW) rank the holders instead — ranking systems by "1" says nothing.
// One metric's 24h shape in the system panel: a wider sparkline than the
// ranked list's, its half-over-half total, and the delta between them.
function TrendRow({ label, series, delta }) {
  if (!series) return null;
  const total = series.reduce((a, b) => a + b, 0);
  return (
    <div className={styles.trendRow}>
      <span className={styles.trendLabel}>{label}</span>
      <Sparkline
        values={series}
        width={104}
        height={18}
        title={`${label} per hour over the last ${series.length}h`}
      />
      <span className={styles.trendTotal}>{total}</span>
      {delta && (
        <span className={`${styles.leaderDelta} ${styles[`delta_${delta.dir}`]}`}>
          {fmtDelta(delta)}
        </span>
      )}
    </div>
  );
}

// Hover text for a ranked row: the number spelled out, what the sparkline is
// comparing (so the delta chip's "+41%" is never an unexplained percentage),
// and what clicking does.
function rowTitle(name, value, meta, delta, region) {
  const lines = [`${name} · ${value} ${meta.label.toLowerCase()}`];
  if (delta) {
    lines.push(
      delta.dir === "new"
        ? `Last ${delta.hours}h: ${delta.recent} · nothing in the ${delta.hours}h before`
        : `Last ${delta.hours}h: ${delta.recent} · prior ${delta.hours}h: ${delta.prior}`
    );
  }
  lines.push(region ? "Click to select on the map" : "Click to open the region");
  return lines.join("\n");
}

function SidePanel({ overlay, overview, region, onOpenRegion, onSelectSystem }) {
  const meta = OVERLAYS.find((o) => o.key === overlay) || OVERLAYS[0];
  const categorical = isCategorical(overlay);
  // Hourly series for whichever level is on screen; absent until the history
  // table has something to say, which the rows degrade around.
  const history = (region || overview)?.history || null;

  const ranked = useMemo(() => {
    if (categorical) return [];
    const src = region ? region.systems : overview.regions;
    return [...src]
      .map((r) => ({ item: r, v: overlayValue(r, overlay) }))
      .filter((r) => r.v > 0)
      .sort((a, b) => b.v - a.v)
      .slice(0, 12);
  }, [categorical, overlay, overview, region]);

  // Bars are scaled against the top row, not the whole map: the list is a
  // ranking of these twelve, and scaling to an off-list maximum would flatten
  // every bar in it.
  const rankedMax = ranked.length ? ranked[0].v : 0;
  const groupMax = (groups) => (groups.length ? groups[0].count : 0);

  // Holder breakdown only makes sense inside a region — region rows carry
  // counts across many holders, not one.
  const groups = useMemo(
    () => (categorical && region ? categoryBreakdown(region.systems, overlay).slice(0, 12) : []),
    [categorical, region, overlay]
  );

  const emptyNote =
    overlay === "sov"
      ? (region ? "No sovereignty here — this is empire space."
                : "Open a region to see who holds it.")
      : overlay === "fw"
        ? (region ? "No faction-warfare systems in this region."
                  : "Open a region to see its faction-warfare split.")
        : "Nothing to show for this overlay right now.";

  return (
    <div className={styles.sideStack}>
      {overlay !== "none" && (
        <div className={styles.panel}>
          <div className={styles.blockLabel}>
            {categorical
              ? `${meta.label} · ${overlay === "sov" ? "holders" : "militias"}`
              : `${meta.label} · top ${region ? "systems" : "regions"}`}
          </div>
          {categorical ? (
            groups.length === 0 ? (
              <div className={styles.panelSub}>{emptyNote}</div>
            ) : (
              <ul className={styles.leaderList}>
                {groups.map((g) => {
                  const label = overlay === "sov" ? g.label : factionName(g.key);
                  return (
                    <li key={g.key}>
                      <LeaderRow
                        name={label}
                        value={g.count}
                        pct={barPct(g.count, groupMax(groups))}
                        title={`${label} · ${g.count} of ${region.systems.length} systems`}
                        swatch={
                          <span
                            className={`${styles.legendSwatch} ${
                              overlay === "sov"
                                ? styles[`sovbg${sovColorIndex(g.key)}`]
                                : styles[`fw_${facKey(g.key)}`]
                            }`}
                          />
                        }
                      />
                    </li>
                  );
                })}
              </ul>
            )
          ) : ranked.length === 0 ? (
            <div className={styles.panelSub}>{emptyNote}</div>
          ) : (
            <ol className={styles.leaderList}>
              {ranked.map(({ item, v }, i) => {
                const series = nodeSeries(history, item.id, overlay);
                const delta = seriesDelta(series);
                return (
                  <li key={item.id}>
                    <LeaderRow
                      rank={i + 1}
                      name={item.name}
                      value={meta.format(v)}
                      pct={barPct(v, rankedMax)}
                      step={rampStep(v, rankedMax)}
                      series={series}
                      delta={delta}
                      title={rowTitle(item.name, v, meta, delta, region)}
                      onOpen={region
                        ? () => onSelectSystem(item.id)
                        : () => onOpenRegion(item.name)}
                    />
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      )}

      <div className={styles.panel}>
        <div className={styles.blockLabel}>Legend</div>
        <div className={styles.legendList}>
          {overlay === "none" ? (
            ["high", "low", "null"].map((c) => (
              <div key={c}>
                <span className={`${styles.legendSwatch} ${styles[`secbg_${c}`]}`} />
                {" "}{c === "high" ? "high-sec" : c === "low" ? "low-sec" : "null-sec"}
              </div>
            ))
          ) : overlay === "sov" ? (
            <div className={styles.panelSub}>
              Color groups systems by sovereignty holder, so blocs read as
              contiguous space; gray is unclaimed or empire space.
            </div>
          ) : overlay === "fw" ? (
            [500003, 500002, 500001, 500004].map((f) => (
              <div key={f}>
                <span className={`${styles.legendSwatch} ${styles[`fw_${facKey(f)}`]}`} />
                {" "}{factionName(f)}
              </div>
            ))
          ) : (
            <div className={styles.rampLegend}>
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <span key={i} className={`${styles.rampSwatch} ${styles[`ramp${i}`]}`} />
              ))}
              <span className={styles.panelSub}>none → most</span>
            </div>
          )}
          <div className={styles.legendHint}>
            {region
              ? "Click a system for detail · ◌ marks a gate out of the region · drag to pan · scroll to zoom"
              : "Click a region to open it · drag to pan · scroll to zoom"}
          </div>
        </div>
      </div>
    </div>
  );
}
