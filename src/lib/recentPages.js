// Home's "Jump back in" (0.161.0): the last few pages a member opened, newest
// first, as one-click chips.
//
// Kept in this browser (RECENT_KEY) for first paint, and synced per character
// through /api/prefs' `recentPages` (userPrefs.js hydrates it on login, App
// pushes changes at most once a minute), so the chips follow the member to any
// device. React-free so it can be tested in Node.

import { TAB_OPTIONS, INNER_PAGES, barValue, groupOf, pageMeta } from "./navMenus.js";

export const RECENT_KEY = "conduit:home:recent";
export const RECENT_EVENT = "conduit:recent-pages";
export const RECENT_SHOWN = 4;
const RECENT_KEPT = 6; // the server's MAX_RECENT_PAGES

// Pages that are not a "place to get back to": where you already are (Home),
// and the character chip's pages.
const SKIP = new Set(["home", "about", "profile"]);

/** Pure. Is this ?tab= value a page worth a chip? */
export function isRecentable(tab) {
  return typeof tab === "string" && !SKIP.has(tab) && pageMeta(tab) != null;
}

/** Pure. `list` with `tab` moved to the front, deduped and capped. */
export function pushRecent(list, tab, max = RECENT_KEPT) {
  const clean = normalizeRecent(list);
  if (!isRecentable(tab)) return clean;
  return [tab, ...clean.filter((t) => t !== tab)].slice(0, max);
}

/** Pure. Only known, chip-worthy, distinct pages, in order. */
export function normalizeRecent(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const t of list) if (isRecentable(t) && !out.includes(t)) out.push(t);
  return out.slice(0, RECENT_KEPT);
}

/** Pure. The chips: `{ value, label, group }`, group being the menu it sits in. */
export function recentChips(list, n = RECENT_SHOWN) {
  return normalizeRecent(list).slice(0, n).map((value) => {
    const inner = INNER_PAGES.find((p) => p.value === value);
    const group = groupOf(TAB_OPTIONS, barValue(value))?.label ?? null;
    return { value, label: inner?.label ?? pageMeta(value).label, group };
  });
}

export function readRecent(storage = globalThis.localStorage) {
  try { return normalizeRecent(JSON.parse(storage?.getItem(RECENT_KEY) ?? "[]")); } catch { return []; }
}

export function writeRecent(list, storage = globalThis.localStorage) {
  try {
    storage?.setItem(RECENT_KEY, JSON.stringify(normalizeRecent(list)));
    if (typeof window !== "undefined") window.dispatchEvent(new Event(RECENT_EVENT));
  } catch { /* private mode: the chips just won't remember */ }
}
