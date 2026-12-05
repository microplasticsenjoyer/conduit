import React, { useState, useEffect, useCallback, useRef } from "react";
import StatTile from "./StatTile.jsx";
import InfoTip from "./InfoTip.jsx";
import styles from "./Killboard.module.css";
import SkeletonRows from "./SkeletonRows.jsx";
import CorpPvpStats from "./CorpPvpStats.jsx";
import FitWheel from "./FitWheel.jsx";
import KillLocation from "./KillLocation.jsx";
import KillRecords from "./KillRecords.jsx";
import KillLookup from "./KillLookup.jsx";
import ActivityChart from "./ActivityChart.jsx";
import ActivityHeatmap from "./ActivityHeatmap.jsx";
import RingGauge from "./RingGauge.jsx";
import Butterfly from "./Butterfly.jsx";
import { timeAgo, fmtIsk, fmtDate } from "../lib/format.js";
import { buildEft, collapseFitItems, ATTACKERS_VISIBLE } from "./killboardFit.js";
import { fmtSec } from "./killboardMap.js";
import { showToast } from "../lib/toast.js";
import { parseEnt, entParam, sameEnt } from "./killLookupLogic.js";
import { KB_VIEWS, KB_WINDOWS, KB_DEFAULT_WINDOW, clampKbWindow, groupFeedByDay, dayLabel, iskTier, feedQuery } from "./killboardLogic.js";

// Killboard tab — the corp's single PvP hub, reading our in-house killmail store.
// Views (URL-routed via replaceState, like Forum): Overview (the corp PvP stats
// dashboard) · Lookup (any pilot, corp or alliance, from a public killboard —
// the one view that is not our own data) · Feed (kills/losses) · Records
// (all-time hall of fame) · a killmail Detail drill-down · a Pilot page.

// EVE image server (external host — fine in the app; CSP only gates artifacts).
const IMG = "https://images.evetech.net";
const shipRender = (id, s = 256) => `${IMG}/types/${id}/render?size=${s}`;
const itemIcon = (id, s = 32) => `${IMG}/types/${id}/icon?size=${s}`;
const portrait = (id, s = 64) => `${IMG}/characters/${id}/portrait?size=${s}`;
const corpLogo = (id, s = 32) => `${IMG}/corporations/${id}/logo?size=${s}`;

const SLOT_LABEL = {
  high: "High", med: "Mid", low: "Low", rig: "Rig", subsystem: "Subsystem",
  drone: "Drone Bay", cargo: "Cargo", other: "Other",
};

const intParam = (p, key) => {
  const n = parseInt(p.get(key), 10);
  return Number.isFinite(n) ? n : undefined;
};
// An id filter as the feed holds it. The URL carries the id only; the name
// arrives with the first page of results (`labels`).
const idFilter = (id) => (id ? { id, name: null } : undefined);

function readRoute() {
  const p = new URLSearchParams(window.location.search);
  const km = intParam(p, "km");
  const pilot = intParam(p, "pilot");
  if (km != null) return { view: "detail", km };
  if (pilot != null) return { view: "pilot", pilot, window: intParam(p, "window"), alts: p.get("alts") === "1" };
  const view = p.get("view");
  if (view === "feed") {
    return {
      view: "feed",
      shipClass: p.get("shipClass") || undefined,
      shipFilter: p.get("filter") || undefined,
      solo: p.get("solo") === "1" || undefined,
      system: idFilter(intParam(p, "system")),
      ship: idFilter(intParam(p, "ship")),
      fpilot: idFilter(intParam(p, "fpilot")),
    };
  }
  if (view === "records") return { view: "records" };
  if (view === "lookup") return { view: "lookup", ent: parseEnt(p.get("ent")) };
  return { view: "overview", window: intParam(p, "window") };
}

// The feed's filters → URL params (ids only; defaults stay out of the URL).
function feedParams(q, f) {
  q.set("view", "feed");
  if (f.shipClass) q.set("shipClass", f.shipClass);
  if (f.shipFilter && f.shipFilter !== "all") q.set("filter", f.shipFilter);
  if (f.solo) q.set("solo", "1");
  if (f.system?.id) q.set("system", f.system.id);
  if (f.ship?.id) q.set("ship", f.ship.id);
  if (f.fpilot?.id) q.set("fpilot", f.fpilot.id);
}

const VIEW_NAME = { overview: "overview", feed: "feed", records: "records", pilot: "pilot page" };

export default function Killboard({ auth, onNavigate }) {
  const [route, setRoute] = useState(readRoute);

  const api = useCallback(async (path) => {
    const token = await auth.getAccessToken();
    const r = await fetch(`/api/killboard${path}`, { headers: { Authorization: `Bearer ${token}` } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "Request failed");
    return j;
  }, [auth]);

  // In-tab navigation uses replaceState (no history stacking) — matches the app.
  const navigate = useCallback((next) => {
    setRoute(next);
    // A fresh Feed reports its own filters once it mounts.
    if (next.view === "feed") feedNow.current = null;
    const q = new URLSearchParams({ tab: "killboard" });
    if (next.view === "detail") q.set("km", next.km);
    else if (next.view === "pilot") {
      q.set("pilot", next.pilot);
      if (next.window) q.set("window", next.window);
      if (next.alts) q.set("alts", "1");
    } else if (next.view === "feed") {
      // Round-trip the feed's filters so a filtered view survives a reload and
      // can be shared.
      feedParams(q, next);
    } else if (next.view === "records") {
      q.set("view", "records");
    } else if (next.view === "lookup") {
      q.set("view", "lookup");
      const ent = entParam(next.ent);
      if (ent) q.set("ent", ent);
    } else if (next.window && next.window !== KB_DEFAULT_WINDOW) {
      // Overview: the window is part of the link, so a 30-day view survives a
      // reload. The default stays out of the URL.
      q.set("window", next.window);
    }
    window.history.replaceState({}, "", `?${q}`);
  }, []);

  // Where a drill-down was opened from, so "← Back" returns there instead of
  // always dumping you on the Feed — and so its label can say where it goes.
  const origin = useRef(null);
  // The Overview's window survives a trip to the Feed or Records and back.
  const lastWindow = useRef(route.view === "overview" ? route.window : undefined);
  const goOverview = () => navigate({ view: "overview", window: lastWindow.current });
  const goFeed = () => navigate({ view: "feed" });
  const goRecords = () => navigate({ view: "records" });
  // The Lookup: any pilot, corp or alliance. `ent` is { kind, id } or nothing
  // (the bare search box).
  const goLookup = (ent) => navigate({ view: "lookup", ent: ent ? { kind: ent.kind, id: Number(ent.id) } : null });
  const setWindow = (w) => { lastWindow.current = w; navigate({ view: "overview", window: w }); };
  // The Feed's filters as they are on screen. The Feed changes them without
  // touching route state (see syncFeedUrl), so `route` only knows the filters
  // it was OPENED with — returning to that would re-apply a chip the member
  // had cleared, or drop one they had added.
  const feedNow = useRef(null);
  const here = () => (route.view === "feed" && feedNow.current ? feedNow.current : route);
  const goKill = (km) => { origin.current = here(); navigate({ view: "detail", km }); };
  // `alts` folds in every character filed under the pilot's main — set when a
  // leaderboard row carrying a "+N" badge is clicked, so the page agrees with
  // the row it was opened from (0.107.0).
  const goPilot = (pilot, window, alts = false) => {
    if (route.view !== "pilot") origin.current = here();
    navigate({ view: "pilot", pilot, window, alts: !!alts });
  };
  const backTarget = origin.current && origin.current.view !== "detail" ? origin.current : { view: "feed" };
  const goBack = () => {
    origin.current = null;
    navigate(backTarget);
  };
  const backLabel = `← Back to ${VIEW_NAME[backTarget.view] || "feed"}`;
  // Open the Feed pre-filtered to a ship class (from the Overview's hull chart).
  const goShipClass = (shipClass, shipFilter) => navigate({ view: "feed", shipClass, shipFilter });
  // Open the Feed showing only solo kills (from the Overview's Solo tile).
  const goSolo = () => navigate({ view: "feed", shipFilter: "kills", solo: true });
  // Open the Feed filtered to one system (from the Overview's Top systems).
  const goSystem = (system) => navigate({ view: "feed", system });
  // The Feed owns its filter state and is keyed on it, so changing a filter
  // must rewrite the URL *without* touching route state — a setRoute here would
  // remount the Feed and throw away everything it had paged in.
  const syncFeedUrl = useCallback((f) => {
    const q = new URLSearchParams({ tab: "killboard" });
    const asRoute = { view: "feed", shipClass: f.shipClass || undefined, shipFilter: f.filter, solo: f.solo || undefined, system: f.system || undefined, ship: f.ship || undefined, fpilot: f.pilot || undefined };
    feedNow.current = asRoute;
    feedParams(q, asRoute);
    window.history.replaceState({}, "", `?${q}`);
  }, []);

  const feedKey = [route.shipClass, route.shipFilter, route.solo ? "solo" : "", route.system?.id, route.ship?.id, route.fpilot?.id].map((x) => x || "").join("-");

  const openView = {
    overview: goOverview,
    lookup: () => { if (route.view !== "lookup" || route.ent) goLookup(null); },
    feed: goFeed,
    records: goRecords,
  };

  return (
    <div className={styles.wrap}>
      <nav className={styles.nav}>
        {KB_VIEWS.map((v) => (
          <button key={v.view} type="button" className={route.view === v.view ? styles.navOn : styles.navBtn} onClick={openView[v.view]}>{v.label}</button>
        ))}
      </nav>

      {route.view === "overview" && (
        <CorpPvpStats auth={auth} window={route.window} onWindow={setWindow} onPilot={goPilot} onKill={goKill} onShipClass={goShipClass} onSolo={goSolo} onSystem={goSystem} onLookup={goLookup} onNavigate={onNavigate} />
      )}
      {route.view === "feed" && (
        <Feed
          key={feedKey}
          api={api}
          onKill={goKill}
          onPilot={goPilot}
          initial={{ filter: route.shipFilter || "all", shipClass: route.shipClass || null, solo: !!route.solo, system: route.system || null, ship: route.ship || null, pilot: route.fpilot || null }}
          onFilters={syncFeedUrl}
        />
      )}
      {route.view === "records" && <KillRecords api={api} onKill={goKill} />}
      {route.view === "lookup" && <KillLookup api={api} ent={route.ent} onEnt={(ent) => { if (!sameEnt(ent, route.ent)) goLookup(ent); }} onKill={goKill} />}
      {route.view === "detail" && <KillDetail api={api} killId={route.km} onBack={goBack} backLabel={backLabel} onPilot={goPilot} onNavigate={onNavigate} />}
      {route.view === "pilot" && <PilotPage api={api} charId={route.pilot} window={route.window} withAlts={route.alts} onWindow={(w) => goPilot(route.pilot, w, route.alts)} onAlts={(a) => goPilot(route.pilot, route.window, a)} onKill={goKill} onPilot={goPilot} onLookup={goLookup} onBack={goBack} backLabel={backLabel} />}
    </div>
  );
}

/* ── Feed ─────────────────────────────────────────────────────────────────── */
const FILTERS = [
  { v: "all", label: "All" },
  { v: "kills", label: "Kills" },
  { v: "losses", label: "Losses" },
];

function Feed({ api, onKill, onPilot, initial, onFilters }) {
  // One object, so every request and the URL are built from the same state.
  const [f, setF] = useState(initial);
  const [rows, setRows] = useState([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const reqId = useRef(0);

  const loadPage = useCallback(async (filters, p) => {
    const mine = ++reqId.current;
    setBusy(true); setError(null);
    try {
      const j = await api(`/list?${feedQuery(filters, p)}`);
      if (mine !== reqId.current) return; // a newer request superseded us
      setRows((prev) => (p === 0 ? j.kills : [...prev, ...j.kills]));
      setHasMore(j.hasMore);
      setPage(p);
      // Name any id filter that arrived from the URL without a label.
      const l = j.labels || {};
      setF((cur) => {
        const named = (x, name) => (x && !x.name && name ? { ...x, name } : x);
        const next = { ...cur, system: named(cur.system, l.system), ship: named(cur.ship, l.ship), pilot: named(cur.pilot, l.pilot) };
        return next.system === cur.system && next.ship === cur.ship && next.pilot === cur.pilot ? cur : next;
      });
    } catch (e) {
      if (mine === reqId.current) setError(e.message);
    } finally {
      if (mine === reqId.current) setBusy(false);
    }
  }, [api]);

  // Reload only when a filter's *value* changes — naming a chip must not refetch.
  const fKey = feedQuery(f, 0);
  const fRef = useRef(f);
  fRef.current = f;
  useEffect(() => { loadPage(fRef.current, 0); }, [fKey, loadPage]);
  // Keep the URL in step with the filters so the view is shareable + reloadable.
  useEffect(() => { onFilters?.(fRef.current); }, [fKey, onFilters]);

  const set = (patch) => setF((cur) => ({ ...cur, ...patch }));
  const filtered = f.shipClass || f.solo || f.filter !== "all" || f.system || f.ship || f.pilot;
  const groups = groupFeedByDay(rows, hasMore);

  return (
    <div>
      <div className={styles.filterBar}>
        {FILTERS.map((x) => (
          <button key={x.v} type="button" className={f.filter === x.v ? styles.filterOn : styles.filterBtn} onClick={() => set({ filter: x.v })}>
            {x.label}
          </button>
        ))}
        <button
          type="button"
          className={f.solo ? styles.soloOn : styles.soloBtn}
          aria-pressed={f.solo}
          onClick={() => set({ solo: !f.solo })}
        >
          ⚔ Solo
        </button>
        <InfoTip align="left">Solo: only one player on the killmail. NPCs don&apos;t count.</InfoTip>
        <FeedSearch api={api} onPick={(kind, item) => set({ [kind]: { id: item.id, name: item.name } })} />
      </div>

      {(f.shipClass || f.system || f.ship || f.pilot) && (
        <div className={styles.chips}>
          {f.shipClass && <Chip label="Class" value={f.shipClass} onClear={() => set({ shipClass: null })} />}
          {f.system && <Chip label="System" value={f.system.name || `#${f.system.id}`} onClear={() => set({ system: null })} />}
          {f.ship && <Chip label="Ship" value={f.ship.name || `#${f.ship.id}`} onClear={() => set({ ship: null })} />}
          {f.pilot && <Chip label="Pilot" value={f.pilot.name || `#${f.pilot.id}`} onClear={() => set({ pilot: null })} />}
        </div>
      )}

      {error && <div className={styles.error}>⚠ {error}</div>}
      {busy && rows.length === 0 && <SkeletonRows rows={8} label="Loading killboard" />}
      {!busy && rows.length === 0 && !error && (
        filtered
          ? <p className={styles.empty}>No killmails match this filter.</p>
          : <p className={styles.empty}>No killmails yet. A director can enable background sync and run the zKillboard backfill from Admin → Members.</p>
      )}

      <div className={styles.feed}>
        {groups.map((g) => (
          <section key={g.day} className={styles.dayGroup}>
            <DayHeader g={g} />
            {g.rows.map((k) => (
              <KillRow
                key={k.killmailId}
                k={k}
                onKill={onKill}
                onPilot={onPilot}
                onSystem={(sys) => set({ system: sys })}
                onShip={(ship) => set({ ship })}
              />
            ))}
          </section>
        ))}
      </div>

      {hasMore && (
        <button type="button" className={styles.moreBtn} disabled={busy} onClick={() => loadPage(f, page + 1)}>
          {busy ? "Loading…" : "Load more"}
        </button>
      )}
    </div>
  );
}

function Chip({ label, value, onClear }) {
  return (
    <button type="button" className={styles.classChip} onClick={onClear} title={`Clear ${label.toLowerCase()} filter`}>
      <span className={styles.dim}>{label}</span> {value} ✕
    </button>
  );
}

// A day's banner: the date and what the day added up to. While more pages
// remain, the oldest day on screen may be cut off mid-day, so its tally says
// "so far" rather than passing a partial count off as the day's total.
export function DayHeader({ g }) {
  return (
    <header className={styles.dayHead}>
      <span className={styles.dayName}>{dayLabel(g.day)}</span>
      <span className={styles.dayTally}>
        {g.kills > 0 && <span><b className={styles.toneKill}>{g.kills}</b> kill{g.kills === 1 ? "" : "s"} · {fmtIsk(g.iskDestroyed)}</span>}
        {g.losses > 0 && <span><b className={styles.toneLoss}>{g.losses}</b> loss{g.losses === 1 ? "" : "es"} · {fmtIsk(g.iskLost)}</span>}
        {g.partial && <span className={styles.dim}>so far — load more for the rest of the day</span>}
      </span>
    </header>
  );
}

// Search box: type a system, ship or corp pilot, pick a result, and it becomes
// a filter chip. Debounced; a stale answer never overwrites a newer query.
const SEARCH_KINDS = [["system", "systems", "Systems"], ["ship", "ships", "Ships"], ["pilot", "pilots", "Pilots"]];
function FeedSearch({ api, onPick }) {
  const [q, setQ] = useState("");
  const [res, setRes] = useState(null);
  const [open, setOpen] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    const text = q.trim();
    // Bump first: emptying the box must also retire a request already in
    // flight, or its answer lands under an empty input.
    const mine = ++seq.current;
    if (text.length < 2) { setRes(null); return undefined; }
    const timer = setTimeout(() => {
      api(`/search?q=${encodeURIComponent(text)}`)
        .then((j) => { if (mine === seq.current) setRes(j); })
        .catch(() => { if (mine === seq.current) setRes({ systems: [], ships: [], pilots: [], failed: ["everything"] }); });
    }, 250);
    return () => clearTimeout(timer);
  }, [q, api]);

  const pick = (kind, item) => { onPick(kind, item); setQ(""); setRes(null); setOpen(false); };
  const any = res && SEARCH_KINDS.some(([, key]) => res[key]?.length);

  return (
    <div className={styles.search} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <input
        className={styles.searchInput}
        type="search"
        value={q}
        placeholder="Search system, ship or pilot…"
        aria-label="Search the feed by system, ship or corp pilot"
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => { if (e.key === "Escape") { setOpen(false); setQ(""); } }}
      />
      {open && res && (
        <div className={styles.searchMenu}>
          {!any && !res.failed?.length && <p className={styles.searchEmpty}>No system, ship or corp pilot by that name.</p>}
          {res.failed?.length > 0 && (
            <p className={styles.searchEmpty}>
              {any ? `Couldn't search ${res.failed.join(" or ")} just now — these are the rest.` : "Search failed — try again."}
            </p>
          )}
          {SEARCH_KINDS.map(([kind, key, heading]) => (res[key]?.length ? (
            <div key={kind}>
              <div className={styles.searchHead}>{heading}</div>
              {res[key].map((item) => (
                <button key={item.id} type="button" className={styles.searchItem} onClick={() => pick(kind, item)}>
                  <span>{item.name}</span>
                  <span className={styles.dim}>{item.region || item.shipClass || ""}</span>
                </button>
              ))}
            </div>
          ) : null))}
        </div>
      )}
    </div>
  );
}

export function KillRow({ k, onKill, onPilot, onSystem, onShip }) {
  const v = k.victim;
  // Expensive mails are drawn louder — a billion-ISK kill shouldn't sit in the
  // list looking like a shuttle.
  const tier = iskTier(k.totalValue);
  const stop = (fn) => (e) => { e.stopPropagation(); fn(); };
  return (
    <div className={`${styles.row} ${k.isLoss ? styles.rowLoss : styles.rowKill} ${tier === "big" ? styles.rowBig : tier === "mid" ? styles.rowMid : ""}`} onClick={() => onKill(k.killmailId)} role="button" tabIndex={0}
      onKeyDown={(e) => { if (e.key === "Enter") onKill(k.killmailId); }}>
      <span className={styles.rowTint} />
      {v.shipTypeId
        ? <img className={styles.rowShip} src={tier === "base" ? itemIcon(v.shipTypeId, 64) : shipRender(v.shipTypeId, 128)} alt={v.shipName || "ship"} loading="lazy" />
        : <span className={styles.rowShip} />}
      <div className={styles.rowMain}>
        <div className={styles.rowLine1}>
          {onShip && v.shipTypeId && v.shipName ? (
            <button type="button" className={`${styles.rowShipName} ${styles.rowLinkish}`} title={`Show only ${v.shipName} killmails`} onClick={stop(() => onShip({ id: v.shipTypeId, name: v.shipName }))}>{v.shipName}</button>
          ) : <span className={styles.rowShipName}>{v.shipName || "—"}</span>}
          <span className={styles.rowClass}>{v.shipClass}</span>
          {tier === "big" && <span className={styles.bigPill} title="Worth a billion ISK or more">1B+</span>}
        </div>
        <div className={styles.rowLine2}>
          {v.characterId ? (
            <button type="button" className={styles.rowPilot} onClick={stop(() => onPilot(v.characterId))}>
              {v.characterName || `Character ${v.characterId}`}
            </button>
          ) : <span className={styles.rowPilot}>{v.corporationName || "Structure / NPC"}</span>}
          {v.corporationName && v.characterId && <span className={styles.rowCorp}>{v.corporationName}</span>}
        </div>
      </div>
      <div className={styles.rowMeta}>
        <span className={styles.rowValue}>{fmtIsk(k.totalValue)}</span>
        <span className={styles.rowSys}>
          {onSystem && k.system?.id && k.system?.name ? (
            <button type="button" className={styles.rowLinkish} title={`Show only ${k.system.name} killmails`} onClick={stop(() => onSystem({ id: k.system.id, name: k.system.name }))}>{k.system.name}</button>
          ) : (k.system?.name || "—")}
          {" "}<span className={styles.dim}>· {k.system?.region || ""}</span>
        </span>
        <span className={styles.rowSub}>
          {k.solo
            ? <span className={styles.soloPill} title="Solo — one player on the mail (NPCs don't count)">⚔ SOLO</span>
            : <span className={styles.pill} title={`${k.attackerCount} attacker${k.attackerCount === 1 ? "" : "s"}`}>{k.attackerCount} 👤</span>}
          <span className={styles.dim} title={k.time ? fmtDate(k.time, { tz: true }) : undefined}>{timeAgo(k.time)}</span>
        </span>
        {k.finalBlowName && <span className={styles.rowFb} title="Final blow">💥 {k.finalBlowName}</span>}
      </div>
    </div>
  );
}

/* Copy the victim's fit as EFT text — the format Pyfa and the in-game fitting
   window import. Killmails record what was aboard rather than what was fitted,
   so anything unplaceable is left out (see buildEft); the button says the fit
   came off a kill mail so nobody mistakes a half-empty rack for the real one.
   navigator.clipboard needs a secure context, and the browser can refuse it, so
   the failure path offers the text rather than silently doing nothing. */
function CopyFitBtn({ shipName, fit, killId }) {
  const [done, setDone] = useState(false);
  const eft = buildEft(shipName, fit, { title: `${shipName} — kill ${killId}` });
  if (!eft) return null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(eft);
      setDone(true);
      setTimeout(() => setDone(false), 2000);
      showToast("Fit copied — paste into Pyfa with Ctrl+V");
    } catch {
      showToast("Couldn't reach the clipboard — select the fit and copy manually");
    }
  };

  return (
    <button type="button" className={styles.copyFit} onClick={copy} title="Copy as EFT text for Pyfa / the in-game fitting window">
      {done ? "✓ Copied" : "⧉ Copy fit (EFT)"}
    </button>
  );
}

/* ── Kill detail ──────────────────────────────────────────────────────────── */

// The kill's own numbers, in the order a kill mail is read: what it was, when,
// how hard it was hit, then the ISK. `destroyed` + `dropped` add to the total —
// the split is the half of a loss somebody could still go and collect, which a
// single "value" line never says.
export function KillFacts({ data }) {
  const v = data.victim;
  const s = data.attackerSummary;
  const rows = [
    ["Ship", v.shipName && `${v.shipName} (${v.shipClass})`],
    ["Time", data.time ? `${fmtDate(data.time, { tz: true })} · ${timeAgo(data.time)}` : null],
    ["Damage taken", v.damageTaken != null ? Number(v.damageTaken).toLocaleString() : null],
    ["Attackers", s ? `${s.players} pilot${s.players === 1 ? "" : "s"}${s.npcs ? ` + ${s.npcs} NPC` : ""}` : null],
    ["Destroyed", fmtIsk(data.destroyedValue)],
    ["Dropped", fmtIsk(data.droppedValue)],
    ["Ship + fit", fmtIsk(data.fittedValue)],
    ["Total", fmtIsk(data.totalValue)],
  ].filter(([, val]) => val != null && val !== "");

  return (
    <section className={styles.factPanel}>
      <h3 className={styles.colHead}>Kill details</h3>
      <dl className={styles.factRows}>
        {rows.map(([label, val]) => (
          <div
            key={label}
            className={[
              label === "Total" ? styles.factRowTotal : styles.factRow,
              label === "Dropped" ? styles.factRowDropped : "",
            ].filter(Boolean).join(" ")}
          >
            <dt>{label}</dt>
            <dd className={label === "Dropped" ? styles.toneDropped : ""}>{val}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

// Who was on the mail, rolled up. Counted once per attacker, so this ranks who
// showed up — not who shot most, which the attacker list already orders by.
export function Involved({ summary, region }) {
  if (!summary) return null;
  const blocks = [
    ["Alliances", summary.alliances || []],
    ["Corporations", summary.corporations || []],
  ].filter(([, rows]) => rows.length > 0);
  const hulls = summary.shipClasses || [];
  if (!blocks.length && !hulls.length) return null;

  return (
    <section className={styles.factPanel}>
      <h3 className={styles.colHead}>Involved</h3>
      {blocks.map(([title, rows]) => (
        <div key={title} className={styles.involvedBlock}>
          <div className={styles.involvedHead}>{title}</div>
          <ul className={styles.involvedList}>
            {rows.slice(0, 6).map((e) => (
              <li key={e.id} className={styles.involvedRow}>
                <span className={styles.involvedName}>{e.name || `#${e.id}`}</span>
                <span className={styles.involvedCount}>×{e.count}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {hulls.length > 0 && (
        <div className={styles.involvedBlock}>
          <div className={styles.involvedHead}>Hulls on grid</div>
          <div className={styles.classChips}>
            {hulls.map((c) => (
              <span key={c.className} className={styles.classPill}>{c.className} ×{c.count}</span>
            ))}
          </div>
        </div>
      )}
      {region && <p className={styles.involvedFoot}>Engagement in {region}.</p>}
    </section>
  );
}

function KillDetail({ api, killId, onBack, backLabel, onPilot, onNavigate }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let live = true;
    setData(null); setError(null);
    api(`/kill/${killId}`).then((j) => { if (live) setData(j); }).catch((e) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [api, killId]);

  if (error) return <div><BackBtn onBack={onBack} label={backLabel} /><div className={styles.error}>⚠ {error}</div></div>;
  if (!data) return <div><BackBtn onBack={onBack} label={backLabel} /><SkeletonRows rows={8} label="Loading kill mail" /></div>;

  const v = data.victim;
  return (
    <div>
      <BackBtn onBack={onBack} label={backLabel} />
      <div className={`${styles.hero} ${data.isLoss ? styles.heroLoss : styles.heroKill}`}>
        {v.shipTypeId && <img className={styles.heroShip} src={shipRender(v.shipTypeId, 256)} alt={v.shipName || "ship"} />}
        <div className={styles.heroInfo}>
          <div className={styles.heroTag}>
            {data.isLoss ? "LOSS" : "KILL"}
            {data.solo && <span className={styles.soloPill} title="Solo — one player on the mail (NPCs don't count)">⚔ SOLO</span>}
          </div>
          <div className={styles.heroShipName}>{v.shipName || "Unknown ship"} <span className={styles.dim}>· {v.shipClass}</span></div>
          <div className={styles.heroPilot}>
            {v.characterId ? (
              <button type="button" className={styles.link} onClick={() => onPilot(v.characterId)}>{v.characterName || `Character ${v.characterId}`}</button>
            ) : <span>{v.corporationName || "Structure / NPC"}</span>}
            {v.corporationName && <span className={styles.dim}> · {v.corporationName}</span>}
            {v.allianceName && <span className={styles.dim}> · {v.allianceName}</span>}
          </div>
          <div className={styles.heroStats}>
            <span><span className={styles.dim}>Value</span> <b>{fmtIsk(data.totalValue)}</b></span>
            <span><span className={styles.dim}>Fitted</span> <b>{fmtIsk(data.fittedValue)}</b></span>
            <span><span className={styles.dim}>Dropped</span> <b className={styles.toneDropped}>{fmtIsk(data.droppedValue)}</b></span>
            <span>
              <span className={styles.dim}>System</span>{" "}
              <b>{data.system?.name || "—"}</b>
              {data.system?.security != null && <span className={styles.dim}> {fmtSec(data.system.security)}</span>}
              {data.system?.regionName && <span className={styles.dim}> · {data.system.regionName}</span>}
            </span>
            <span><span className={styles.dim}>When</span> <b>{timeAgo(data.time)}</b></span>
          </div>
        </div>
      </div>

      {/* Two columns: the fit (wheel + itemized list, one card) on the left,
          and a stack of cards on the right — who shot it, the kill's numbers,
          who was involved, where. The right stack is about as tall as the fit
          for a small gang and the attacker list caps itself for a blob, so
          neither column leaves a hole under the other. */}
      <div className={styles.detailCols}>
        <section className={`${styles.card} ${styles.fitCard}`}>
          <div className={styles.cardHead}>
            <h3 className={styles.colHead}>Fit</h3>
            <CopyFitBtn shipName={v.shipName} fit={data.fit} killId={data.killmailId} />
          </div>
          <div className={styles.fitBody}>
            <FitWheel shipTypeId={v.shipTypeId} shipName={v.shipName} fit={data.fit} />
            <FitBreakdown fit={data.fit} />
          </div>
        </section>

        <aside className={styles.sideCol}>
          <section className={`${styles.card} ${styles.attCard}`}>
            <h3 className={styles.colHead}>
              Attackers <span className={styles.dim}>· {data.attackers.length}</span>
              {data.totalDamage > 0 && <span className={styles.dim}> · {data.totalDamage.toLocaleString()} damage</span>}
            </h3>
            <AttackerList attackers={data.attackers} onPilot={onPilot} />
          </section>
          <KillFacts data={data} />
          <Involved summary={data.attackerSummary} region={data.system?.regionName || data.system?.region} />
          <KillLocation system={data.system} onNavigate={onNavigate} />
        </aside>
      </div>
    </div>
  );
}

// The fit, rack by rack. Repeats are folded (eight guns are one "×8" row), and
// the ▼ says how many of them dropped when it wasn't all of them.
export function FitBreakdown({ fit }) {
  if (!fit || fit.length === 0) return <p className={styles.dim}>No items on the mail.</p>;
  return (
    <div className={styles.slotGroups}>
      {fit.map((g) => (
        <div key={g.slot} className={styles.slotGroup}>
          <div className={styles.slotHead}>
            <span>{SLOT_LABEL[g.slot] || g.slot}</span>
            <span className={styles.dim}>
              {g.droppedValue > 0 && <span className={styles.toneDropped}>{fmtIsk(g.droppedValue)} dropped · </span>}
              {fmtIsk(g.value)}
            </span>
          </div>
          <ul className={styles.itemList}>
            {collapseFitItems(g.items).map((it) => {
              const qty = it.qtyDestroyed + it.qtyDropped;
              return (
                <li key={it.typeId} className={styles.item}>
                  <img className={styles.itemIcon} src={itemIcon(it.typeId, 32)} alt="" loading="lazy" />
                  <span className={styles.itemName} title={it.name}>{it.name}</span>
                  {qty > 1 && <span className={styles.itemQty}>×{qty.toLocaleString()}</span>}
                  {it.qtyDropped > 0 && (
                    <span className={styles.dropped} title={`${it.qtyDropped.toLocaleString()} dropped`}>
                      ▼{it.qtyDropped < qty ? <span className={styles.droppedN}>{it.qtyDropped.toLocaleString()}</span> : null}
                    </span>
                  )}
                  <span className={styles.itemVal}>{it.value > 0 ? fmtIsk(it.value) : "—"}</span>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

// Who shot it, most damage first. Past ATTACKERS_VISIBLE the list scrolls
// inside its card (five rows tall), so a 30-pilot mail doesn't turn the page
// into a wall of names.
export function AttackerList({ attackers, onPilot }) {
  const list = attackers || [];
  const scrolls = list.length > ATTACKERS_VISIBLE;
  return (
    <>
      <ul
        className={`${styles.attList} ${scrolls ? styles.attScroll : ""}`}
        {...(scrolls ? { tabIndex: 0, "aria-label": `All ${list.length} attackers, scrollable` } : {})}
      >
        {list.map((a, i) => (
          <li key={i} className={`${styles.att} ${a.finalBlow ? styles.attFinal : ""}`}>
            {/* Damage bar behind the row: the share is the one number that
                says whether an attacker fought or just landed on the mail,
                and a bar reads it faster than a percentage does. */}
            {a.damageShare != null && a.damageShare > 0 && (
              <span className={styles.attBar} style={{ width: `${(a.damageShare * 100).toFixed(1)}%` }} aria-hidden="true" />
            )}
            {a.characterId
              ? <img className={styles.attPortrait} src={portrait(a.characterId, 64)} alt="" loading="lazy" />
              : a.corporationId ? <img className={styles.attPortrait} src={corpLogo(a.corporationId, 64)} alt="" loading="lazy" /> : <span className={styles.attPortrait} />}
            <div className={styles.attInfo}>
              <div className={styles.attName}>
                {a.characterId ? (
                  <button type="button" className={styles.link} onClick={() => onPilot(a.characterId)}>{a.characterName || `Character ${a.characterId}`}</button>
                ) : <span>{a.corporationName || "NPC"}</span>}
                {a.finalBlow && <span className={styles.finalBadge}>final blow</span>}
                {a.topDamage && !a.finalBlow && <span className={styles.topBadge}>top damage</span>}
              </div>
              <div className={styles.attSub}>
                <span className={styles.dim}>{a.shipName || "—"}</span>
                {a.weaponName && a.weaponName !== a.shipName && <span className={`${styles.dim} ${styles.weaponName}`}> · {a.weaponName}</span>}
                {a.corporationName && <span className={styles.dim}> · {a.corporationName}</span>}
                {a.allianceName && <span className={`${styles.dim} ${styles.allianceName}`}> · {a.allianceName}</span>}
              </div>
            </div>
            <span className={styles.attDmg}>
              {a.damageDone.toLocaleString()}
              {a.damageShare != null && <span className={styles.attPct}>{(a.damageShare * 100).toFixed(1)}%</span>}
            </span>
          </li>
        ))}
      </ul>
      {scrolls && <p className={styles.attHint}>Scroll for {list.length - ATTACKERS_VISIBLE} more</p>}
    </>
  );
}

/* ── Pilot page ───────────────────────────────────────────────────────────── */
// Same window set as the Overview. The profile reads the permanent killmails
// table, so it isn't capped at zKill's 7 days.

function PilotPage({ api, charId, window: winProp, withAlts = false, onWindow, onAlts, onKill, onPilot, onLookup, onBack, backLabel }) {
  // Single source of truth: the window comes from the URL (route) via winProp;
  // changing the selector calls onWindow, which rewrites the URL and re-renders.
  const win = clampKbWindow(winProp);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let live = true;
    setData(null); setError(null);
    api(`/pilot/${charId}?window=${win}${withAlts ? "&alts=1" : ""}`).then((j) => { if (live) setData(j); }).catch((e) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [api, charId, win, withAlts]);

  if (error) return <div><BackBtn onBack={onBack} label={backLabel} /><div className={styles.error}>⚠ {error}</div></div>;
  if (!data) return <div><BackBtn onBack={onBack} label={backLabel} /><SkeletonRows rows={8} label="Loading pilot" /></div>;

  const t = data.totals;
  // With alts folded in, the page is named after the main the server resolved.
  const headId = data.characterId ?? charId;
  const alts = data.alts ?? [];
  const quiet = t.kills + t.losses === 0;
  return (
    <div className={styles.pilotPage}>
      <BackBtn onBack={onBack} label={backLabel} />
      <div className={styles.pilotHead}>
        <img className={styles.pilotPortrait} src={portrait(headId, 128)} alt="" />
        <div>
          <div className={styles.pilotName}>
            {data.characterName}
            {data.rank && (
              <>
                <span className={styles.rankChip}>#{data.rank.rank} in corp</span>
                <InfoTip>Position on the corp leaderboard for this window, ranked by kills — the Overview&apos;s Top pilots table.</InfoTip>
              </>
            )}
          </div>
          <div className={styles.pilotLinks}>
            {onLookup && (
              <button type="button" className={styles.link} title="Their 200 most recent killmails anywhere — not only the ones with us" onClick={() => onLookup({ kind: "character", id: headId })}>
                Look up everywhere →
              </button>
            )}
            <a className={styles.link} href={`https://zkillboard.com/character/${headId}/`} target="_blank" rel="noopener noreferrer">zKillboard ↗</a>
          </div>
          {withAlts && (
            <div className={styles.dim} title={alts.map((a) => a.name).join(", ")}>
              {alts.length
                ? `incl. ${alts.length} alt${alts.length === 1 ? "" : "s"}: ${alts.map((a) => a.name).join(", ")}`
                : "no alts filed"}
            </div>
          )}
        </div>
        <div className={styles.controls}>
          {onAlts && (
            <button
              type="button"
              className={styles.input}
              aria-pressed={withAlts}
              title="Fold in every character filed under this pilot's main, as the Overview leaderboard does"
              onClick={() => onAlts(!withAlts)}
            >
              {withAlts ? "✓ Including alts" : "Include alts"}
            </button>
          )}
          <select className={styles.input} value={win} aria-label="Time window" onChange={(e) => onWindow(Number(e.target.value))}>
            {KB_WINDOWS.map((w) => <option key={w.v} value={w.v}>{w.long === "all time" ? "All time" : `Last ${w.long}`}</option>)}
          </select>
        </div>
      </div>

      <div className={styles.pilotTop}>
        <div className={styles.pilotRing}>
          <RingGauge
            fraction={(t.efficiency || 0) / 100}
            value={t.efficiency == null ? "—" : `${t.efficiency.toFixed(1)}%`}
            label="ISK efficiency"
            sub={t.efficiency == null ? "no ISK either way" : t.efficiency >= 50 ? "above break-even" : "below break-even"}
            color={t.efficiency == null ? "var(--text-faint)" : t.efficiency >= 50 ? "var(--sell)" : "var(--danger)"}
            marker={0.5}
            markerLabel="50% — break-even"
            size={120}
          />
        </div>
        <div className={styles.pilotTiles}>
          <StatTile label="Kills" value={t.kills.toLocaleString()} tone="kill" big />
          <StatTile label="Losses" value={t.losses.toLocaleString()} tone="loss" big />
          <StatTile label="Final blows" value={Number(t.finalBlows || 0).toLocaleString()} sub={t.kills ? `${Math.round(((t.finalBlows || 0) / t.kills) * 100)}% of kills` : undefined} />
          <StatTile label="Solo kills" value={Number(t.soloKills || 0).toLocaleString()} sub={t.kills ? `${Math.round(((t.soloKills || 0) / t.kills) * 100)}% of kills` : undefined} />
          <StatTile label="ISK destroyed" value={fmtIsk(t.iskDestroyed)} tone="kill" />
          <StatTile label="ISK lost" value={fmtIsk(t.iskLost)} tone="loss" />
        </div>
      </div>
      {data.capped && <p className={styles.dim}>This window holds more killmails than one read covers — figures are for the most recent 3,000 kills and losses.</p>}
      {quiet && <p className={styles.empty}>Nothing on the board for this pilot in this window. Try a longer one.</p>}

      {(data.activity?.length > 1 || data.heatmap) && !quiet && (
        <div className={styles.pilotCharts}>
          {data.activity?.length > 1 && <ActivityChart data={data.activity} />}
          {data.heatmap && <ActivityHeatmap data={data.heatmap} title="When they fight" />}
        </div>
      )}

      {!quiet && (
        <div className={styles.pilotShips}>
          <div className={styles.shipBlock}>
            <Butterfly
              title="Hulls flown vs. lost"
              info="Left: this pilot's hull class on each loss. Right: the hull class they were flying on each kill."
              left={data.classesLost}
              right={data.classesFlown}
              leftLabel="lost"
              rightLabel="kills in"
              leftTone="loss"
              rightTone="ours"
            />
          </div>
          <ShipList title="Top ships flown" note="kills in each" tone="ours" rows={data.topShipsFlown} />
          <ShipList title="Top ships lost" tone="loss" rows={data.topShipsLost} />
        </div>
      )}

      <h3 className={styles.colHead}>Recent activity</h3>
      <div className={styles.feed}>
        {data.recent.length === 0 ? <p className={styles.dim}>No killmails in this window.</p>
          : data.recent.map((k) => <KillRow key={k.killmailId} k={k} onKill={onKill} onPilot={onPilot} />)}
      </div>
    </div>
  );
}

// A ranked hull list as a small bar chart: icon, name, a bar scaled to the
// leader, and the count beside it.
export function ShipList({ title, note, tone, rows }) {
  const max = Math.max(1, ...(rows || []).map((s) => s.count));
  return (
    <div className={styles.shipBlock}>
      <div className={styles.colHead}>{title} {note && <span className={styles.dim}>· {note}</span>}</div>
      {!rows?.length ? <p className={styles.dim}>—</p> : (
        <ul className={styles.shipRows}>
          {rows.map((s) => (
            <li key={s.typeId} className={styles.shipRow}>
              <img className={styles.itemIcon} src={itemIcon(s.typeId, 64)} alt="" loading="lazy" />
              <span className={styles.shipBody}>
                <span className={styles.shipName}>{s.name} {s.shipClass && <span className={styles.dim}>· {s.shipClass}</span>}</span>
                <span className={styles.shipTrack}>
                  <span className={`${styles.shipBar} ${tone === "loss" ? styles.shipBarLoss : styles.shipBarOurs}`} style={{ width: `${(s.count / max) * 100}%` }} />
                </span>
              </span>
              <span className={styles.shipCount}>{s.count}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}


function BackBtn({ onBack, label = "← Back to feed" }) {
  return <button type="button" className={styles.backBtn} onClick={onBack}>{label}</button>;
}
