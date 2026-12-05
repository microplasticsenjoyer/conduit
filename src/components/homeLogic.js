// Pure helpers behind the Home page (Home.jsx). React-free so they are tested
// in Node (homeLogic.test.js).
//
// Home adds no endpoint of its own: every tile reads a GET some other tab
// already uses, and these functions boil each payload down to the two or three
// facts a landing page has room for. The rule they all keep is the app's:
// UNKNOWN IS NULL, NEVER ZERO. A tile whose read failed — or was never taken —
// returns null and says so; it does not report "0 claims" or "nothing short".

import { contractPattern, normalizeTitle, stockStatus } from "./doctrineLogic.js";
import { reviewQueue } from "./srpStatus.js";
import { summarizeHoldings, factionName, facKey } from "./warzoneFactions.js";

const INVENTORY_PREFIX = "conduit:inventory:";

// The two faction-warfare warzones Home shows, in display order. The keys are
// functions/api/warzone/_warzones.js's (its `?wz=` values); the labels are
// only what a block is called before its own read lands.
export const HOME_WARZONES = [
  { key: "amarr-minmatar", label: "Amarr / Minmatar" },
  { key: "caldari-gallente", label: "Caldari / Gallente" },
];

// "Needs you" is a strip, not a list: at most this many lines, ever. Each
// SOURCE contributes at most ONE summary line (a count, never a line per
// item — 37 fits off contract is one line reading "37 fits"), personal lines
// come before corp-wide ones, and whatever is past the cap is only counted.
export const NEEDS_MAX = 4;

/**
 * The outstanding corp contracts the Doctrines tab last read in THIS browser,
 * and when. Home does not page ESI for contracts itself — that is a multi-page
 * read with the member's own token, and Doctrines already keeps its result.
 * Returns `{ contracts: null, at: null }` when there is no snapshot: "never
 * read" must not look like "no contracts up".
 */
export function readDoctrineSnapshot(storage) {
  try {
    const raw = storage?.getItem(`${INVENTORY_PREFIX}contracts`);
    if (raw == null) return { contracts: null, at: null };
    const contracts = JSON.parse(raw);
    if (!Array.isArray(contracts)) return { contracts: null, at: null };
    const at = Number(JSON.parse(storage.getItem(`${INVENTORY_PREFIX}lastRefreshed`) ?? "null"));
    return { contracts, at: Number.isFinite(at) && at > 0 ? at : null };
  } catch {
    return { contracts: null, at: null };
  }
}

/**
 * Stock against target for every tracked doctrine fit (target > 0), counted by
 * contract TITLE — the Doctrines tab's own fallback rule. Its Status view goes
 * further and checks each contract's contents, so a mis-stocked contract can
 * count here and not there; the tile says "by contract title" for that reason.
 * null when either input is unknown.
 */
export function doctrineStockSummary(entries, contracts) {
  if (!Array.isArray(entries) || !Array.isArray(contracts)) return null;
  const byTitle = new Map();
  for (const c of contracts) {
    const t = normalizeTitle(c?.title ?? "");
    byTitle.set(t, (byTitle.get(t) || 0) + 1);
  }
  const rows = entries.filter((e) => Number(e?.target) > 0).map((e) => {
    const have = byTitle.get(contractPattern(e)) || 0;
    const target = Number(e.target);
    return { id: e.id, name: e.name, doctrine: e.doctrine, have, target, status: stockStatus(have, target, true) };
  });
  const count = (s) => rows.filter((r) => r.status === s).length;
  const short = rows
    .filter((r) => r.status !== "in_stock")
    .sort((a, b) => (b.target - b.have) - (a.target - a.have) || String(a.name).localeCompare(String(b.name)));
  return { tracked: rows.length, inStock: count("in_stock"), low: count("low"), needed: count("needed"), short };
}

/**
 * The "needs you" list. Each source is passed as it was read: `undefined` /
 * null means that read failed or hasn't landed, and contributes nothing —
 * neither an item nor a false all-clear. `known` says whether ANY source
 * answered, so the caller can tell "nothing waiting" from "couldn't check".
 *
 * Never more than `max` items: the order below is personal first (your
 * claims, your payout, the review queue) and corp-wide last (doctrine stock),
 * so a corp-wide line can never push a personal one out. `more` counts what
 * the cap dropped.
 *
 * `unread` names the PERSONAL sources that did not answer (your claims, the
 * review queue). The all-clear is only honest when it is empty: `known` alone
 * is true as soon as any one source answers, and "the review queue is empty"
 * says nothing about ISK owed to you. Doctrine stock is not in it — a member
 * who never opens Doctrines has no snapshot, and that must not withhold the
 * all-clear forever.
 */
export function needsYou({ mine, fleets, stock } = {}, max = NEEDS_MAX) {
  const items = [];
  const unread = [];
  let known = false;
  if (!mine) unread.push("your SRP claims");
  if (!Array.isArray(fleets)) unread.push("the SRP review queue");

  if (mine) {
    known = true;
    const pending = Number(mine.pending) || 0;
    const outstanding = Number(mine.totalOutstanding) || 0;
    if (pending > 0) {
      items.push({ key: "srp-pending", label: "SRP", text: `${pending} of your ${pending === 1 ? "claim is" : "claims are"} in review`, tab: "srp", params: { view: "mine" } });
    }
    if (outstanding > 0) {
      items.push({ key: "srp-payout", label: "SRP", amount: outstanding, text: "awaiting payout to you", tab: "srp", params: { view: "mine" } });
    }
  }

  if (Array.isArray(fleets)) {
    known = true;
    const q = reviewQueue(fleets);
    if (q.pending > 0 && q.topFleet) {
      items.push({
        key: "srp-review",
        label: "Review",
        text: `${q.pending} ${q.pending === 1 ? "claim" : "claims"} awaiting a decision${q.fleetCount > 1 ? ` across ${q.fleetCount} fleets` : ` in ${q.topFleet.fleetName}`}`,
        tab: "srp",
        params: { fleet: q.topFleet.slug ?? q.topFleet.id },
      });
    }
  }

  if (stock) {
    known = true;
    if (stock.needed > 0) {
      items.push({ key: "stock", label: "Doctrines", text: `${stock.needed} ${stock.needed === 1 ? "fit has" : "fits have"} nothing on contract`, tab: "inventory", params: { sub: "status" } });
    }
  }

  const cap = Math.max(0, max);
  return { items: items.slice(0, cap), known, more: Math.max(0, items.length - cap), unread };
}

// How old a doctrine contract snapshot may be and still speak in "Needs you".
// Past this the Doctrine stock panel still shows it, with its age; the strip
// stays quiet rather than present day-old contracts as what is true now.
export const STOCK_FRESH_HOURS = 24;

/** `stock` if its snapshot is recent enough to act on, else null. */
export function freshStock(stock, ageHours, maxHours = STOCK_FRESH_HOURS) {
  return stock && ageHours != null && ageHours <= maxHours ? stock : null;
}

/**
 * One warzone's front line from /api/warzone/map: systems held by each side,
 * how many are being contested, and how many carry an insurgency. null when
 * the payload is missing or carries no live status at all (a map with no
 * readings is "unknown", not "0 contested").
 */
export function warzoneSummary(map) {
  const systems = map?.systems;
  if (!Array.isArray(systems) || !Array.isArray(map?.factions)) return null;
  if (!systems.some((s) => s?.live)) return null;
  const h = summarizeHoldings(systems, map.factions);
  if (!h) return null;
  const insurgency = systems.filter((s) => s?.live?.insurgency).length;
  const total = h.held.reduce((s, f) => s + f.count, 0);
  return {
    key: map.warzone,
    label: map.warzoneLabel ?? "",
    held: h.held.map((f) => ({ factionId: f.factionId, fac: facKey(f.factionId), name: factionName(f.factionId), count: f.count, share: total > 0 ? f.count / total : null })),
    contested: h.contested,
    insurgency,
    stale: !!map.stale,
    change24h: occupationChange(systems, map.factions, map.baseline24h === true),
  };
}

/**
 * Pure. Which side gained ground in the last 24h (0.161.0), from the summary
 * payload's per-system `occupier24h`. `known: false` when there was no
 * baseline — Home then says nothing rather than "no systems changed hands".
 * `net` is the gainer's systems taken minus systems lost; `flips` counts every
 * system that changed hands either way.
 */
export function occupationChange(systems, factions, hasBaseline) {
  if (!hasBaseline || !Array.isArray(systems) || !Array.isArray(factions)) return { known: false };
  const gained = new Map(factions.map((f) => [f, 0]));
  let flips = 0;
  for (const s of systems) {
    const was = s?.occupier24h;
    const now = s?.live?.occupierFactionId;
    if (was == null || now == null || was === now) continue;
    flips++;
    if (gained.has(now)) gained.set(now, gained.get(now) + 1);
  }
  const [a, b] = factions;
  const net = (gained.get(a) || 0) - (gained.get(b) || 0);
  return {
    known: true,
    flips,
    gainer: net > 0 ? a : net < 0 ? b : null,
    net: Math.abs(net),
  };
}

// ── Status strip (0.161.0) ─────────────────────────────────────────────────

/** Pure. "Good morning/afternoon/evening/night" for a local hour 0–23. */
export function greetingFor(hour) {
  if (!Number.isFinite(hour)) return "Welcome back";
  if (hour >= 5 && hour < 12) return "Good morning";
  if (hour >= 12 && hour < 17) return "Good afternoon";
  if (hour >= 17 && hour < 22) return "Good evening";
  return "Up late";
}

export const DOWNTIME_UTC_HOUR = 11;

/** Pure. Milliseconds until the next daily downtime (11:00 UTC). */
export function msUntilDowntime(now = Date.now()) {
  const d = new Date(now);
  let next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), DOWNTIME_UTC_HOUR);
  if (next <= now) next += 86_400_000;
  return next - now;
}

/** Pure. "15h 15m" / "42m" for a duration in ms. */
export function fmtCountdown(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "—";
  const totalMin = Math.floor(ms / 60_000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/** Pure. "24.3k" for a player count; exact under 10k. */
export function fmtPlayers(n) {
  if (!Number.isFinite(n)) return "—";
  return n >= 10_000 ? `${(n / 1000).toFixed(1)}k` : n.toLocaleString("en-US");
}

/**
 * Pure. An SVG polyline for the hourly peak series, scaled into w×h. A null
 * hour breaks the line (separate segments) — unknown is a gap, never a dip.
 * Returns { segments: ["x,y x,y …"], peak: {x,y}|null, low: {x,y}|null }.
 */
export function sparkline(points, peak, low, w = 120, h = 22, pad = 2.5) {
  const vals = (points || []).map((p) => (p && Number.isFinite(p.peak) ? p.peak : null));
  const known = vals.filter((v) => v != null);
  if (known.length < 2) return { segments: [], peak: null, low: null };
  const lows = (points || []).map((p) => (p && Number.isFinite(p.low) ? p.low : null)).filter((v) => v != null);
  const max = Math.max(...known);
  const min = Math.min(...lows, ...known);
  const span = max - min || 1;
  const n = vals.length;
  const x = (i) => (n === 1 ? w / 2 : (i / (n - 1)) * w);
  const y = (v) => pad + (1 - (v - min) / span) * (h - pad * 2);
  const segments = [];
  let cur = [];
  vals.forEach((v, i) => {
    if (v == null) { if (cur.length > 1) segments.push(cur.join(" ")); cur = []; return; }
    cur.push(`${x(i).toFixed(1)},${y(v).toFixed(1)}`);
  });
  if (cur.length > 1) segments.push(cur.join(" "));
  const at = (mark) => {
    if (!mark) return null;
    const i = (points || []).findIndex((p) => p?.hour === mark.at);
    return i < 0 ? null : { x: x(i), y: y(mark.players) };
  };
  return { segments, peak: at(peak), low: at(low) };
}

/** The first `n` kills of a /api/killboard/list page, or null if unread. */
export function latestKills(list, n = 5) {
  return Array.isArray(list?.kills) ? list.kills.slice(0, n) : null;
}

/** The `n` most recently active forum topics, or null if unread. */
export function latestTopics(payload, n = 3) {
  return Array.isArray(payload?.topics) ? payload.topics.slice(0, n) : null;
}

/** Hours since a snapshot was taken, or null. */
export function snapshotAgeHours(at, now = Date.now()) {
  return Number.isFinite(at) && at > 0 ? Math.max(0, (now - at) / 3_600_000) : null;
}

// How many pilots the Corp PvP panel ranks. The Killboard's Overview has the
// full, sortable board; Home only names the week's leaders.
export const HOME_TOP_PILOTS = 5;

/**
 * The week's leading pilots from /api/pvp/corpstats (already alt-folded and
 * ordered by kills server-side). Pilots with no kills are left out — a quiet
 * week ranks nobody rather than listing five zeros. null when unread.
 */
export function topPilotsSummary(payload, n = HOME_TOP_PILOTS) {
  if (!Array.isArray(payload?.topPilots)) return null;
  return payload.topPilots.filter((p) => Number(p?.kills) > 0).slice(0, n);
}

/**
 * The week's single most valuable kill and worst loss, for Home's two
 * highlight cards. Each side is its own: a week with kills and no losses shows
 * the kill alone. null when the payload is unread.
 */
export function weekHighlights(payload) {
  if (!payload || typeof payload !== "object") return null;
  const kill = Array.isArray(payload.topKills) ? payload.topKills.find((k) => k?.killId) ?? null : null;
  const lossList = Array.isArray(payload.topLosses) && payload.topLosses.length ? payload.topLosses : payload.topLoss ? [payload.topLoss] : [];
  const loss = lossList.find((l) => l?.killId) ?? null;
  return { kill, loss };
}

/**
 * Pure. How much of the player history the readings actually cover, as the
 * label for its peak/low ("7d", "3d", "5h"): from the oldest reading to now.
 * Null with no reading — the strip then shows no peak/low at all.
 */
export function historySpanLabel(points) {
  if (!Array.isArray(points) || points.length === 0) return null;
  const first = points.findIndex((p) => p?.peak != null);
  if (first < 0) return null;
  const hours = points.length - first;
  if (hours >= 6.5 * 24) return "7d";
  if (hours >= 24) return `${Math.floor(hours / 24)}d`;
  return `${hours}h`;
}

/**
 * Pure. The status strip's "N things need you" count from needsYou()'s result.
 * Null — no all-clear — when nothing was found but a personal source failed:
 * a read that didn't answer is "unknown", not "caught up".
 */
export function needsCount(needs) {
  const items = needs?.items?.length ?? 0;
  if (items === 0 && (needs?.unread?.length ?? 0) > 0) return null;
  return items + (needs?.more || 0);
}
