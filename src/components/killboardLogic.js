// React-free logic for the Killboard tab (Overview tiles + leaderboard, the
// Feed's day grouping and ISK tiers), kept here so it is testable in Node.

// The Killboard's sub-view buttons, in the order they sit on the bar (owner's
// call, 2026-11-16): the dashboard, then the Lookup, the Feed, and Records last.
export const KB_VIEWS = [
  { view: "overview", label: "Overview" },
  { view: "lookup", label: "Lookup" },
  { view: "feed", label: "Feed" },
  { view: "records", label: "Records" },
];

// The window set every Killboard view offers. Mirrors CORPSTATS_WINDOWS in
// functions/api/pvp/_corpstats.js (mirror-tested) — the server clamps anything
// else back to 7 days, so a value here that it doesn't know silently shows the
// wrong window under the right label.
export const KB_WINDOWS = [
  { v: 3600, label: "1h", long: "hour" },
  { v: 86400, label: "24h", long: "24 hours" },
  { v: 604800, label: "7d", long: "7 days" },
  { v: 2592000, label: "30d", long: "30 days" },
  { v: 7776000, label: "90d", long: "90 days" },
  { v: 31536000, label: "1y", long: "year" },
  { v: 315360000, label: "All", long: "all time" },
];
export const KB_DEFAULT_WINDOW = 604800;
export const KB_ALL_WINDOW = 315360000;

export function clampKbWindow(raw) {
  const n = Number(raw);
  return KB_WINDOWS.some((w) => w.v === n) ? n : KB_DEFAULT_WINDOW;
}
export function windowLong(v) {
  return KB_WINDOWS.find((w) => w.v === v)?.long ?? "";
}

// Change against the previous period for one headline figure.
//   goodWhenUp — kills and ISK destroyed are good news when they rise; losses
//   and ISK lost are bad news when they rise.
// Returns null when there is nothing to compare against (no previous period,
// or a figure nobody read): an absent delta, never a "+0".
export function periodDelta(cur, prev, { goodWhenUp = true } = {}) {
  if (cur == null || prev == null || !Number.isFinite(cur) || !Number.isFinite(prev)) return null;
  const diff = cur - prev;
  const dir = diff > 0 ? "up" : diff < 0 ? "down" : "flat";
  // A percentage of zero is undefined, not infinite — show the raw change only.
  const pct = prev > 0 ? (diff / prev) * 100 : null;
  const tone = dir === "flat" ? "flat" : (dir === "up") === goodWhenUp ? "good" : "bad";
  return { diff, pct, dir, tone };
}

// How an ISK-efficiency ring reads, graded against break-even: above the 50%
// tick we destroy more than we lose, below it we don't. With nothing on either
// side there is no reading — gray, never green or red. One copy for the
// Killboard Overview and Home, which used to draw every reading green.
export function efficiencyReading(totals) {
  const eff = totals?.efficiency;
  const engaged = (Number(totals?.kills) || 0) + (Number(totals?.losses) || 0) > 0;
  if (eff == null || !Number.isFinite(eff)) {
    return { color: "var(--text-faint)", sub: engaged ? "no ISK either way" : "no engagements", fraction: 0 };
  }
  return { color: eff >= 50 ? "var(--sell)" : "var(--danger)", sub: eff >= 50 ? "above break-even" : "below break-even", fraction: eff / 100 };
}

// ISK efficiency for one row — destroyed / (destroyed + lost) — or null when
// neither side has a value, so a pilot with no ISK either way isn't "0%".
export function iskEfficiency(destroyed, lost) {
  const d = Number(destroyed) || 0;
  const l = Number(lost) || 0;
  return d + l > 0 ? (d / (d + l)) * 100 : null;
}

// Sort leaderboard rows by a column. Nulls sort last in BOTH directions — an
// unknown is not the smallest value. Name sorts are ascending-first; ties fall
// back to kills then name so the order is stable.
export function sortPilots(rows, key, dir = "desc") {
  const sign = dir === "asc" ? 1 : -1;
  const val = (r) => (key === "efficiency" ? iskEfficiency(r.iskDestroyed, r.iskLost) : r[key]);
  return [...(rows || [])].sort((a, b) => {
    if (key === "characterName") return sign * String(a.characterName).localeCompare(String(b.characterName));
    const x = val(a);
    const y = val(b);
    if (x == null && y == null) return 0;
    if (x == null) return 1;
    if (y == null) return -1;
    return sign * (x - y) || (b.kills - a.kills) || String(a.characterName).localeCompare(String(b.characterName));
  });
}

// How loudly a feed row is drawn, by ISK value. Thresholds are round numbers a
// member already thinks in: a billion-ISK mail is an event, a quarter-billion
// one is worth a second look, the rest is routine.
export const ISK_TIER_BIG = 1e9;
export const ISK_TIER_MID = 2.5e8;
export function iskTier(value) {
  const v = Number(value) || 0;
  return v >= ISK_TIER_BIG ? "big" : v >= ISK_TIER_MID ? "mid" : "base";
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// "Sat 14 Nov" (EVE/UTC) — the year is added only when it isn't this one.
export function dayLabel(dayIso, now = Date.now()) {
  const d = new Date(`${dayIso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return dayIso;
  const base = `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  return d.getUTCFullYear() === new Date(now).getUTCFullYear() ? base : `${base} ${d.getUTCFullYear()}`;
}
export function monthLabel(ym) {
  const [y, m] = String(ym).split("-").map(Number);
  return MONTHS[m - 1] ? `${MONTHS[m - 1]} ${y}` : String(ym);
}

// Group newest-first feed rows into UTC days with a per-day tally.
//
// `hasMore` marks the LAST group as possibly incomplete: the page boundary can
// fall mid-day, and a daily total that silently omits the rows not yet loaded
// would be a wrong number wearing a confident label.
export function groupFeedByDay(rows, hasMore = false) {
  const groups = [];
  let cur = null;
  for (const k of rows || []) {
    const day = String(k.time || "").slice(0, 10) || "unknown";
    if (!cur || cur.day !== day) {
      cur = { day, rows: [], kills: 0, losses: 0, iskDestroyed: 0, iskLost: 0, partial: false };
      groups.push(cur);
    }
    cur.rows.push(k);
    const v = Number(k.totalValue) || 0;
    if (k.isLoss) { cur.losses += 1; cur.iskLost += v; } else { cur.kills += 1; cur.iskDestroyed += v; }
  }
  if (hasMore && groups.length) groups[groups.length - 1].partial = true;
  return groups;
}

// The feed's filters ⇄ a query string for /api/killboard/list. One builder, so
// "Load more" can't pass its arguments in a different order from the first
// page (it once sent the page number in the solo slot).
export function feedQuery(f, page = 0) {
  const q = new URLSearchParams();
  q.set("filter", f?.filter || "all");
  q.set("page", String(page));
  if (f?.shipClass) q.set("shipClass", f.shipClass);
  if (f?.solo) q.set("solo", "1");
  if (f?.system?.id) q.set("system", String(f.system.id));
  if (f?.ship?.id) q.set("ship", String(f.ship.id));
  if (f?.pilot?.id) q.set("pilot", String(f.pilot.id));
  return q.toString();
}
