// React-free logic for the Trust Fund tab, so it can be unit-tested in plain
// Node (same split as markdownTokens.js / doctrineLogic.js / srpLosses.js).
//
// The `kind` vocabulary used to exist in FOUR places in Fund.jsx — a label map,
// a class map, and two hand-written <option> lists — which is three chances for
// them to disagree. It lives here once now, and fundLogic.test.js asserts the
// values still match the server's ALL_KINDS.

import { buildCsv } from "./doctrineLogic.js";
import { fmtIsk } from "../lib/format.js";

// value must match functions/api/fund/_helpers.js ALL_KINDS — asserted by test.
export const KINDS = [
  { value: "deposit", label: "Deposit", cls: "kindDeposit" },
  { value: "withdrawal", label: "Withdrawal", cls: "kindWithdrawal" },
  { value: "interest", label: "Interest", cls: "kindInterest" },
  { value: "adjustment", label: "Adjustment", cls: "kindAdjustment" },
];

const KIND_BY_VALUE = new Map(KINDS.map((k) => [k.value, k]));

export function kindLabel(k) {
  return KIND_BY_VALUE.get(k)?.label ?? k;
}

export function kindClassKey(k) {
  return KIND_BY_VALUE.get(k)?.cls ?? "kindAdjustment";
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

// Guarded: the old inline copy in Fund.jsx returned "NaN-NaN" for a bad input.
// The entry form's default month. Before the tiered schedule starts, a month is
// paid on its month-end balance, so ISK arriving now is dated next month (the
// old "first month it earns" meaning); from the switch on, it's dated the month
// it changed hands and the schedule itself delays earning a month.
export function defaultEntryMonth(currentMonth, tieredSince) {
  if (tieredSince && currentMonth && currentMonth < tieredSince) return nextMonth(currentMonth) ?? currentMonth;
  return currentMonth;
}

// The flat-rate form's starting month: this month while it's still flat, else
// the last flat month (the server refuses a flat rate from the schedule on).
export function defaultFlatRateMonth(currentMonth, tieredSince) {
  if (!tieredSince || !currentMonth || currentMonth < tieredSince) return currentMonth;
  const [y, m] = String(tieredSince).split("-").map(Number);
  if (!y || !m) return currentMonth;
  const d = new Date(Date.UTC(y, m - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function nextMonth(month) {
  if (!MONTH_RE.test(String(month ?? ""))) return null;
  const [y, m] = String(month).split("-").map(Number);
  const d = new Date(Date.UTC(y, m, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

// ── Interest schedule ──────────────────────────────────────────────────────

// "2.00B" → "2B", "12.50B" stays. Bracket edges are round numbers; the
// trailing zeros only make the schedule harder to read.
export function shortIsk(v) {
  return fmtIsk(v).replace(/\.00(?=[kMBT]$)/, "");
}

// Display rows for a schedule's marginal brackets, plus the closing "above the
// cap earns nothing" row. The brackets come from the API (`summary.schedule`),
// never a client copy.
//
// Each row also carries the running total: what a balance sitting exactly at
// the top of that slice earns in all (`totalAtTop`) and as a share of that
// balance (`effectivePctAtTop`), so a big middle slice isn't misread as the
// rate a whole balance earns.
export function bracketRows(brackets) {
  const out = [];
  let prev = 0;
  let total = 0;
  for (const b of brackets ?? []) {
    const top = Number(b.upTo);
    const maxMonthly = (top - prev) * (Number(b.ratePct) / 100);
    total += maxMonthly;
    out.push({
      key: `b${b.upTo}`,
      label: prev === 0 ? `First ${shortIsk(b.upTo)}` : `${shortIsk(prev)} – ${shortIsk(b.upTo)}`,
      ratePct: Number(b.ratePct),
      maxMonthly,
      top,
      totalAtTop: total,
      effectivePctAtTop: top > 0 ? Math.round((total / top) * 10000) / 100 : null,
    });
    prev = top;
  }
  if (prev > 0) {
    out.push({ key: "above", label: `Above ${shortIsk(prev)}`, ratePct: 0, maxMonthly: 0, top: null, totalAtTop: total, effectivePctAtTop: null });
  }
  return out;
}

// The most any balance can earn in a month under `brackets` (the sum of every
// full slice), and the balance it takes to get there. Null with no brackets.
export function scheduleCeiling(brackets) {
  const rows = bracketRows(brackets).filter((r) => r.ratePct > 0);
  if (!rows.length) return null;
  const last = rows[rows.length - 1];
  return { amount: last.totalAtTop, balance: last.top, effectivePct: last.effectivePctAtTop };
}

// How a month's rate reads in a heading: a flat month shows its rate, a tiered
// month its blended effective rate — or just "tiered" when nothing earns yet.
export function rateLabel(model, ratePct) {
  const n = ratePct == null ? NaN : Number(ratePct);
  if (model === "tiered") return Number.isFinite(n) ? `tiered · ${n.toFixed(2)}% blended` : "tiered";
  return Number.isFinite(n) ? `${n.toFixed(2)}%` : "—";
}

export function pctLabel(ratePct) {
  if (ratePct == null || !Number.isFinite(Number(ratePct))) return "—";
  return `${Number(ratePct).toFixed(2)}%`;
}

// ── Dates people read ──────────────────────────────────────────────────────

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// "2026-12" → "Dec 2026". Anything malformed passes through unchanged.
export function monthLabel(month) {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(String(month ?? ""));
  return m ? `${MONTH_NAMES[Number(m[2]) - 1]} ${m[1]}` : String(month ?? "");
}

// An ISO timestamp → "Dec 30, 2026" (UTC — EVE time), or "—".
export function dayLabel(iso) {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return "—";
  return `${MONTH_NAMES[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

// ── Entering ISK ───────────────────────────────────────────────────────────

const ISK_SUFFIX = { k: 1e3, m: 1e6, mil: 1e6, b: 1e9, bil: 1e9, t: 1e12 };

// What a leader types into an amount box: "5b", "1.5B", "500m", "250k",
// "5,000,000,000", "5 000 000 000 isk". Returns the ISK value rounded to the
// cent, or null when it isn't an amount — never 0 for junk. A leading "-" is
// accepted only with `allowNegative` (a downward correction).
export function parseIskInput(text, { allowNegative = false } = {}) {
  const raw = String(text ?? "").trim().toLowerCase().replace(/[\s,_]/g, "").replace(/isk$/, "");
  const m = /^(-)?(\d+(?:\.\d+)?|\.\d+)(k|m|mil|b|bil|t)?$/.exec(raw);
  if (!m) return null;
  if (m[1] && !allowNegative) return null;
  const n = Number(m[2]) * (m[3] ? ISK_SUFFIX[m[3]] : 1) * (m[1] ? -1 : 1);
  if (!Number.isFinite(n) || Math.abs(n) > Number.MAX_SAFE_INTEGER) return null;
  const isk = Math.round(n * 100) / 100;
  return isk === 0 ? null : isk;
}

// The amount as EVE's Give ISK box wants it pasted: digits, no separators,
// cents only when there are any.
export function iskForClipboard(amount) {
  const n = Math.round(Number(amount) * 100) / 100;
  if (!Number.isFinite(n)) return "";
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

// ── Activity chart ─────────────────────────────────────────────────────────

// The fund was seeded with every existing investor's principal backdated to one
// inception month. Left in, that single bar is so much larger than any real
// month that every subsequent month renders as a flat line. It is dropped only
// when it is the FIRST month on screen — scroll past it and the data is real.
export function activityChartRows(data, inceptionMonth) {
  const rows = (data ?? []).map((d) => ({ ...d }));
  if (rows.length && inceptionMonth && rows[0].month === inceptionMonth) {
    rows[0] = { ...rows[0], deposits: 0, inceptionTrimmed: true };
  }
  return rows;
}

// Fund's monthlyActivity -> the shape IncomeCharts' MonthlyStackedBars takes,
// so the tab stops hand-rolling a bar chart out of divs.
export function toIncomeChartData(rows) {
  return (rows ?? []).map((r) => ({
    month: r.month,
    inflow: r.deposits ?? 0,
    outflow: r.payouts ?? 0,
    net: (r.deposits ?? 0) - (r.payouts ?? 0),
  }));
}

// ── Interest status ────────────────────────────────────────────────────────

// Months that need leadership's attention, worst first. `due` is deliberately
// NOT actionable-by-default: the current month hasn't been run yet, which is
// normal, and surfacing it as a problem every day trains people to ignore the
// banner that matters.
// Past months that need leadership: unpaid, half-paid, or paid wrong. The
// current month is never on this list — it's paid when it ends.
export function actionableMonths(interestStatus) {
  const list = interestStatus ?? [];
  const current = list.at(-1)?.month;
  return list.filter(
    (m) => m.status === "missing" || m.status === "mismatch" || (m.status === "partial" && m.month !== current)
  );
}

export const MONTH_STATUS_LABEL = {
  done: "paid",
  partial: "part paid",
  mismatch: "wrong amount",
  acknowledged: "paid as intended",
  missing: "unpaid",
  due: "this month",
  none: "nothing owed",
};

// The month the payout checklist opens on: the oldest month still owed, else
// the current one.
export function defaultPayoutMonth(interestStatus, currentMonth) {
  const owed = actionableMonths(interestStatus).find((m) => m.status !== "mismatch");
  return owed?.month ?? currentMonth;
}

export function interestBannerText(interestStatus) {
  const items = actionableMonths(interestStatus);
  if (!items.length) return null;
  const missing = items.filter((m) => m.status === "missing");
  const partial = items.filter((m) => m.status === "partial");
  const mismatch = items.filter((m) => m.status === "mismatch");
  const parts = [];
  if (missing.length) {
    parts.push(
      `${missing.length} month${missing.length === 1 ? "" : "s"} unpaid (${missing.map((m) => m.month).join(", ")})`
    );
  }
  if (partial.length) {
    parts.push(
      `${partial.length} partly paid (${partial.map((m) => m.month).join(", ")})`
    );
  }
  if (mismatch.length) {
    parts.push(
      `${mismatch.length} paid a different amount than owed (${mismatch.map((m) => m.month).join(", ")})`
    );
  }
  return parts.join(" · ");
}

// ── Sorting ────────────────────────────────────────────────────────────────

function cmp(a, b) {
  if (a == null && b == null) return 0;
  if (a == null) return 1; // nulls last, both directions
  if (b == null) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b));
}

export function sortRows(rows, key, dir = "desc") {
  if (!key) return rows ?? [];
  const mult = dir === "asc" ? 1 : -1;
  return [...(rows ?? [])].sort((x, y) => {
    const a = x?.[key];
    const b = y?.[key];
    if (a == null || b == null) return cmp(a, b); // nulls last regardless of dir
    return cmp(a, b) * mult;
  });
}

// ── CSV ────────────────────────────────────────────────────────────────────

export const INVESTOR_CSV_COLUMNS = [
  { key: "characterName", label: "Character" },
  { key: "balance", label: "Balance (ISK)" },
  { key: "monthlyReturn", label: "This month (ISK)" },
  { key: "effectivePct", label: "This month effective %" },
  { key: "nextMonthReturn", label: "Next month est. (ISK)" },
  { key: "nextEffectivePct", label: "Next month effective %" },
  { key: "interestPaid", label: "Interest paid to date (ISK)" },
  { key: "lastActivityAt", label: "Last activity" },
];

export const LEDGER_CSV_COLUMNS = [
  { key: "recordedAt", label: "Recorded" },
  { key: "characterName", label: "Character" },
  { key: "kind", label: "Kind" },
  { key: "amount", label: "Amount (ISK)" },
  { key: "effectiveMonth", label: "Effective month" },
  { key: "notes", label: "Notes" },
  { key: "recordedByName", label: "Recorded by" },
];

export function buildInvestorCsv(rows) {
  return buildCsv(rows ?? [], INVESTOR_CSV_COLUMNS);
}

export function buildLedgerCsv(rows) {
  return buildCsv(rows ?? [], LEDGER_CSV_COLUMNS);
}

// ── Ledger filtering ───────────────────────────────────────────────────────

// Server-side params for /api/fund/ledger. Empty values are omitted rather than
// sent blank, since every filter there fails closed on a malformed value.
export function ledgerQuery({ limit = 25, offset = 0, characterId, kind, month } = {}) {
  const p = new URLSearchParams();
  p.set("limit", String(limit));
  if (offset) p.set("offset", String(offset));
  if (characterId) p.set("characterId", String(characterId));
  if (kind) p.set("kind", kind);
  if (month) p.set("month", month);
  return p.toString();
}

// ── Headline (FundHero) ────────────────────────────────────────────────────

// A round axis top at or above `max`: a short list of round steps × 10^n, fine
// enough that the line uses most of the chart's height.
export function niceCeil(max) {
  const v = Number(max);
  if (!Number.isFinite(v) || v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

// The fund-size area chart's geometry. The y axis starts at 0, always: an area
// that starts mid-air exaggerates growth. Null when there's nothing to draw.
export function growthChart(growth, { width = 600, height = 180, padX = 8, padTop = 16, padBottom = 22 } = {}) {
  const rows = (growth ?? []).filter((g) => Number.isFinite(Number(g?.principal)));
  if (rows.length === 0) return null;
  // 5% headroom so the latest point never sits on the top edge.
  const max = Math.max(...rows.map((g) => Number(g.principal)));
  const yMax = niceCeil(max * 1.05);
  const innerW = width - padX * 2;
  const innerH = height - padTop - padBottom;
  const base = padTop + innerH;
  const step = rows.length > 1 ? innerW / (rows.length - 1) : 0;
  const points = rows.map((g, i) => ({
    ...g,
    x: rows.length > 1 ? padX + i * step : width / 2,
    y: base - (Number(g.principal) / yMax) * innerH,
  }));
  // A lone month is drawn as a flat line across the chart, not a dot.
  const drawn = points.length > 1 ? points : [{ ...points[0], x: padX }, { ...points[0], x: width - padX }];
  const line = drawn.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const area = `${line} L${drawn[drawn.length - 1].x.toFixed(1)},${base} L${drawn[0].x.toFixed(1)},${base} Z`;
  // An empty fund gets no scale: "1" over a flat line at 0 says nothing.
  const gridlines = max > 0 ? [0.5, 1].map((f) => ({ value: yMax * f, y: base - f * innerH })) : [];
  return { width, height, base, yMax, points, line, area, gridlines };
}

// The point under a pointer at `x` (chart units): the nearest month.
export function nearestPoint(points, x) {
  if (!points?.length) return null;
  let best = points[0];
  for (const p of points) if (Math.abs(p.x - x) < Math.abs(best.x - x)) best = p;
  return best;
}

// How much the fund grew over the last `back` months shown (or since the first
// one, if fewer). Null — not 0 — with under two months, or nothing to compare.
export function growthDelta(growth, back = 3) {
  const rows = growth ?? [];
  if (rows.length < 2) return null;
  const last = rows[rows.length - 1];
  const from = rows[Math.max(0, rows.length - 1 - back)];
  const a = Number(from.principal);
  const b = Number(last.principal);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return { fromMonth: from.month, change: b - a, pct: a > 0 ? ((b - a) / a) * 100 : null };
}

// The best monthly rate a schedule pays (its first slice), or null.
export function topRatePct(schedule) {
  const rates = (schedule?.brackets ?? []).map((b) => Number(b.ratePct)).filter(Number.isFinite);
  return rates.length ? Math.max(...rates) : null;
}

// Whole months the fund has been running, counting the first: May→Nov = 7.
export function monthsRunning(firstMonth, currentMonth) {
  const re = /^(\d{4})-(\d{2})$/;
  const a = re.exec(String(firstMonth ?? ""));
  const b = re.exec(String(currentMonth ?? ""));
  if (!a || !b) return null;
  const n = (Number(b[1]) - Number(a[1])) * 12 + (Number(b[2]) - Number(a[2])) + 1;
  return n > 0 ? n : null;
}

// ── Investor shares (the investors section's donut + table swatches) ────────

// The dataviz reference palette's dark categorical steps, in its validated
// order. That order is validated for NEIGHBORS only (adjacent-pair CVD ΔE ≥
// 8.4, normal-vision ≥ 19.3 on the dark surface; under --pairs all it fails),
// so slots must follow the order the slices are drawn in. Eight at most:
// past that, the smallest holdings fold into "Other", never a generated
// ninth hue.
export const SHARE_COLORS = ["#3987e5", "#d95926", "#199e70", "#c98500", "#d55181", "#0ca30c", "#9085e9", "#e66767"];
export const SHARE_OTHER_COLOR = "#6f6151"; // --text-faint: "everyone else", not a series

// Each funded investor's slice of the fund, largest first, colored in that
// order. On a ring, which colors touch is decided by slice order, and the
// palette is only safe for neighbors, so the colors follow the order —
// a deliberate exception to "color follows the entity". The table is sorted
// the same way, so a name's dot always matches its slice.
//
// The ring also closes: the last slice touches the first. Every slot passes
// beside slot 1 except violet, so with exactly seven slices violet is skipped
// (green then sits beside red: CVD ΔE 7.1, inside the warn band, which the
// slice gaps and the named legend cover).
export function investorShares(investors, principal, max = SHARE_COLORS.length) {
  const active = (investors ?? []).filter((i) => Number(i.balance) > 0);
  const total = Number(principal) > 0 ? Number(principal) : active.reduce((s, i) => s + Number(i.balance), 0);
  if (!total || !active.length) return [];
  const byBalance = [...active].sort((a, b) => b.balance - a.balance || a.characterId - b.characterId);
  const overflow = byBalance.length > max;
  const shown = overflow ? byBalance.slice(0, max - 1) : byBalance;
  const VIOLET = 6;
  const slots = shown.length === 7 && !overflow
    ? SHARE_COLORS.filter((_, i) => i !== VIOLET)
    : SHARE_COLORS;
  const out = shown.map((inv, i) => ({
    characterId: inv.characterId,
    characterName: inv.characterName,
    balance: inv.balance,
    pct: (inv.balance / total) * 100,
    color: slots[i],
  }));
  if (overflow) {
    const rest = byBalance.slice(max - 1);
    const bal = rest.reduce((s, i) => s + Number(i.balance), 0);
    out.push({ characterId: null, characterName: `${rest.length} others`, balance: bal, pct: (bal / total) * 100, color: SHARE_OTHER_COLOR });
  }
  return out;
}

// Donut arcs for `shares`, as SVG path data on a `size` box. Each slice gets
// a small angular gap so adjacent colors never touch; a lone investor is a
// full ring.
export function donutArcs(shares, { size = 160, thickness = 22, gapDeg = 1.6 } = {}) {
  const list = (shares ?? []).filter((s) => s.pct > 0);
  if (!list.length) return [];
  const r = size / 2 - thickness / 2;
  const c = size / 2;
  if (list.length === 1) return [{ ...list[0], d: null, full: true, r, c }];
  let start = -90;
  return list.map((s) => {
    const sweep = (s.pct / 100) * 360;
    const gap = Math.min(gapDeg, sweep / 3);
    const a0 = ((start + gap / 2) * Math.PI) / 180;
    const a1 = ((start + sweep - gap / 2) * Math.PI) / 180;
    start += sweep;
    const p = (a) => `${(c + r * Math.cos(a)).toFixed(2)},${(c + r * Math.sin(a)).toFixed(2)}`;
    const large = sweep - gap > 180 ? 1 : 0;
    return { ...s, d: `M${p(a0)} A${r},${r} 0 ${large} 1 ${p(a1)}`, full: false, r, c };
  });
}

// Interest paid each month of `year`, from the summary's cumulative `growth`.
// A month with nothing paid is 0 (it's a count of ISK actually sent), and
// months before the series starts aren't invented.
export function monthlyInterestPaid(growth, year) {
  const rows = growth ?? [];
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    if (!String(rows[i].month).startsWith(`${year}-`)) continue;
    const prev = i > 0 ? Number(rows[i - 1].interestPaid) || 0 : 0;
    out.push({ month: rows[i].month, amount: Math.max(0, (Number(rows[i].interestPaid) || 0) - prev) });
  }
  return out;
}
