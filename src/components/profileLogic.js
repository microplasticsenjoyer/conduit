// React-free helpers for the Profile tab (the markdownTokens.js split), so the
// role table's rules are testable in plain Node.

import { missingCapabilities, pollErrorLabel } from "./industryLogic.js";

/**
 * Pure. Which role rows to show, and how many were folded away.
 *
 * A row matters when the member SHOULD hold the role or DOES hold it — the
 * second includes a stale role the next sync would remove, which is precisely
 * the row that explains an "out of sync" verdict, so it is never folded. A row
 * whose on-Discord state is unknown (null) is kept too: "we could not look" is
 * not "no". Everything else is a mapped role that has nothing to do with this
 * member — for a guest, every corp title — and listing them all as rows of
 * dashes buried the two lines that mattered.
 *
 * Returns { rows, hidden } where `hidden` is the count a collapsed view leaves
 * out (reported even when `showAll` is on, so the toggle can offer to re-fold).
 */
export function visibleRoleRows(roles, { showAll = false } = {}) {
  const all = Array.isArray(roles) ? roles : [];
  const relevant = all.filter((r) => r?.desired || r?.onDiscord !== false);
  const hidden = all.length - relevant.length;
  return { rows: showAll ? all : relevant, hidden };
}

const KIND_LABELS = { base: "base", title: "title", militia: "militia", guest: "guest", manual: "manual" };

/**
 * Pure. The badge text for a role row. The old inline ternary knew three kinds
 * and printed "title" for everything else — so the guest role wore a "title"
 * badge on every guest's Profile.
 */
export function roleKindLabel(kind) {
  return KIND_LABELS[kind] ?? "role";
}

// ── Recent Discord changes (0.109.0) ────────────────────────────────────────

// What triggered a sync, as the member would say it. Keys mirror the server's
// SYNC_SOURCES; anything unknown (and pre-0.109.0 rows, which recorded none)
// reads as a plain "A sync".
const SOURCE_PHRASES = {
  sweep: "The daily sync",
  profile: "Your re-sync",
  link: "Linking Discord",
  unlink: "Unlinking a character",
  admin: "A leadership re-sync",
  main: "Changing your main",
};

/** Pure. "Director", "Director and FC", "Director, FC and Logi". */
export function joinLabels(labels) {
  const names = (labels ?? []).map((l) => l ?? "a role that's no longer managed");
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * Pure. One line of the member's Discord history, from a /api/profile
 * `roles.history` item. Returns `{ text, tone }` — tone "ok" for things gained
 * or neutral, "warn" for anything lost, refused or broken, so a demotion does
 * not read in the same colour as a promotion.
 */
export function historyLine(item) {
  switch (item?.kind) {
    case "roles": {
      const who = SOURCE_PHRASES[item.source] ?? "A sync";
      const parts = [];
      if (item.counts) {
        if (item.counts.added) parts.push(`added ${plural(item.counts.added, "role")}`);
        if (item.counts.removed) parts.push(`removed ${plural(item.counts.removed, "role")}`);
      } else {
        if (item.added?.length) parts.push(`added ${joinLabels(item.added)}`);
        if (item.removed?.length) parts.push(`removed ${joinLabels(item.removed)}`);
      }
      let text = parts.length ? `${who} ${parts.join(" and ")}` : `${who} tried to change your roles`;
      if (item.failed) text += ` — ${plural(item.failed, "change")} couldn't be applied`;
      if (item.counts) text += " (older entry — which roles wasn't recorded)";
      const lost = item.failed || item.removed?.length || item.counts?.removed;
      return { text: `${text}.`, tone: lost ? "warn" : "ok" };
    }
    case "leadership": {
      const parts = [];
      if (item.added?.length) parts.push(`granted ${joinLabels(item.added)}`);
      if (item.removed?.length) parts.push(`removed ${joinLabels(item.removed)}`);
      return { text: `Leadership ${parts.join(" and ")}.`, tone: item.removed?.length ? "warn" : "ok" };
    }
    case "unlinked":
      return {
        text: item.removed?.length
          ? `Unlinking your last character removed ${joinLabels(item.removed)}.`
          : `Unlinking your last character removed ${plural(item.count ?? 0, "role")}.`,
        tone: "warn",
      };
    case "notInServer":
      return { text: "The bot couldn't find you in the Discord server, so nothing could be synced.", tone: "warn" };
    case "nickname":
      return { text: "Discord wouldn't change your nickname.", tone: "warn" };
    case "corp":
      return item.joined
        ? { text: "EVE shows you joined the corp.", tone: "ok" }
        : { text: "EVE shows you left the corp — corp roles follow on the next sync.", tone: "warn" };
    default:
      return null;
  }
}

/**
 * Pure. The nickname line on the Discord Roles card, from `roles.nickname`
 * (`{ planned, current, known, matches }`, or null).
 */
export function nicknameLine(n) {
  if (!n?.planned) return null;
  if (!n.known) return { text: `Nickname the sync sets: ${n.planned}`, tone: "muted" };
  if (n.matches) return { text: `✓ Nickname: ${n.planned}`, tone: "ok" };
  const now = n.current ? `"${n.current}"` : "not set, so you show under your Discord name";
  return { text: `⚠ Your nickname is ${now} — Re-sync sets it to ${n.planned}`, tone: "warn" };
}


// ── My Characters list (0.126.0) ────────────────────────────────────────────
// A member with twenty alts used to scroll past twenty full-height rows, each
// carrying every switch and every caveat. The list is now one compact line per
// character — details on demand — sorted so what needs doing comes first, and
// filterable once it is long. These are the rules for that list.


/** Past this many characters the list offers search and a status filter. */
export const CHARACTER_FILTER_MIN = 6;

/**
 * Pure. Whether a character has something the member must act on: a grant EVE
 * ended, a guest grant that lapsed, or a live grant missing a permission or
 * failing a feed. A paused or never-tracked character is a choice, not a
 * problem, so it is not "attention".
 */
export function needsAttention(c) {
  if (!c) return false;
  if (c.status === "revoked" || c.status === "suspended") return true;
  if (c.status !== "tracked") return false;
  return missingCapabilities(c.capabilities).length > 0 || pollErrorLabel(c.lastError) != null;
}

/** Pure. The counts the list's header shows. */
export function characterSummary(chars) {
  const list = Array.isArray(chars) ? chars : [];
  let tracked = 0;
  let attention = 0;
  for (const c of list) {
    if (c?.status === "tracked") tracked += 1;
    if (needsAttention(c)) attention += 1;
  }
  return { total: list.length, tracked, off: list.length - tracked, attention };
}

/**
 * Pure. The filter's buttons, each carrying its count (0.156.0) — they replaced
 * the summary chips, which said the same numbers again beside them. Attention
 * appears only while something needs it.
 */
export function characterFilterOptions(summary) {
  const s = summary ?? {};
  return [
    { key: "all", label: "All", count: s.total ?? 0 },
    { key: "tracked", label: "Tracked", count: s.tracked ?? 0 },
    { key: "off", label: "Off", count: s.off ?? 0 },
    ...(s.attention ? [{ key: "attention", label: "⚠ Attention", count: s.attention }] : []),
  ];
}

/**
 * Pure. Main first, then anything needing attention, then the character you
 * are signed in as, then by name. A new array; the input is not touched.
 */
export function sortCharacters(chars) {
  const rank = (c) => (c.isMain ? 0 : needsAttention(c) ? 1 : c.isSelf ? 2 : 3);
  return [...(Array.isArray(chars) ? chars : [])].sort((a, b) =>
    rank(a) - rank(b) || String(a.characterName ?? "").localeCompare(String(b.characterName ?? "")));
}

export const CHARACTER_VIEWS = ["all", "tracked", "off", "attention"];

/**
 * Pure. The rows a search and a status view leave. `off` is every character
 * not being read (paused, never tracked, revoked, suspended); `attention` is
 * needsAttention. The main always matches the view "all" and nothing else
 * special — a filter that hides it is the member's choice.
 */
export function filterCharacters(chars, { q = "", view = "all" } = {}) {
  const needle = String(q ?? "").trim().toLowerCase();
  return (Array.isArray(chars) ? chars : []).filter((c) => {
    if (needle && !String(c.characterName ?? "").toLowerCase().includes(needle)) return false;
    if (view === "tracked") return c.status === "tracked";
    if (view === "off") return c.status !== "tracked";
    if (view === "attention") return needsAttention(c);
    return true;
  });
}
