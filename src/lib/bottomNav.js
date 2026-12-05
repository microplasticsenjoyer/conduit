// The phone's bottom tab bar (0.163.0): what its five slots hold, and what the
// More sheet lists. React-free so it can be tested in Node.
//
// A member gets Home, then the first three menus, then More. A guest has no
// Home (their landing page is Appraise), so they get the first four menus. A
// menu that doesn't fit goes into More, and More always ends with the account
// pages (Profile, Admin for leadership, About), which on a phone have no other
// home now that the character chip is just a picture.

import { barValue } from "./navMenus.js";

export const BOTTOM_SLOTS = 5;

// One glyph per menu, from the mockup; anything unknown gets a dot.
const ICONS = { Home: "⌂", Trade: "⇄", Fleet: "⚑", PvP: "✕", Navigation: "◎", Corp: "♜", More: "☰" };
export const iconFor = (label) => ICONS[label] ?? "•";

/** Pure. A bar option as a sheet section: a group stays, a plain tab becomes a one-page group. */
function asGroup(o) {
  return o?.type === "group" ? o : { type: "group", label: o.label, children: [o] };
}

/**
 * Pure. `{ slots, more }` for these bar options.
 * - slots: `[{ key, label, icon, value }]` (a page, tapped straight through) or
 *   `[{ key, label, icon, group }]` (a menu, tapped to open its sheet). The last
 *   is always More.
 * - more: the sections the More sheet lists, account pages last.
 */
export function bottomNavLayout(options, { home = true, admin = false } = {}) {
  const groups = (options ?? []).filter(Boolean).map(asGroup).filter((g) => (g.children ?? []).length);
  const menuSlots = BOTTOM_SLOTS - 1 - (home ? 1 : 0);
  const shown = groups.slice(0, menuSlots);
  const rest = groups.slice(menuSlots);
  const slots = [
    ...(home ? [{ key: "home", label: "Home", icon: iconFor("Home"), value: "home" }] : []),
    ...shown.map((g) => (g.children.length === 1
      ? { key: g.label, label: g.label, icon: iconFor(g.label), value: g.children[0].value }
      : { key: g.label, label: g.label, icon: iconFor(g.label), group: g })),
    { key: "more", label: "More", icon: iconFor("More"), more: true },
  ];
  const account = {
    type: "group",
    label: "You",
    children: [
      { value: "profile", label: "Profile", description: "Your characters, Discord link and roles" },
      ...(admin ? [{ value: "admin", label: "Admin", description: "Members, roles, guests and site health" }] : []),
      { value: "about", label: "About", description: "Version, appraisal stats and recent changes" },
    ],
  };
  return { slots, more: [...rest, account] };
}

/** Pure. The slot key that lights up for this `?tab=` value. */
export function activeSlot(layout, tab) {
  const v = barValue(tab);
  for (const s of layout.slots) {
    if (s.value && s.value === v) return s.key;
    if (s.group && (s.group.children ?? []).some((c) => c.value === v)) return s.key;
  }
  if (layout.more.some((g) => g.children.some((c) => c.value === v))) return "more";
  return null;
}
