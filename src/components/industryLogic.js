// React-free logic for the Industry tab, the same split as markdownTokens.js
// out of MarkdownText.jsx: frontend tests run in plain Node with no jsdom, so
// anything worth asserting lives here rather than inside the .jsx.

/**
 * Domain for a net-worth chart.
 *
 * NOT ZERO-CENTRED, and that is the reason this exists rather than reusing
 * IncomeCharts' CumulativeBalanceLine. That one straddles zero because an
 * income series legitimately goes negative. A net-worth series is
 * always-positive and usually clustered — anchoring the axis at zero spends
 * most of the canvas on empty space below the data and renders a 10% move as a
 * flat line.
 *
 * The consequence is that the chart MUST say so. `zeroBased` is false whenever
 * the floor is lifted, and the component renders a caption off it: an axis that
 * silently starts at 900 B makes a 2% wobble look like a collapse.
 */
export function chartDomain(values, { headroom = 0.08 } = {}) {
  const nums = (values ?? []).map(Number).filter(Number.isFinite);
  if (!nums.length) return { min: 0, max: 1, zeroBased: true };

  const lo = Math.min(...nums);
  const hi = Math.max(...nums);

  // A flat series still needs a box to draw in.
  if (lo === hi) {
    const pad = Math.abs(lo) * headroom || 1;
    return { min: lo - pad, max: hi + pad, zeroBased: false };
  }

  const span = hi - lo;
  const min = lo - span * headroom;
  const max = hi + span * headroom;

  // If the data reaches near zero anyway, anchor there — it reads better and
  // costs nothing.
  if (min <= 0 || lo < span * 0.15) return { min: Math.min(0, min), max, zeroBased: true };
  return { min, max, zeroBased: false };
}

/**
 * The change between the first and last point, as ISK and as a fraction.
 *
 * Returns pct: null when the starting value is zero or missing. A percentage
 * change from zero is not infinity, it is undefined — and "+∞%" on a member's
 * first week is the kind of number that makes people distrust the whole page.
 */
/**
 * What a net-worth reading is made of, biggest first.
 *
 * `parts` are the components that were READ and hold something, each with its
 * share of their sum and its length relative to the biggest (`rel`, for a bar).
 * `unread` names the components whose figure is null — a wallet nobody could
 * read is unknown, not empty, so it is listed in words and never drawn as a
 * zero-length bar. Returns null when nothing readable holds any value.
 */
export const NETWORTH_PARTS = [
  { key: "wallet", label: "Wallet", field: "walletBalance" },
  { key: "assets", label: "Assets", field: "assetValue" },
  { key: "sellOrders", label: "Sell orders", field: "sellOrderValue" },
  { key: "escrow", label: "Buy escrow", field: "buyEscrow" },
  { key: "plex", label: "PLEX vault", field: "plexValue", optional: true },
  { key: "corp", label: "Corp wallets", field: "corpWalletValue", optional: true },
];

export function networthComposition(cur) {
  if (!cur) return null;
  const parts = [];
  const unread = [];
  for (const p of NETWORTH_PARTS) {
    const raw = cur[p.field];
    if (raw == null || !Number.isFinite(Number(raw))) {
      // An optional component that isn't there at all is simply not in use.
      if (!p.optional) unread.push(p.label);
      continue;
    }
    const value = Number(raw);
    if (value > 0) parts.push({ key: p.key, label: p.label, value });
  }
  // Some characters' wallets read and some not: the Wallet bar is drawn, but
  // short — say by how many.
  const missing = Number(cur.walletUnread) || 0;
  if (missing > 0 && cur.walletBalance != null) {
    unread.push(`the wallet of ${missing} ${missing === 1 ? "character" : "characters"}`);
  }
  if (!parts.length) return null;
  parts.sort((a, b) => b.value - a.value);
  const total = parts.reduce((s, p) => s + p.value, 0);
  const top = parts[0].value;
  return {
    total,
    parts: parts.map((p) => ({ ...p, share: p.value / total, rel: p.value / top })),
    unread,
  };
}

export function networthDelta(series) {
  // Number(null) is 0, not NaN — so `Number.isFinite(Number(p.total))` admits a
  // null total as a real reading of zero, which is precisely the "you were
  // broke that day" claim the carry-forward exists to avoid making.
  const pts = (series ?? []).filter((p) => {
    const v = p?.total;
    return v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v));
  });
  if (pts.length < 2) return { abs: null, pct: null, from: null, to: null };
  const from = Number(pts[0].total);
  const to = Number(pts[pts.length - 1].total);
  const abs = to - from;
  return { abs, pct: from > 0 ? abs / from : null, from, to };
}

/** Sort helper for the asset table. Nulls sink, whichever direction. */
export function sortAssetRows(rows, key, dir = "desc") {
  const sign = dir === "asc" ? 1 : -1;
  const value = (r) => {
    switch (key) {
      case "name": return r.typeName ?? "";
      case "location": return r.locationName ?? "";
      case "character": return r.characterName ?? "";
      case "quantity": return r.quantity ?? 0;
      default: return r.estValue;
    }
  };
  return [...(rows ?? [])].sort((a, b) => {
    const av = value(a);
    const bv = value(b);
    // An unpriced item sorts to the bottom either way. It is not worth zero —
    // we simply do not know — so letting it lead an ascending sort by value
    // would put "we don't know" above "this is cheap".
    if (av === null || av === undefined) return 1;
    if (bv === null || bv === undefined) return -1;
    if (typeof av === "string") return sign * av.localeCompare(bv);
    return sign * (av - bv);
  });
}

/** CSV for the asset table. Same shape as srpLosses.js's builder. */
export function assetCsv(rows) {
  const esc = (v) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ["Item", "Quantity", "Character", "Location", "Hangar", "Est. value"];
  const body = (rows ?? []).map((r) => [
    r.typeName ?? r.typeId, r.quantity, r.characterName ?? r.characterId,
    // The literal string, not a blank: a reader scanning the export should see
    // that we could not name the place, not wonder whether a cell was dropped.
    r.locationName ?? `Unnamed location ${r.locationId}`,
    r.locationFlag,
    r.estValue === null || r.estValue === undefined ? "unpriced" : Math.round(r.estValue),
  ].map(esc).join(","));
  return [head.join(","), ...body].join("\n");
}

/** A blueprint's short label: "ME 10 / TE 20 · BPO" or "· 30 runs". */
export function bpLabel(bp) {
  const parts = [`ME ${bp?.materialEfficiency ?? 0}`, `TE ${bp?.timeEfficiency ?? 0}`];
  // ESI records an original as runs: -1. Rendering that raw gives "-1 runs".
  parts.push(bp?.isOriginal ? "BPO" : `${bp?.runs ?? 0} runs`);
  return parts.join(" · ");
}

/**
 * How far along a job is, 0..1, plus the time left in words.
 *
 * Takes `nowMs` explicitly so it can be driven by useNow — a countdown computed
 * once at mount does not count down.
 */
export function jobProgress(job, nowMs = Date.now()) {
  const start = job?.startDate ? Date.parse(job.startDate) : NaN;
  const end = job?.endDate ? Date.parse(job.endDate) : NaN;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    return { pct: null, label: null };
  }
  if (nowMs >= end) return { pct: 1, label: "ready" };
  if (nowMs <= start) return { pct: 0, label: remaining(end - nowMs) };
  return { pct: (nowMs - start) / (end - start), label: remaining(end - nowMs) };
}

function remaining(ms) {
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return `${Math.max(1, mins)}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 48) return `${hours}h ${mins % 60}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

/** Which colour family a job state gets. */
export function jobStatusTone(state) {
  if (state === "ready") return "ready";
  if (state === "delivered") return "done";
  if (state === "cancelled" || state === "reverted") return "bad";
  if (state === "paused") return "warn";
  return "active";
}

/**
 * Which colour family a margin gets.
 *
 * A NULL margin is its own tone, never "bad". Null means we could not price
 * something — showing it in the same red as a genuine loss would tell a builder
 * a profitable build is unprofitable.
 */
export function marginTone(margin) {
  if (margin === null || margin === undefined || !Number.isFinite(margin)) return "unknown";
  if (margin >= 0.2) return "good";
  if (margin > 0) return "thin";
  return "loss";
}

/** Percentage for display. Null stays null — never rendered as 0%. */
export function fmtMargin(margin) {
  if (margin === null || margin === undefined || !Number.isFinite(margin)) return "—";
  return `${(margin * 100).toFixed(1)}%`;
}

// ── Profile → My Characters (0.107.0) ───────────────────────────────────────
// /api/characters has always returned each character's `capabilities` and
// `lastError`, and the card rendered neither — so a grant missing the wallet
// scope, or a poll that 403s on assets every half hour, looked exactly like a
// working one. These two turn them into one line each.

/**
 * What each per-character capability is called on the card, in the server's
 * CAPABILITY_NAMES order. A MIRROR of functions/api/characters/_capabilities.js
 * — industryLogic.test.js asserts the keys agree, since a capability the
 * server adds and this list lacks would silently never be reported missing.
 */
export const CHARACTER_CAPABILITY_LABELS = {
  assets: "assets",
  wallet: "wallet",
  blueprints: "blueprints",
  jobs: "industry jobs",
  orders: "market orders",
  structures: "structure names",
  corp_funds: "corp wallet",
};

/**
 * Capabilities a grant is NOT expected to carry — a MIRROR of the server's
 * OPTIONAL_CAPABILITIES (industryLogic.test.js asserts it). The corp wallet is
 * asked for only by the opt-in grant, so its absence is the normal state of
 * nearly every character and must not be reported as "not granted".
 */
export const OPTIONAL_CHARACTER_CAPABILITIES = ["corp_funds"];

/**
 * Labels of the capabilities a stored grant does NOT cover.
 *
 * Empty for a character with no grant at all (`capabilities` is [] then, and
 * "not tracked" already says everything) — reporting six missing permissions
 * on a character nobody authorized would be noise, not information.
 */
export function missingCapabilities(capabilities) {
  if (!Array.isArray(capabilities) || !capabilities.length) return [];
  const have = new Set(capabilities);
  return Object.entries(CHARACTER_CAPABILITY_LABELS)
    .filter(([key]) => !have.has(key) && !OPTIONAL_CHARACTER_CAPABILITIES.includes(key))
    .map(([, label]) => label);
}

/**
 * One short line from a stored `last_error`, or null when there is nothing a
 * member needs to know.
 *
 * The sweep joins per-feed notes with " · " (`assets: not authorized`,
 * `wallet: ESI 502`, `refresh: …`). A `budget` note means the feed was
 * deferred to the next tick for want of subrequests, not that anything failed —
 * it is dropped, so a busy tick does not paint a working character amber.
 */
export function pollErrorLabel(lastError) {
  if (!lastError || typeof lastError !== "string") return null;
  const problems = [];
  for (const part of lastError.split(" · ")) {
    const text = part.trim();
    if (!text) continue;
    const i = text.indexOf(":");
    const feed = i > 0 ? text.slice(0, i).trim() : null;
    const detail = i > 0 ? text.slice(i + 1).trim() : text;
    if (detail === "budget") continue;
    if (feed === "refresh") problems.push("EVE refused the last sign-in refresh");
    else if (feed === "networth") problems.push("net worth not updated");
    // The scope is there (that is why we tried); the in-game role is not.
    // "Not authorized" would send the member to re-authorize, which cannot
    // fix it — the fix is in EVE, not here.
    else if (feed === "corp wallet" && /role/i.test(detail)) {
      problems.push("corp wallet needs the Accountant (or Director) role in that corp");
    }
    else if (/not authorized/i.test(detail)) problems.push(`${feed ?? "a feed"} not authorized`);
    else if (feed) problems.push(`${feed} failed to read`);
    else problems.push(detail);
  }
  if (!problems.length) return null;
  return `Last read: ${[...new Set(problems)].join(", ")}`;
}

// ── PLEX vault + corp wallets (0.111.0) ─────────────────────────────────────

/** CCP's NPC corporations: 1,000,000–1,999,999. They have no readable wallet. */
export function isNpcCorp(corporationId) {
  const id = Number(corporationId);
  return Number.isFinite(id) && id >= 1_000_000 && id < 2_000_000;
}

/**
 * What the My Characters card says about one character's corp wallet.
 *
 *   null      — nothing to say: no live grant, or nothing it could read (a
 *               character in the main corp or an NPC corp is never offered it)
 *   "offer"   — not granted; the character is in another player corp, so the
 *               opt-in grant could read something. Shown as a link, not a nag.
 *   "home"    — granted, but the character is in the main corp, whose wallet
 *               is never counted as anyone's net worth
 *   "npc"     — granted, but the character is in an NPC corp
 *   "granted" — granted and readable; the card shows the Count switch
 *
 * `inCorp` is tri-state and only an explicit true/false is acted on: null is
 * "never read", and offering — or refusing — on a guess is the mistake the
 * "out of corp" tag once made.
 */
export function corpWalletState(c) {
  if (!c || c.status !== "tracked") return null;
  const granted = Array.isArray(c.capabilities) && c.capabilities.includes("corp_funds");
  if (!granted) {
    if (c.inCorp !== false || isNpcCorp(c.corporationId)) return null;
    return "offer";
  }
  if (c.inCorp === true) return "home";
  if (isNpcCorp(c.corporationId)) return "npc";
  return "granted";
}

/** "1,234 PLEX" — the vault is a count, so it is printed as one. */
export function fmtPlex(units) {
  const n = Number(units);
  if (units === null || units === undefined || !Number.isFinite(n)) return "—";
  return `${Math.round(n).toLocaleString("en-US")} PLEX`;
}

/**
 * Is an entered vault still waiting to be read?
 *
 * The vault is valued as part of the character's next reading, so for a few
 * minutes after a save the entered quantity and the one in the latest reading
 * differ. Saying "pending" then is the difference between "I saved it" and
 * "did it not take?". Both sides are normalised so "nothing entered" (null /
 * 0) and "nothing read" compare equal.
 */
export function plexPending(characterId, entered, breakdown) {
  const norm = (v) => (Number(v) > 0 ? Number(v) : null);
  const row = (breakdown ?? []).find((b) => Number(b.characterId) === Number(characterId));
  return norm(entered) !== norm(row?.plexUnits);
}
