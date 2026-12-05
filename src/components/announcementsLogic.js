// Pure helpers behind Home's Announcements panel (HomeAnnouncements.jsx).
// React-free so announcementsLogic.test.js runs them in Node.
//
// Announcements (0.133.0) are leadership's own posts from /api/announcements,
// read in full on Home. They replaced the forum's 📢 topics on Home; the 📢
// toggle still floats a topic inside the Forum.

// How many announcements Home shows before "Show all".
export const ANNOUNCE_VISIBLE = 3;
// A body longer than this (characters or lines) opens folded, with "Show more".
export const COLLAPSE_CHARS = 700;
export const COLLAPSE_LINES = 12;

const at = (a) => Date.parse(a?.createdAt ?? "") || 0;

/**
 * Split the API payload into what Home shows up front and what is folded.
 * Order is the server's (pinned first, then newest) — re-applied here so a
 * hand-built payload can't reorder the panel. null when the read didn't land:
 * "couldn't read" must never look like "nothing announced".
 */
export function splitAnnouncements(payload, visible = ANNOUNCE_VISIBLE) {
  if (!Array.isArray(payload?.announcements)) return null;
  const all = [...payload.announcements].sort(
    (a, b) => (Number(!!b.pinned) - Number(!!a.pinned)) || (at(b) - at(a)),
  );
  const n = Math.max(0, visible);
  return {
    shown: all.slice(0, n),
    hidden: all.slice(n),
    unread: all.filter((a) => a.unread === true).length,
  };
}

/**
 * The instant to move the member's "seen" marker to, given what is on screen
 * (`shown`) and what is folded away (`hidden`). The marker is one timestamp —
 * everything created up to it counts as seen — so it may only move past an
 * unread post the member was actually shown. It stops just short of the oldest
 * unread post still folded away. null when nothing shown is unread (no write).
 */
export function seenUpTo(shown, hidden = []) {
  const cutoff = Math.min(
    Infinity,
    ...(hidden ?? []).filter((a) => a?.unread === true).map(at).filter((t) => t > 0),
  );
  const candidates = (shown ?? [])
    .filter((a) => a?.unread === true)
    .map(at)
    .filter((t) => t > 0 && t < cutoff);
  if (candidates.length === 0) return null;
  return new Date(Math.max(...candidates)).toISOString();
}

/** Should this body open folded? */
export function isLongBody(body) {
  const s = String(body ?? "");
  return s.length > COLLAPSE_CHARS || s.split("\n").length > COLLAPSE_LINES;
}

/** Was it edited after posting? A save within a minute of posting doesn't count. */
export function wasEdited(a) {
  const c = Date.parse(a?.createdAt ?? "");
  const u = Date.parse(a?.updatedAt ?? "");
  return Number.isFinite(c) && Number.isFinite(u) && u - c > 60_000;
}

/** Today in EVE time (UTC) as YYYY-MM-DD — the earliest "show until" allowed. */
export function eveToday(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

/** "Nov 20" for a YYYY-MM-DD "show until" date, read as a UTC calendar day. */
export function fmtShowUntil(date) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date ?? ""));
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

/** The request body for a create or an edit, from the form's fields. */
export function formToBody({ title, body, pinned, showUntil }) {
  return {
    title: String(title ?? "").trim(),
    body: String(body ?? "").trim(),
    pinned: !!pinned,
    showUntil: showUntil ? String(showUntil) : null,
  };
}
