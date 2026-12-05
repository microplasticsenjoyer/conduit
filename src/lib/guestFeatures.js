// Which tabs a paid guest may see — the client half of guest access.
//
// React-free and unit-tested. The server is the real gate: every endpoint a
// feature opens checks the grant again (`verifyEveAuth(…, { guestFeature })`),
// so this module only decides what to SHOW. Getting it wrong costs a dangling
// tab that 403s, never access.

import { TAB_OPTIONS, tabEntries, barValue } from "./navMenus.js";

// Every active guest gets these: the tabs built on public data. Hunter (0.115.0)
// reads the same ESI heatmap as PvP Discovery and the Map, the nearest Thera
// holes included (leadership's call, 2026-10-27). The two are one bar entry,
// Hunt, since 0.142.0 — both values stay here, since each is still a page.
export const GUEST_BASE_TABS = ["appraise", "lp", "pvp", "hunter", "warzone", "map"];

// The hand-picked add-ons leadership ticks per guest in Admin → Guests, and the
// tabs each one opens. MIRROR of functions/api/_guest.js's GUEST_FEATURES keys —
// guestFeatures.test.js holds the two together, so a key added on one side and
// not the other fails the build rather than shipping a checkbox that grants
// nothing (or a tab that can never open).
export const GUEST_FEATURE_TABS = {
  industry: ["industry", "build"],
};

/** Pure. The full tab list for a guest holding these add-ons. */
export function guestTabsFor(features) {
  const tabs = [...GUEST_BASE_TABS];
  for (const f of Array.isArray(features) ? features : []) {
    for (const t of GUEST_FEATURE_TABS[f] ?? []) {
      if (!tabs.includes(t)) tabs.push(t);
    }
  }
  return tabs;
}

/**
 * Pure. A tab-options tree with everything outside `allowed` removed —
 * including from inside a group, and dropping a group left with nothing in it.
 * A plain `.filter` on `o.value` would silently delete every group, since a
 * group has no value of its own.
 */
export function filterTabOptions(options, allowed) {
  return (options ?? [])
    .map((o) => (o.type === "group"
      ? { ...o, children: (o.children ?? []).filter((c) => allowed.includes(c.value)) }
      : o))
    .filter((o) => (o.type === "group" ? o.children.length > 0 : allowed.includes(o.value)));
}

/** Pure. Does this guest hold the add-on? Unknown keys are never held. */
export function hasGuestFeature(features, feature) {
  return !!GUEST_FEATURE_TABS[feature] && Array.isArray(features) && features.includes(feature);
}

/**
 * Pure. The tabs a grant opens, as the copy names them — "Appraise, LP Store,
 * Hunt, Warzone and Map" — built from the menu's own labels, so Profile's
 * Guest Access card, Admin → Guests and the login screen can't fall behind
 * GUEST_BASE_TABS again (they once left a new tab out). An inner page (PvP
 * Discovery, inside Hunt since 0.142.0) is named by the bar entry it lives
 * in, once.
 */
export function guestTabsSentence(tabs = GUEST_BASE_TABS) {
  const labels = new Map(tabEntries(TAB_OPTIONS).map((o) => [o.value, o.label]));
  const names = [...new Set((tabs ?? []).map((t) => labels.get(barValue(t)) ?? t))];
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names.join("");
}
