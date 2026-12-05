// React-free helpers for Forum.jsx's navigation and board ordering, so they
// can be tested in Node.

// The params that name a forum *view* (a board, a topic, a search, a profile,
// the Latest list). `page` and `post` only move within a view.
const VIEW_KEYS = ["cat", "topic", "q", "member", "view"];

/**
 * Pure. Whether going from the query string `fromSearch` to `toSearch` opens a
 * different forum view — a new browser-history entry — rather than paging or
 * focusing a post inside the same one (which replaces the entry). Arriving
 * from another tab is App's push, so that is a replace here.
 */
export function isNewForumView(fromSearch, toSearch) {
  const a = new URLSearchParams(fromSearch);
  const b = new URLSearchParams(toSearch);
  if (a.get("tab") !== "forum") return false;
  return VIEW_KEYS.some((k) => (a.get(k) ?? "") !== (b.get(k) ?? ""));
}

/**
 * Pure. Move board `id` one place (`dir` -1 up, +1 down) in `categories`
 * (already in display order) and return the `{ id, sortOrder }` writes that
 * make the new order explicit as 0, 1, 2… — only the boards whose number
 * changes. Empty when the move is off either end or the id is unknown.
 */
export function renumberCategories(categories, id, dir) {
  const list = [...(categories ?? [])];
  const i = list.findIndex((c) => c.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return [];
  [list[i], list[j]] = [list[j], list[i]];
  return renumberWrites(list);
}

/**
 * Pure. The `{ id, sortOrder }` writes that number `list` (in the order wanted)
 * 0, 1, 2… — only the boards whose number changes.
 */
export function renumberWrites(list) {
  return (list ?? [])
    .map((c, idx) => ({ id: c.id, sortOrder: idx, was: c.sortOrder ?? 0 }))
    .filter((c) => c.sortOrder !== c.was)
    .map(({ id: cid, sortOrder }) => ({ id: cid, sortOrder }));
}

/**
 * Pure. Group boards (already in sort order) under their section headers
 * (0.184.0). A section sits where its first board sits; matching ignores case
 * and the first board's spelling names the group. Boards with no section form
 * a group of their own (`section: null`) in the same way.
 *   → [{ section, boards: [...] }]
 */
export function groupBoards(categories) {
  const groups = [];
  const byKey = new Map();
  for (const c of categories ?? []) {
    const label = typeof c.section === "string" && c.section.trim() ? c.section.trim() : null;
    const key = label ? label.toLowerCase() : "";
    let g = byKey.get(key);
    if (!g) {
      g = { section: label, boards: [] };
      byKey.set(key, g);
      groups.push(g);
    }
    g.boards.push(c);
  }
  return groups;
}

/**
 * Pure. Move board `id` one place within its own section (`dir` -1 up, +1
 * down) and return the writes that renumber every board in display order.
 * Empty at either end of the section — a board changes section by editing it.
 */
export function moveBoardInSection(groups, id, dir) {
  const next = (groups ?? []).map((g) => ({ ...g, boards: [...g.boards] }));
  for (const g of next) {
    const i = g.boards.findIndex((c) => c.id === id);
    if (i < 0) continue;
    const j = i + dir;
    if (j < 0 || j >= g.boards.length) return [];
    [g.boards[i], g.boards[j]] = [g.boards[j], g.boards[i]];
    return renumberWrites(next.flatMap((x) => x.boards));
  }
  return [];
}

/**
 * Pure. Move a whole section (by index in `groups`) one place up or down and
 * return the writes that renumber every board in the new display order.
 */
export function moveSection(groups, index, dir) {
  const next = [...(groups ?? [])];
  const j = index + dir;
  if (index < 0 || index >= next.length || j < 0 || j >= next.length) return [];
  [next[index], next[j]] = [next[j], next[index]];
  return renumberWrites(next.flatMap((g) => g.boards));
}

/**
 * Pure. Whether a topic's author (not a leader) may delete it: only while it
 * has no replies, since deleting a topic takes every reply with it. A mirror
 * of functions/api/forum/_helpers.js's canAuthorDeleteTopic (forumNav.test.js).
 */
export function canAuthorDelete(topic) {
  return (Number(topic?.replyCount) || 0) === 0;
}
