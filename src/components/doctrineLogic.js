// Pure, React-free logic for the Doctrines tab (`Inventory.jsx`).
//
// Split out of the component for the same reason `srpLosses.js`,
// `markdownTokens.js`, `whClasses.js` and `mapOverlays.js` were: frontend tests
// run in Node with no jsdom, so anything that lives in a `.jsx` file is
// untestable. Everything here is deterministic and does no I/O.

// ── Contract-title matching ────────────────────────────────────────────────

// Match contract titles to doctrine names tolerantly: lowercase, NFKC
// normalize (canonicalize composed/decomposed forms), strip zero-width
// chars, unify the various Unicode dashes to a plain hyphen, and collapse
// any whitespace run (including non-breaking spaces) to a single space.
// This is what lets "Wolfpack - Coercer Navy Issue" with a stray U+00A0
// or U+2013 match the corp's "WOLFPACK - Coercer Navy Issue" doctrine.
//
// MIRROR: kept byte-for-byte in sync with normalizeTitle in
// functions/api/inventory/_sales.js — the server matches the same titles, so
// change them together (same convention as the stations/militias mirrors).
// `functions/api/inventory/sales.test.js` asserts the two agree, so the mirror
// is enforced rather than merely requested.
export function normalizeTitle(s) {
  if (typeof s !== "string") return "";
  return s
    .normalize("NFKC")
    .replace(/[​-‏⁠﻿]/g, "") // zero-width chars + BOM
    .replace(/[‐-―−]/g, "-")      // unicode dashes -> hyphen
    .replace(/\s+/g, " ")                        // collapse whitespace
    .trim()
    .toLowerCase();
}

// The contract title a doctrine entry expects, in normalized form.
export function contractPattern(entry) {
  return normalizeTitle(`${entry?.doctrine ?? ""} - ${entry?.name ?? ""}`);
}

// ── Doctrine tag color palette ─────────────────────────────────────────────
// Deterministic: same doctrine string always maps to the same color.
// Muted/desaturated tones — group identity stays distinguishable for scanning
// but sits quietly in the warm dark theme instead of competing with the single
// orange accent.
export const DOC_COLORS = [
  { color: "#b794c6", borderColor: "rgba(183,148,198,0.32)", backgroundColor: "rgba(183,148,198,0.06)" }, // muted violet
  { color: "#c98f78", borderColor: "rgba(201,143,120,0.32)", backgroundColor: "rgba(201,143,120,0.06)" }, // terracotta
  { color: "#84acc6", borderColor: "rgba(132,172,198,0.32)", backgroundColor: "rgba(132,172,198,0.06)" }, // muted blue
  { color: "#7cc6a6", borderColor: "rgba(124,198,166,0.32)", backgroundColor: "rgba(124,198,166,0.06)" }, // muted mint
  { color: "#c690b0", borderColor: "rgba(198,144,176,0.32)", backgroundColor: "rgba(198,144,176,0.06)" }, // muted mauve
  { color: "#c9a36b", borderColor: "rgba(201,163,107,0.32)", backgroundColor: "rgba(201,163,107,0.06)" }, // muted gold
  { color: "#9fb0c4", borderColor: "rgba(159,176,196,0.32)", backgroundColor: "rgba(159,176,196,0.06)" }, // slate blue
  { color: "#cf928c", borderColor: "rgba(207,146,140,0.32)", backgroundColor: "rgba(207,146,140,0.06)" }, // muted clay red
  { color: "#8fb6bf", borderColor: "rgba(143,182,191,0.32)", backgroundColor: "rgba(143,182,191,0.06)" }, // muted teal
  { color: "#c6a07a", borderColor: "rgba(198,160,122,0.32)", backgroundColor: "rgba(198,160,122,0.06)" }, // tan
  { color: "#9bbf8f", borderColor: "rgba(155,191,143,0.32)", backgroundColor: "rgba(155,191,143,0.06)" }, // muted sage
  { color: "#b0a0c8", borderColor: "rgba(176,160,200,0.32)", backgroundColor: "rgba(176,160,200,0.06)" }, // muted lavender
];

export function docColor(tag) {
  let h = 0;
  const s = (tag ?? "").toUpperCase();
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return DOC_COLORS[h % DOC_COLORS.length];
}

// A doctrine's hex color (#rrggbb) → rgba() at the requested alpha, so the
// bulletin box can be tinted with the same hue as the doctrine heading.
export function hexToRgba(hex, alpha) {
  const n = parseInt(String(hex).slice(1), 16);
  if (!Number.isFinite(n)) return `rgba(0, 0, 0, ${alpha})`;
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

// ── EFT fitting parsing ────────────────────────────────────────────────────

// The `[Ship, Fit name]` header line, or null if the text isn't EFT-shaped.
export function parseEftHeader(text) {
  if (!text) return null;
  const firstLine = text.trim().split("\n")[0].trim();
  if (!firstLine.startsWith("[") || !firstLine.includes(",")) return null;
  const inner = firstLine.slice(1, firstLine.lastIndexOf("]"));
  const ci = inner.indexOf(",");
  const ship = inner.slice(0, ci).trim();
  const fitName = inner.slice(ci + 1).trim();
  return ship ? { ship, fitName } : null;
}

// EFT block → [{ name, qty }]. The hull counts once (from the header line);
// bracketed lines elsewhere are slot separators and are dropped.
export function parseEftFitting(text) {
  if (typeof text !== "string") return [];
  const lines = text.split("\n");
  const items = {};
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (line.startsWith("[") && line.endsWith("]")) {
      if (i === 0) {
        const commaIdx = line.indexOf(",");
        if (commaIdx > 1) {
          const shipName = line.slice(1, commaIdx).trim();
          if (shipName) items[shipName] = (items[shipName] || 0) + 1;
        }
      }
      continue;
    }
    if (line.startsWith("//") || line.startsWith("#")) continue;
    // Skip EFT empty-slot placeholders — not real items. Bracketed forms
    // ([Empty High slot]) are already dropped by the bracket handling above;
    // this catches the rare unbracketed variant so it isn't counted unresolved.
    if (/^empty\s+(high|med|mid|low|rig|subsystem)\s+slot$/i.test(line)) continue;
    const match = line.match(/^(.+?)\s+x(\d+)$/i);
    if (match) {
      const name = match[1].trim();
      const qty = parseInt(match[2], 10);
      if (name) items[name] = (items[name] || 0) + qty;
    } else {
      items[line] = (items[line] || 0) + 1;
    }
  }
  return Object.entries(items).map(([name, qty]) => ({ name, qty }));
}

// Cheap stable hash of an EFT fitting string — used to invalidate the cached
// type-id resolution when the doctrine's fitting changes.
export function fittingHash(text) {
  let h = 5381;
  const s = String(text ?? "");
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return h.toString(16);
}

// ── Contract content validation ────────────────────────────────────────────

// True when the contract holds ≥ qty of every required type. Extras are fine —
// people bundle ammo and spares into doctrine contracts routinely. `missing`
// enumerates the shortfalls for the UI's expanded row.
export function validateContract(items, required) {
  const have = {};
  for (const it of items ?? []) {
    if (!it?.is_included) continue;
    have[it.type_id] = (have[it.type_id] ?? 0) + (it.quantity ?? 0);
  }
  const missing = [];
  for (const req of required ?? []) {
    const h = have[req.type_id] ?? 0;
    if (h < req.qty) missing.push({ name: req.name, type_id: req.type_id, need: req.qty, have: h });
  }
  return { complete: missing.length === 0, missing };
}

// ── Stock status ───────────────────────────────────────────────────────────

// `null` while contracts haven't loaded — "unknown" is not "needed", and the
// UI must not colour a row red before it knows anything.
export function stockStatus(currentStock, target, contractsLoaded) {
  if (!contractsLoaded) return null;
  if (currentStock >= target) return "in_stock";
  return currentStock > 0 ? "low" : "needed";
}

// ── Burn rate ──────────────────────────────────────────────────────────────

// Sales-per-day per doctrine entry, from finished contracts over `windowDays`.
// Keyed `"DOCTRINE|Fit name"`, matching the row `key` the status table uses.
export function burnRates(finishedContracts, doctrine, windowDays) {
  const map = new Map();
  if (!Array.isArray(finishedContracts) || finishedContracts.length === 0) return map;
  if (!Number.isFinite(windowDays) || windowDays <= 0) return map;

  const counts = new Map();
  for (const c of finishedContracts) {
    const t = normalizeTitle(c?.title);
    if (!t) continue;
    counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  for (const entry of doctrine ?? []) {
    if (!(entry?.target > 0)) continue;
    const sold = counts.get(contractPattern(entry)) ?? 0;
    if (sold === 0) continue;
    map.set(`${entry.doctrine}|${entry.name}`, { sold, perDay: sold / windowDays });
  }
  return map;
}

// The burn chip's text + urgency. Returns null when there's nothing to say —
// a fit nobody has sold gets no projection rather than an invented "∞ days".
export function burnLabel(burn, currentStock) {
  if (!burn || !(burn.perDay > 0)) return null;
  const perWeek = burn.perDay * 7;
  const rate = perWeek >= 1 ? `${perWeek.toFixed(1)}/wk` : `${burn.perDay.toFixed(2)}/day`;
  if (currentStock === 0) return { label: `~${rate} sold`, urgent: false };

  const daysLeft = currentStock / burn.perDay;
  if (daysLeft < 7) return { label: `~${Math.max(1, Math.round(daysLeft))}d left (${rate})`, urgent: true };
  if (daysLeft < 30) return { label: `~${Math.round(daysLeft)}d left (${rate})`, urgent: false };
  return { label: rate, urgent: false };
}

// ── Sorting ────────────────────────────────────────────────────────────────

const STATUS_ORDER = { needed: 0, low: 1, in_stock: 2 };

// Sort the Stock Status rows. `prices` is the suggested-price map, which lives
// outside the row objects because it fills in asynchronously.
export function sortStatusRows(rows, col, dir, prices = {}) {
  const pick = (r) => {
    switch (col) {
      case "doctrine":  return r.doctrine;
      case "fitting":   return r.name;
      case "current":   return r.currentStock;
      case "target":    return r.target;
      case "avg":       return r.avgListed ?? -1;
      case "suggested": return prices[r.key] ?? -1;
      case "status":
      default:          return STATUS_ORDER[r.status] ?? 3;
    }
  };
  return [...rows].sort((a, b) => {
    const av = pick(a); const bv = pick(b);
    const cmp = typeof av === "string" ? av.localeCompare(bv) : av - bv;
    return dir === "asc" ? cmp : -cmp;
  });
}

// Generic sort for the Sales rollup tables, which are plain `{ [key]: value }`
// rows. Strings compare with localeCompare, everything else numerically, and
// null/undefined always sorts last regardless of direction — an unknown value
// isn't a small one.
export function sortRows(rows, col, dir) {
  if (!col) return [...(rows ?? [])];
  return [...(rows ?? [])].sort((a, b) => {
    const av = a?.[col]; const bv = b?.[col];
    const aNull = av == null; const bNull = bv == null;
    if (aNull && bNull) return 0;
    if (aNull) return 1;
    if (bNull) return -1;
    const cmp = typeof av === "string" && typeof bv === "string"
      ? av.localeCompare(bv)
      : Number(av) - Number(bv);
    return dir === "asc" ? cmp : -cmp;
  });
}

// ── Price drift ────────────────────────────────────────────────────────────

// Minimum sales on each side before a recent-vs-all-time comparison is worth
// showing. Below this a single unusual contract swings the percentage wildly,
// and the UI would state it with unearned confidence.
export const DRIFT_MIN_SAMPLE = 3;

// Returns { pct, significant } or null when there's nothing to compare.
// `significant` gates the colouring: enough sales on both sides AND a move
// bigger than the threshold.
export function priceDrift(fit, threshold = 0.10) {
  const avg = fit?.avgPrice ?? (fit?.count > 0 ? fit.isk / fit.count : null);
  const recent = fit?.recentAvgPrice ?? null;
  if (avg == null || recent == null || !(avg > 0)) return null;

  const pct = (recent - avg) / avg;
  const sampled = (fit.count ?? 0) >= DRIFT_MIN_SAMPLE
    && (fit.recentCount ?? 0) >= DRIFT_MIN_SAMPLE;
  return { pct, significant: sampled && Math.abs(pct) > threshold, recentCount: fit.recentCount ?? 0 };
}

// ── CSV ────────────────────────────────────────────────────────────────────

function csvCell(v) {
  if (v == null) return "";
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// `columns` is [{ key, label, value? }]. Kept pure so the export can be tested
// without a DOM — the Blob/anchor dance stays at the call site.
export function buildCsv(rows, columns) {
  const head = columns.map((c) => csvCell(c.label)).join(",");
  const body = (rows ?? []).map((r) =>
    columns.map((c) => csvCell(c.value ? c.value(r) : r?.[c.key])).join(",")
  );
  return [head, ...body].join("\n");
}

// The restock shopping list, as rows ready for `buildCsv` or clipboard text.
export function restockRows(rows, prices = {}) {
  return (rows ?? [])
    .filter((r) => r.status === "needed" || r.status === "low")
    .map((r) => {
      const need = Math.max(0, r.target - r.currentStock);
      const unit = prices[r.key] ?? null;
      return {
        doctrine: r.doctrine,
        fitting: r.name,
        inStock: r.currentStock,
        target: r.target,
        need,
        unitPrice: unit,
        totalPrice: unit != null ? unit * need : null,
      };
    });
}

// ── Sales chart ────────────────────────────────────────────────────────────

// `YYYY-MM` → months since year 0, and back. Month keys are compared and
// stepped as integers so no Date arithmetic (and no timezone) is involved —
// the keys the endpoint emits are already UTC.
function monthIndex(key) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(key ?? ""));
  if (!m) return null;
  const month = Number(m[2]);
  if (month < 1 || month > 12) return null;
  return Number(m[1]) * 12 + (month - 1);
}

function monthKeyAt(index) {
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
}

// The monthly rollup carries only months that had a sale, so a quiet month is
// absent rather than zero — which made the chart a bar per *observation*, with
// the gaps closed up and the x-axis reading as a continuous run of months it
// wasn't. Zero-fill the gaps and extend to the current month (a corp with no
// sales this month should see the empty bar that explains the "This Month: 0"
// tile, not a chart that stops in the past).
//
// The window is capped by the history that exists: asking for 24 months of a
// 3-month-old corp shows 4 bars, not 21 empty ones. Anything after `now`
// (clock skew, a contract stamped ahead) is kept rather than truncated.
export function monthSeries(monthly, months, now = new Date()) {
  const rows = (monthly ?? [])
    .map((m) => ({ row: m, i: monthIndex(m?.month) }))
    .filter((m) => m.i != null);
  const span = Number.isFinite(months) && months > 0 ? Math.floor(months) : 12;

  const nowIndex = now.getUTCFullYear() * 12 + now.getUTCMonth();
  if (rows.length === 0) return [];

  const first = Math.min(...rows.map((m) => m.i));
  const last = Math.max(nowIndex, ...rows.map((m) => m.i));
  const start = Math.max(first, last - (span - 1));

  const byIndex = new Map(rows.map((m) => [m.i, m.row]));
  const out = [];
  for (let i = start; i <= last; i++) {
    const row = byIndex.get(i);
    out.push({
      month: monthKeyAt(i),
      count: row ? (Number(row.count) || 0) : 0,
      isk: row ? (Number(row.isk) || 0) : 0,
    });
  }
  return out;
}

// ── Markup ─────────────────────────────────────────────────────────────────

// The corp's markup is a multiplier (1.10 = +10%). These are the bounds the API
// accepts; the database carries a wider rail so widening policy later needs no
// migration.
export const MARKUP_MIN = 1.0;
export const MARKUP_MAX = 2.0;
export const MARKUP_DEFAULT = 1.10;

// Parse a percentage typed into the UI ("15") into a multiplier (1.15), or null
// if it isn't a usable number. Rounded to 4dp because `1 + pct/100` otherwise
// produces float noise that would be stored and echoed back forever.
export function markupFromPercent(input) {
  const text = String(input ?? "").trim();
  // Number("") is 0, so without this an empty box would read as a deliberate
  // 0% markup rather than "nothing typed".
  if (text === "") return null;
  const pct = Number(text);
  if (!Number.isFinite(pct)) return null;
  const m = Math.round((1 + pct / 100) * 1e4) / 1e4;
  if (m < MARKUP_MIN || m > MARKUP_MAX) return null;
  return m;
}

// Multiplier → the whole-percent figure the UI shows. 1.10 → 10.
export function markupPct(markup) {
  const m = Number.isFinite(markup) ? markup : MARKUP_DEFAULT;
  return Math.round((m - 1) * 100);
}

// Raw totals → marked-up totals. Non-finite raw values are dropped rather than
// propagated as NaN, so a bad entry can't turn a whole column into "NaN".
export function applyMarkup(rawPrices, markup) {
  const m = Number.isFinite(markup) && markup > 0 ? markup : MARKUP_DEFAULT;
  const out = {};
  for (const [key, raw] of Object.entries(rawPrices ?? {})) {
    // Number(null) is 0, so an unpriced fit would otherwise come out free
    // rather than unknown — the same distinction sumFits protects server-side.
    if (raw == null) continue;
    const v = Number(raw);
    if (!Number.isFinite(v)) continue;
    out[key] = v * m;
  }
  return out;
}

// ── Contract titles ─────────────────────────────────────────────────────────

// The exact title a member types into the contract window for this fit. Not
// normalized: this is the corp's own casing, which is what members copy.
export function contractTitle(entry) {
  return `${(entry?.doctrine ?? "").trim()} - ${(entry?.name ?? "").trim()}`;
}

// Why a doctrine entry can't be saved, or null when it can. `others` is the
// rest of the library (the entry itself excluded). Two entries whose titles
// normalize the same would match the same contracts, and both would count
// every one of them as stock — so a duplicate is refused, not just warned.
export function entryProblem(entry, others) {
  const doctrine = (entry?.doctrine ?? "").trim();
  const name = (entry?.name ?? "").trim();
  if (!doctrine) return "Enter a doctrine tag.";
  if (!name) return "Enter a fitting name.";
  const pattern = contractPattern({ doctrine, name });
  const clash = (others ?? []).find((o) => contractPattern(o) === pattern);
  if (clash) return `"${contractTitle(clash)}" is already in the library.`;
  return null;
}

// ── Contract auto-refresh ───────────────────────────────────────────────────

export const AUTO_REFRESH_MS = 60 * 60 * 1000; // hourly
// After a failed refresh, wait this long before trying on our own again —
// long enough not to hammer ESI during an outage (or a login without the
// contracts scope), short enough that a blip clears itself.
export const AUTO_RETRY_MS = 15 * 60 * 1000;

// When the next automatic contract refresh is due, as epoch-ms. 0 means "now":
// a browser that has never refreshed has nothing to show.
export function nextAutoRefreshAt(lastRefreshed, lastFailedAt) {
  const fromSuccess = Number.isFinite(lastRefreshed) && lastRefreshed > 0
    ? lastRefreshed + AUTO_REFRESH_MS
    : 0;
  const fromFailure = Number.isFinite(lastFailedAt) && lastFailedAt > 0
    ? lastFailedAt + AUTO_RETRY_MS
    : 0;
  return Math.max(fromSuccess, fromFailure);
}

// "in 42m" / "in 1h 5m" / "any moment" for the countdown beside the refresh
// button. Rounds up, so the label never says "in 0m" while time remains.
export function countdownLabel(ms) {
  if (!Number.isFinite(ms) || ms <= 30 * 1000) return "any moment";
  const mins = Math.ceil(ms / 60000);
  if (mins < 60) return `in ${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `in ${h}h` : `in ${h}h ${m}m`;
}
