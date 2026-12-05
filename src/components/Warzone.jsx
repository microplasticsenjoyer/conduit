import React, { useState, useEffect, useCallback, useRef, useMemo } from "react";
import styles from "./Warzone.module.css";
import { PageActions } from "./PageHeader.jsx";
import Sparkline from "./Sparkline.jsx";
import SetDestination, { MapContextMenu } from "./SetDestination.jsx";
import { timeAgo } from "../lib/format.js";
import { usePanZoom } from "../lib/usePanZoom.js";
import { useLongPress } from "../lib/useLongPress.js";
import { useVisibleInterval } from "../lib/visiblePoll.js";
import {
  facKey,
  factionName,
  summarizeHoldings,
  empireAdvantage,
} from "./warzoneFactions.js";

// Faction-warfare warzone map with the pirate-insurgency overlay
// (corruption/suppression) — data CCP only exposes via its Frontlines
// endpoints, not ESI. The map is the same 2D layout the in-game / Frontlines
// map uses: territory polygons tinted by occupier, jump lines, and per-system
// rings for contested % and corruption/suppression. Click a system for the
// detail panel; ?wsys=<name> deep-links a selection.
//
// Both warzones (Amarr/Minmatar and Caldari/Gallente) render from the same
// code — the API echoes the zone's faction pair and everything faction-shaped
// is driven off that. Each zone is its own coordinate space, so switching
// refetches and resets the viewport; ?wz=<key> deep-links the choice.

const DEFAULT_WARZONE = "amarr-minmatar";

const REFRESH_MS = 5 * 60 * 1000; // server cache absorbs these (15m TTL)

// Map-space sizes (the layout canvas is ~11100×11500 units; adjacent systems
// sit ~250-600 units apart).
const R_NODE = 52;        // base system dot
const R_CONTESTED = 78;   // contested-arc ring
const R_CORRUPTION = 102; // insurgency rings
const R_SUPPRESSION = 124;

function secClass(sec) {
  if (sec >= 0.45) return "high";
  if (sec > 0.0) return "low";
  return "null";
}
function pct(v, digits = 2) {
  return v == null ? "—" : `${(v * 100).toFixed(digits)}%`;
}

// A ring arc showing `frac` (0-1) of a circle, starting at 12 o'clock.
function RingArc({ cx, cy, r, frac, className, width = 26 }) {
  const f = Math.max(0, Math.min(1, frac || 0));
  if (f <= 0) return null;
  const c = 2 * Math.PI * r;
  return (
    <circle
      className={className}
      cx={cx} cy={cy} r={r}
      fill="none"
      strokeWidth={width}
      strokeDasharray={`${f * c} ${c}`}
      transform={`rotate(-90 ${cx} ${cy})`}
      strokeLinecap={f < 1 ? "round" : "butt"}
    />
  );
}

export default function Warzone({ auth }) {
  const [warzone, setWarzone] = useState(
    () => new URLSearchParams(window.location.search).get("wz") || DEFAULT_WARZONE
  );
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  // Right-click menu on a system: { id, x, y } in viewport pixels, or null.
  const [ctx, setCtx] = useState(null);
  // Bumped to ask the map to recentre on a system (jump search / movers /
  // deep link). Distinct from selection so clicking a node on the map doesn't
  // yank the viewport around. The nonce makes repeat jumps to the same id fire.
  const [focusReq, setFocusReq] = useState(null);

  const jumpToSystem = useCallback((id) => {
    if (id == null) return;
    setSelectedId(id);
    setFocusReq({ id, n: Date.now() });
  }, []);

  const pendingWsysRef = useRef(
    new URLSearchParams(window.location.search).get("wsys")
  );
  // A ?wsys= name is only searched against the loaded zone. If it misses, we
  // hop to the other warzone once before giving up, so a shared link to a
  // Caldari/Gallente system still lands even without a ?wz=.
  const wsysFallbackRef = useRef(true);

  const load = useCallback(async (silent = false) => {
    if (!silent) { setLoading(true); setError(null); }
    try {
      const token = await auth.getAccessToken();
      const res = await fetch(`/api/warzone/map?wz=${encodeURIComponent(warzone)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Failed to load warzone");
      setData(body);
    } catch (err) {
      if (!silent) setError(err.message);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [auth, warzone]);

  useEffect(() => { load(); }, [load]);
  // Silent refresh, paused while the browser tab is hidden.
  useVisibleInterval(() => load(true), REFRESH_MS);

  // Switching warzone means a different coordinate space and a different
  // system set — drop the old map and selection rather than showing one zone's
  // data under the other's header while the refetch lands.
  const switchWarzone = useCallback((key) => {
    setWarzone((cur) => (cur === key ? cur : key));
    setData((cur) => (cur && cur.warzone === key ? cur : null));
    setSelectedId(null);
    setFocusReq(null);
  }, []);

  // Everything selectable, by id.
  const allSystems = useMemo(() => {
    if (!data) return new Map();
    const m = new Map();
    for (const s of data.systems) m.set(s.id, { ...s, external: false });
    for (const s of data.external) m.set(s.id, { ...s, external: true });
    return m;
  }, [data]);

  // Resolve the ?wsys= deep link once data is in. A miss falls through to the
  // other warzone once (see wsysFallbackRef) before the pending name is
  // dropped, so a link without a ?wz= still finds its system.
  useEffect(() => {
    if (!data || !pendingWsysRef.current) return;
    const want = pendingWsysRef.current.toLowerCase();
    for (const s of allSystems.values()) {
      if ((s.name || "").toLowerCase() === want) {
        pendingWsysRef.current = null;
        jumpToSystem(s.id);
        return;
      }
    }
    const other = (data.warzones || []).find((w) => w.key !== data.warzone);
    if (other && wsysFallbackRef.current) {
      wsysFallbackRef.current = false;
      switchWarzone(other.key);
      return;
    }
    pendingWsysRef.current = null;
  }, [data, allSystems, jumpToSystem, switchWarzone]);

  // Reflect the warzone + selection in the URL so a view is sharable.
  useEffect(() => {
    if (!data) return;
    try {
      const params = new URLSearchParams(window.location.search);
      params.set("tab", "warzone");
      params.set("wz", data.warzone);
      const name = selectedId != null ? allSystems.get(selectedId)?.name : null;
      if (name) params.set("wsys", name); else params.delete("wsys");
      window.history.replaceState({}, "", `?${params.toString()}`);
    } catch {}
  }, [data, selectedId, allSystems]);

  // Neighbour lookup from the jump lines (for the panel's connections list).
  const neighbours = useMemo(() => {
    const m = new Map();
    for (const j of data?.jumps || []) {
      const a = j?.from?.sol, b = j?.to?.sol;
      if (!a || !b) continue;
      if (!m.has(a)) m.set(a, []);
      if (!m.has(b)) m.set(b, []);
      m.get(a).push(b);
      m.get(b).push(a);
    }
    return m;
  }, [data]);

  // Header summary: systems held + contested counts, per empire faction of
  // whichever warzone is open.
  const summary = useMemo(
    () => (data ? summarizeHoldings(data.systems, data.factions) : null),
    [data]
  );

  const selected = selectedId != null ? allSystems.get(selectedId) : null;
  const zones = data?.warzones || [];
  // The server allowlists ?wz=, so a junk value silently resolves to the
  // default — highlight the zone it actually served, not what we asked for.
  const activeZone = data?.warzone || warzone;

  return (
    <div className={styles.wrap}>
      <PageActions>
        <div className={styles.topActions}>
          {zones.length > 1 && (
            <div className={styles.zonePicker} role="group" aria-label="Warzone">
              {zones.map((z) => (
                <button
                  key={z.key}
                  type="button"
                  className={`${styles.zoneBtn} ${z.key === activeZone ? styles.zoneBtnOn : ""}`}
                  aria-pressed={z.key === activeZone}
                  onClick={() => switchWarzone(z.key)}
                >
                  {z.label}
                </button>
              ))}
            </div>
          )}
          {data?.statusUpdatedAt && (
            <span className={styles.updated}>
              updated {timeAgo(data.statusUpdatedAt)}
              {data.stale && <span className={styles.stale}> · stale</span>}
            </span>
          )}
          <button className={styles.btnGhost} onClick={() => load()} disabled={loading}>
            {loading ? "⟳ refreshing…" : "⟳ refresh"}
          </button>
        </div>
      </PageActions>

      {loading && (
        <div className={styles.progressTrack} role="progressbar" aria-label="Refreshing warzone data">
          <div className={styles.progressBar} />
        </div>
      )}

      {error && <div className={styles.error}>⚠ {error}</div>}
      {loading && !data && (
        <div
          className={`skeletonRow ${styles.skeletonMap}`}
          aria-busy="true"
          aria-label="Loading warzone map"
        />
      )}

      {data && summary && (
        <div className={styles.summary}>
          {summary.held.map((h, i) => (
            <React.Fragment key={h.factionId}>
              {i > 0 && <span className={styles.sumDim}>/</span>}
              <span className={styles[`sum_${facKey(h.factionId)}`]}>
                {factionName(h.factionId)} {h.count}
              </span>
            </React.Fragment>
          ))}
          <span className={styles.sumDim}>systems held · {summary.contested} contested</span>
          {data.campaigns.map((c) => (
            <span key={c.campaignId} className={styles.campaign}>
              ☠ {factionName(c.pirateFactionId)} insurgency
              {c.origin && <> · FOB <strong>{c.origin.name}</strong></>}
              {" · "}{c.systemIds.length} systems
            </span>
          ))}
          {data.campaigns.length === 0 && (
            <span className={styles.sumDim}>· no active insurgency</span>
          )}
        </div>
      )}

      {data && (
        <div className={styles.body}>
          {/* Keyed on the warzone: each zone is its own coordinate space, so a
              switch must drop the map's viewport and drag state rather than
              carry them into a differently-sized canvas. */}
          <WarzoneMap
            key={data.warzone}
            data={data}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onContext={(id, x, y) => { setSelectedId(id); setCtx({ id, x, y }); }}
            focusReq={focusReq}
            systems={[...allSystems.values()]}
            onJump={jumpToSystem}
          />
          {ctx && allSystems.get(ctx.id) && (
            <MapContextMenu
              auth={auth}
              systemId={ctx.id}
              name={allSystems.get(ctx.id).name}
              x={ctx.x}
              y={ctx.y}
              onClose={() => setCtx(null)}
              extra={[
                { label: "⚔ PvP scan here", href: `?tab=pvp&sys=${encodeURIComponent(allSystems.get(ctx.id).name)}` },
                { label: "Dotlan ↗", href: `https://evemaps.dotlan.net/system/${encodeURIComponent(allSystems.get(ctx.id).name)}`, external: true },
                { label: "zKill ↗", href: `https://zkillboard.com/system/${ctx.id}/`, external: true },
              ]}
            />
          )}
          {selected ? (
            <SystemPanel
              auth={auth}
              system={selected}
              factions={data.factions}
              neighbours={(neighbours.get(selected.id) || [])
                .map((id) => allSystems.get(id))
                .filter(Boolean)}
              campaigns={data.campaigns}
              onSelect={jumpToSystem}
              onClose={() => setSelectedId(null)}
            />
          ) : (
            <div className={styles.sideStack}>
              <MoversPanel systems={data.systems} onSelect={jumpToSystem} />
              <Legend campaigns={data.campaigns} factions={data.factions} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// Type-ahead that recentres the map on a named system. Lives in the top bar
// so the map itself stays uncluttered. Picking a suggestion (exact name match)
// jumps immediately; Enter also resolves the current text.
function JumpSearch({ systems, onJump }) {
  const [q, setQ] = useState("");

  const names = useMemo(
    () => systems.map((s) => s.name).filter(Boolean).sort(),
    [systems]
  );
  const byName = useMemo(() => {
    const m = new Map();
    for (const s of systems) if (s.name) m.set(s.name.toLowerCase(), s.id);
    return m;
  }, [systems]);

  const tryJump = (value) => {
    const id = byName.get((value || "").trim().toLowerCase());
    if (id == null) return false;
    onJump(id);
    setQ("");
    return true;
  };

  return (
    <form
      className={styles.jumpForm}
      onSubmit={(e) => { e.preventDefault(); tryJump(q); }}
    >
      <input
        className={styles.jumpInput}
        value={q}
        onChange={(e) => {
          const v = e.target.value;
          setQ(v);
          // Selecting from the datalist fills an exact name — jump at once.
          if (byName.has(v.trim().toLowerCase())) tryJump(v);
        }}
        placeholder="⌕ jump to system…"
        list="warzone-system-jump"
        spellCheck={false}
        autoComplete="off"
        aria-label="Jump to system"
      />
      <datalist id="warzone-system-jump">
        {names.map((n) => <option key={n} value={n} />)}
      </datalist>
    </form>
  );
}

function WarzoneMap({ data, selectedId, onSelect, onContext, focusReq, systems, onJump }) {
  const { w, h } = data.size || { w: 11095, h: 11524 };
  // Shared pan/zoom (src/lib/usePanZoom.js) — the wheel/pointer handling has
  // two non-obvious workarounds documented there; don't reimplement it here.
  const { vb, svgRef, handlers, zoomBy, reset, focusOn } = usePanZoom({ w, h });
  // Touch has no right-click: a long press on a system opens the same menu.
  const longPress = useLongPress((id, x, y) => onContext?.(id, x, y));

  // Coordinate lookup for every selectable system, for the jump-to recentre.
  const coords = useMemo(() => {
    const m = new Map();
    for (const s of data.systems) m.set(s.id, s);
    for (const s of data.external) m.set(s.id, s);
    return m;
  }, [data]);

  // Recentre + zoom onto a system when something asks the map to "jump" to it
  // (jump search, movers, deep link). Keyed on the nonce so a repeat jump to
  // the already-selected system still re-centres.
  useEffect(() => {
    if (!focusReq) return;
    const s = coords.get(focusReq.id);
    if (!s) return;
    focusOn(s.x, s.y);
  }, [focusReq, coords, focusOn]);

  // Show full names once zoomed past ~half the map width.
  const zoomedIn = vb.w < w * 0.55;
  const fobIds = new Set(data.campaigns.map((c) => c.origin?.id).filter(Boolean));

  const node = (s, external) => {
    const live = s.live;
    const occ = facKey(live?.occupierFactionId);
    const ins = live?.insurgency;
    const label = zoomedIn || external ? s.name : (s.name || "").slice(0, 2);
    return (
      <g
        key={s.id}
        className={`${styles.node} ${external ? styles.nodeExternal : ""} ${selectedId === s.id ? styles.nodeSelected : ""}`}
        {...longPress(s.id)}
        onClick={(e) => { e.stopPropagation(); onSelect(s.id); }}
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); onContext?.(s.id, e.clientX, e.clientY); }}
      >
        <title>
          {s.name}
          {live?.occupierFactionId ? ` — ${factionName(live.occupierFactionId)}` : ""}
          {live?.contestedAmount > 0 ? ` · contested ${pct(live.contestedAmount)}` : ""}
          {ins ? ` · corruption ${ins.corruptionPct ?? 0}% (${ins.corruptionState ?? 0}) / suppression ${ins.suppressionPct ?? 0}% (${ins.suppressionState ?? 0})` : ""}
        </title>
        {/* generous invisible hit area */}
        <circle cx={s.x} cy={s.y} r={R_SUPPRESSION + 40} fill="transparent" stroke="none" />
        {ins && (
          <>
            <circle className={styles.ringTrack} cx={s.x} cy={s.y} r={R_CORRUPTION} />
            <RingArc cx={s.x} cy={s.y} r={R_CORRUPTION} frac={(ins.corruptionPct ?? 0) / 100} className={styles.ringCorruption} />
            <circle className={styles.ringTrack} cx={s.x} cy={s.y} r={R_SUPPRESSION} />
            <RingArc cx={s.x} cy={s.y} r={R_SUPPRESSION} frac={(ins.suppressionPct ?? 0) / 100} className={styles.ringSuppression} />
          </>
        )}
        {live?.contestedAmount > 0 && (
          <RingArc cx={s.x} cy={s.y} r={R_CONTESTED} frac={live.contestedAmount} className={styles.ringContested} />
        )}
        <circle
          className={`${styles.dot} ${styles["dot_" + occ]}`}
          cx={s.x} cy={s.y} r={external ? R_NODE * 0.7 : R_NODE}
        />
        {fobIds.has(s.id) && (
          <path
            className={styles.fob}
            d={`M ${s.x} ${s.y - R_NODE - 64} l 44 44 l -44 44 l -44 -44 Z`}
          />
        )}
        <text className={styles.label} x={s.x} y={s.y + R_SUPPRESSION + 110}>{label}</text>
      </g>
    );
  };

  return (
    <div className={styles.mapWrap}>
      <JumpSearch systems={systems} onJump={onJump} />
      <svg
        ref={svgRef}
        className={styles.map}
        viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
        {...handlers}
      >
        {/* territory polygons */}
        {data.systems.map((s) =>
          s.polygon ? (
            <path
              key={`poly-${s.id}`}
              className={`${styles.territory} ${styles["terr_" + facKey(s.live?.occupierFactionId)]} ${s.live?.insurgency ? styles.terrInsurgency : ""}`}
              d={s.polygon}
              onClick={(e) => { e.stopPropagation(); onSelect(s.id); }}
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); onContext?.(s.id, e.clientX, e.clientY); }}
            />
          ) : null
        )}
        {/* jump lines */}
        {data.jumps.map((j, i) => (
          <line
            key={i}
            className={styles.jump}
            x1={j.from?.x} y1={j.from?.y}
            x2={j.to?.x} y2={j.to?.y}
          />
        ))}
        {data.external.map((s) => node(s, true))}
        {data.systems.map((s) => node(s, false))}
      </svg>
      <div className={styles.mapControls}>
        <button className={styles.zoomBtn} onClick={() => zoomBy(0.7)} title="Zoom in" aria-label="Zoom in">+</button>
        <button className={styles.zoomBtn} onClick={() => zoomBy(1.0 / 0.7)} title="Zoom out" aria-label="Zoom out">−</button>
        <button className={styles.resetBtn} onClick={reset} title="Reset view">⤢ reset</button>
      </div>
    </div>
  );
}

function StatePips({ state }) {
  const n = Math.max(0, Math.min(5, state ?? 0));
  return (
    <span className={styles.pips} title={`stage ${n} of 5`}>
      {Array.from({ length: 5 }, (_, i) => (
        <span key={i} className={i < n ? styles.pipOn : styles.pipOff}>●</span>
      ))}
    </span>
  );
}

function DeltaCell({ value, suffix = "pp" }) {
  if (value == null) return <span className={styles.deltaNone} title="no history yet">—</span>;
  if (value === 0) return <span className={styles.deltaFlat}>0.00</span>;
  const cls = value > 0 ? styles.deltaUp : styles.deltaDown;
  return (
    <span className={cls}>
      {value > 0 ? "▲" : "▼"}{Math.abs(value).toFixed(2)}{suffix}
    </span>
  );
}

// Bar + 15m/1h/24h delta row for one metric (contested / corruption /
// suppression). `scale` maps the raw value to 0-100 for the bar width.
function MetricRow({ label, value, deltas, barClass, scale = 1, pips = null }) {
  const v = value == null ? null : value * scale;
  return (
    <div className={styles.metric}>
      <div className={styles.metricHead}>
        <span className={styles.metricLabel}>{label}</span>
        {pips}
        <span className={styles.metricValue}>{v == null ? "—" : `${v.toFixed(2)}%`}</span>
      </div>
      <div className={styles.bar}>
        <span className={`${styles.barFill} ${barClass}`} style={{ width: `${Math.min(100, v ?? 0)}%` }} />
      </div>
      <div className={styles.deltaRow}>
        <span>15m <DeltaCell value={deltas?.d15 == null ? null : deltas.d15 * scale} /></span>
        <span>1h <DeltaCell value={deltas?.d1h == null ? null : deltas.d1h * scale} /></span>
        <span>24h <DeltaCell value={deltas?.d24h == null ? null : deltas.d24h * scale} /></span>
      </div>
    </div>
  );
}

function SystemPanel({ auth, system, factions, neighbours, campaigns, onSelect, onClose }) {
  const [trend, setTrend] = useState(null);
  const [span, setSpan] = useState(86400);

  const live = system.live;
  const ins = live?.insurgency;
  const deltas = system.deltas;

  useEffect(() => {
    let cancelled = false;
    setTrend(null);
    (async () => {
      try {
        const token = await auth.getAccessToken();
        const res = await fetch(`/api/warzone/history?sysId=${system.id}&span=${span}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) return;
        const body = await res.json();
        if (!cancelled) setTrend(body.points || []);
      } catch { /* trends are best-effort */ }
    })();
    return () => { cancelled = true; };
  }, [auth, system.id, span]);

  const series = (key) => (trend || []).map((p) => p[key]).filter((v) => v != null);
  const contestedSeries = series("contested").map((v) => v * 100);
  const corruptionSeries = series("corruption");
  const suppressionSeries = series("suppression");

  const campaign = ins ? campaigns.find((c) => c.campaignId === ins.campaignId) : null;
  const occupied = live?.occupierFactionId && live.occupierFactionId !== live.ownerFactionId;

  // Empire advantage entries only (the feed sometimes carries pirate rows).
  const advantage = empireAdvantage(live?.advantage, factions);

  return (
    <div className={styles.panel}>
      <div className={styles.panelHead}>
        <div>
          <div className={styles.panelTitle}>
            <span className={`${styles.occDot} ${styles["occ_" + facKey(live?.occupierFactionId)]}`} />
            {system.name}
          </div>
          <div className={styles.panelSub}>
            {system.region}{system.constellation ? ` › ${system.constellation}` : ""} ·{" "}
            <span className={styles["sec_" + secClass(system.sec)]}>
              {system.sec != null ? Number(system.sec).toFixed(2) : "?"}
            </span>
          </div>
        </div>
        <button className={styles.btnGhost} onClick={onClose}>✕</button>
      </div>

      {live ? (
        <>
          <div className={styles.ownerRow}>
            <span>Owner <strong className={styles["fac_" + facKey(live.ownerFactionId)]}>{factionName(live.ownerFactionId)}</strong></span>
            <span>Occupier <strong className={styles["fac_" + facKey(live.occupierFactionId)]}>{factionName(live.occupierFactionId)}</strong></span>
            {occupied && <span className={styles.occupiedTag}>OCCUPIED</span>}
          </div>

          {live.contestedAmount != null && (
            <MetricRow
              label={live.contested === "Contested" ? "Contested" : "Contested (idle)"}
              value={live.contestedAmount}
              scale={100}
              deltas={deltas?.contested}
              barClass={styles.barContested}
            />
          )}
          {contestedSeries.length > 1 && (
            <div className={styles.trendRow}>
              <Sparkline values={contestedSeries} width={170} height={26} title="contested %" />
            </div>
          )}

          {advantage.length > 0 && (
            <div className={styles.advRow}>
              {advantage.map((a) => (
                <span
                  key={a.factionID}
                  title={`terrain ${a.terrainAmount ?? 0} + dynamic ${a.dynamicAmount ?? 0}`}
                >
                  {factionName(a.factionID)} advantage <strong>{a.totalAmount ?? 0}</strong>
                </span>
              ))}
            </div>
          )}

          {ins && (
            <div className={styles.insBlock}>
              <div className={styles.insHead}>
                ☠ {factionName(ins.pirateFactionId)} insurgency
                {campaign?.origin && <span className={styles.panelSub}> · FOB {campaign.origin.name}</span>}
              </div>
              <MetricRow
                label="Corruption"
                value={ins.corruptionPct}
                deltas={deltas?.corruption}
                barClass={styles.barCorruption}
                pips={<StatePips state={ins.corruptionState} />}
              />
              {corruptionSeries.length > 1 && (
                <div className={styles.trendRow}>
                  <Sparkline values={corruptionSeries} width={170} height={26} title="corruption %" />
                </div>
              )}
              <MetricRow
                label="Suppression"
                value={ins.suppressionPct}
                deltas={deltas?.suppression}
                barClass={styles.barSuppression}
                pips={<StatePips state={ins.suppressionState} />}
              />
              {suppressionSeries.length > 1 && (
                <div className={styles.trendRow}>
                  <Sparkline values={suppressionSeries} width={170} height={26} title="suppression %" />
                </div>
              )}
            </div>
          )}

          <div className={styles.spanRow}>
            trend window:
            {[86400, 604800].map((s) => (
              <button
                key={s}
                className={`${styles.spanBtn} ${span === s ? styles.spanOn : ""}`}
                onClick={() => setSpan(s)}
              >{s === 86400 ? "24h" : "7d"}</button>
            ))}
            {trend != null && trend.length === 0 && (
              <span className={styles.deltaNone}>no history yet</span>
            )}
          </div>
        </>
      ) : (
        <div className={styles.panelSub}>Not a faction-warfare system — no live data.</div>
      )}

      {neighbours.length > 0 && (
        <div className={styles.connections}>
          <div className={styles.connLabel}>Connections</div>
          {neighbours.map((n) => (
            <button key={n.id} className={styles.connBtn} onClick={() => onSelect(n.id)}>
              <span className={`${styles.occDot} ${styles["occ_" + facKey(n.live?.occupierFactionId)]}`} />
              {n.name}
              {n.live?.contestedAmount > 0 && (
                <span className={styles.connPct}>{pct(n.live.contestedAmount, 1)}</span>
              )}
            </button>
          ))}
        </div>
      )}

      <div className={styles.linksRow}>
        <SetDestination auth={auth} systemId={system.id} name={system.name} compact />
      </div>
      <div className={styles.linksRow}>
        <a className={styles.btnGhost} href={`https://evemaps.dotlan.net/system/${encodeURIComponent(system.name)}`} target="_blank" rel="noreferrer">dotlan ↗</a>
        <a className={styles.btnGhost} href={`https://zkillboard.com/system/${system.id}/`} target="_blank" rel="noreferrer">zKill ↗</a>
      </div>
    </div>
  );
}

// "Recent movers" — the idle side-panel state. Surfaces the systems whose
// contested / corruption / suppression numbers shifted the most over the chosen
// horizon, so heating-up systems are visible without hunting around the map.
// Deltas are already in the map payload (computeDeltas, functions/api/warzone/
// _data.js); this is purely a sort + present, no extra fetch.
const MOVER_METRICS = [
  { key: "contested",   label: "Contested",   deltaKey: "contested",   scale: 100, value: (s) => s.live?.contestedAmount },
  { key: "corruption",  label: "Corruption",  deltaKey: "corruption",  scale: 1,   value: (s) => s.live?.insurgency?.corruptionPct },
  { key: "suppression", label: "Suppression", deltaKey: "suppression", scale: 1,   value: (s) => s.live?.insurgency?.suppressionPct },
];
const MOVER_HORIZONS = [
  { key: "d15", label: "15m" },
  { key: "d1h", label: "1h" },
  { key: "d24h", label: "24h" },
];

function MoversPanel({ systems, onSelect }) {
  const [metricKey, setMetricKey] = useState("contested");
  const [horizon, setHorizon] = useState("d1h");
  const metric = MOVER_METRICS.find((m) => m.key === metricKey);
  const horizonLabel = MOVER_HORIZONS.find((h) => h.key === horizon).label;

  const movers = useMemo(() => {
    const list = [];
    for (const s of systems) {
      const raw = s.deltas?.[metric.deltaKey]?.[horizon];
      if (raw == null || raw === 0) continue;
      list.push({ s, delta: raw * metric.scale, value: metric.value(s) });
    }
    // Biggest absolute swing first — the loudest systems float to the top.
    list.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
    return list.slice(0, 10);
  }, [systems, metric, horizon]);

  // Distinguish "nothing moved" from "history hasn't accumulated yet".
  const hasHistory = useMemo(
    () => systems.some((s) => s.deltas?.[metric.deltaKey]?.[horizon] != null),
    [systems, metric, horizon]
  );

  return (
    <div className={styles.panel}>
      <div className={styles.connLabel}>Recent movers</div>
      <div className={styles.moverControls}>
        <div className={styles.moverToggle}>
          {MOVER_METRICS.map((m) => (
            <button
              key={m.key}
              className={`${styles.spanBtn} ${metricKey === m.key ? styles.spanOn : ""}`}
              onClick={() => setMetricKey(m.key)}
            >{m.label}</button>
          ))}
        </div>
        <div className={styles.moverToggle}>
          {MOVER_HORIZONS.map((h) => (
            <button
              key={h.key}
              className={`${styles.spanBtn} ${horizon === h.key ? styles.spanOn : ""}`}
              onClick={() => setHorizon(h.key)}
            >{h.label}</button>
          ))}
        </div>
      </div>

      {movers.length === 0 ? (
        <div className={styles.legendHint}>
          {hasHistory
            ? `No ${metric.label.toLowerCase()} change over the last ${horizonLabel}.`
            : "Deltas build up while the tab stays open — check back once a few snapshots have accumulated."}
        </div>
      ) : (
        <div className={styles.moverList}>
          {movers.map(({ s, delta, value }) => (
            <button
              key={s.id}
              className={styles.moverRow}
              onClick={() => onSelect(s.id)}
              title={`Jump to ${s.name}`}
            >
              <span className={`${styles.occDot} ${styles["occ_" + facKey(s.live?.occupierFactionId)]}`} />
              <span className={styles.moverName}>{s.name}</span>
              <span className={styles.moverNow}>{value == null ? "—" : `${(value * metric.scale).toFixed(1)}%`}</span>
              <span className={styles.moverDelta}><DeltaCell value={delta} /></span>
            </button>
          ))}
        </div>
      )}
      <div className={styles.legendHint}>Click a system to jump to it on the map.</div>
    </div>
  );
}

function Legend({ campaigns, factions = [] }) {
  return (
    <div className={styles.panel}>
      <div className={styles.connLabel}>Legend</div>
      <div className={styles.legendList}>
        {factions.map((f) => (
          <div key={f}>
            <span className={`${styles.legendSwatch} ${styles["terr_" + facKey(f)]}`} />
            {" "}{factionName(f)} territory
          </div>
        ))}
        <div><span className={`${styles.legendRing} ${styles.legendContested}`} /> contested %</div>
        <div><span className={`${styles.legendRing} ${styles.legendCorruption}`} /> corruption %</div>
        <div><span className={`${styles.legendRing} ${styles.legendSuppression}`} /> suppression %</div>
        <div><span className={styles.legendFob}>◆</span> insurgency FOB</div>
      </div>
      {campaigns.map((c) => (
        <div key={c.campaignId} className={styles.legendCampaign}>
          <div className={styles.insHead}>☠ {factionName(c.pirateFactionId)} insurgency</div>
          <div className={styles.panelSub}>
            {c.origin && <>FOB {c.origin.name} · </>}
            {c.systemIds.length} systems
            {c.corruptionThreshold != null && <> · corruption threshold {c.corruptionThreshold}</>}
          </div>
          {c.offMapSystems.length > 0 && (
            <div className={styles.panelSub}>
              off-map: {c.offMapSystems.map((s) => s.name).join(", ")}
            </div>
          )}
        </div>
      ))}
      <div className={styles.legendHint}>
        Click a system for detail · drag to pan · scroll to zoom
      </div>
    </div>
  );
}
