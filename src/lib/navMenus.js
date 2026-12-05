// The top bar: five menus grouped by what you're doing (0.112.0).
//
// It used to be ten tabs side by side, one of them a dropdown — wide enough to
// wrap onto three lines on a phone, and grouped by feature rather than by what
// a member came to do, while giving the most-used and least-used pages the same
// slot. Every page is still here and still has its own `?tab=` value, so links,
// the ⌘K palette, link previews and guest gating are untouched — only the
// grouping on the bar changed.
//
// React-free so it is tested (navMenus.test.js): every tab exactly once, every
// item described, guests get sensible menus. The bar it replaced is still here
// as an opt-in — CLASSIC_TAB_OPTIONS, below.

export const TAB_OPTIONS = [
  {
    type: "group",
    label: "Trade",
    children: [
      { value: "appraise", label: "Appraise", description: "Price items at any hub, plus abyssal modules and rolls" },
      { value: "lp", label: "LP Store", description: "Best ISK per LP across the faction warfare stores" },
      // Build Calculator (0.152.0, where Market Signals was): public recipes
      // and prices, so it opens with the Industry add-on for a guest
      // (lib/guestFeatures.js) — a guest's manufacturing package.
      { value: "build", label: "Build Calculator", description: "Blueprint profit after materials, job cost and taxes" },
      // Not in the guest BASE set: it reads your own characters' assets and
      // wallet, so a guest sees it only when leadership ticked the Industry
      // add-on on their grant (lib/guestFeatures.js) — and then only their own.
      { value: "industry", label: "Industry", description: "Your net worth, assets, blueprints and jobs" },
    ],
  },
  {
    type: "group",
    label: "Fleet",
    children: [
      { value: "inventory", label: "Doctrines", description: "Corp fits, stock levels and doctrine sales" },
      { value: "fleets", label: "Fleet Comp", description: "Sign-up sheets and theory comps, with DPS and tank" },
      { value: "srp", label: "SRP", description: "File a loss and track ship replacement payouts" },
    ],
  },
  {
    type: "group",
    label: "PvP",
    children: [
      // Hunt (0.142.0): the Hunter (Ratters) and PvP Discovery (Fights) as two
      // inner tabs of one page, like the Killboard's views. Both keep their own
      // `?tab=` value — `hunter` and `pvp`, see INNER_PAGES — so every old link,
      // the palette's "PvP scan" and guest gating are untouched; only the bar
      // lists one entry. Both are in every paid guest's BASE set
      // (lib/guestFeatures.js): public ESI heatmap and zKill data.
      { value: "hunter", label: "Hunt", description: "Ratters and fights, near you or in a region" },
      // Guest base set too (0.115.0): guests read the board and add to it.
      { value: "killboard", label: "Killboard", description: "Our kills and losses, pilots and corp stats" },
      { value: "warzone", label: "Warzone", description: "Faction warfare front lines and insurgencies" },
    ],
  },
  {
    type: "group",
    label: "Navigation",
    children: [
      { value: "map", label: "Map", description: "New Eden by region — kills, traffic, sov and FW" },
      // Routes (0.151.0): the Route Planner (gates plus live Thera/Turnur
      // holes, for ships without a jump drive), the Jump Planner and Thera as
      // three inner tabs of one page. Jump Planner and Thera keep their own
      // `?tab=` values — `jump` and `thera`, see INNER_PAGES — so every old
      // link, short link and preview is untouched. All corp only.
      { value: "route", label: "Routes", description: "Gate routes, Thera & Pochven shortcuts, cyno jumps" },
    ],
  },
  {
    type: "group",
    label: "Corp",
    children: [
      { value: "finances", label: "Alliance Finances", description: "Income, corp projects and the trust fund" },
      { value: "forum", label: "Forum", description: "Corp discussion, announcements and polls" },
    ],
  },
];

// Pages that live INSIDE a bar entry as one of its inner tabs (0.142.0): a real
// `?tab=` value with its own component, link preview and guest gating, but no
// entry of its own on the bar — `parent` is the entry that lights up for it.
// The parent's own page is the first inner tab. `label` is the inner tab's
// name; `palette` is what the ⌘K palette lists it as (the old page name kept
// in it, so a member typing "pvp" or "hunter" still finds it).
export const INNER_PAGES = [
  { value: "pvp", parent: "hunter", label: "Fights", description: "Find fights near you by recent kills", palette: "Hunt: Fights (PvP Discovery)" },
  { value: "jump", parent: "route", label: "Jump Planner", description: "Cyno routes for JFs and capitals, quietest first", palette: "Routes: Jump Planner" },
  { value: "pochven", parent: "route", label: "Pochven", description: "Filament in, cross the triangle, exit near your goal", palette: "Routes: Pochven" },
  { value: "thera", parent: "route", label: "Thera", description: "Thera & Turnur connections, with Discord alerts", palette: "Routes: Thera" },
];

/** The inner tabs of a bar entry, in order — the entry's own page first — or null. */
export const INNER_TABS = {
  hunter: [
    { value: "hunter", label: "Ratters", palette: "Hunt: Ratters (Hunter)" },
    ...INNER_PAGES.filter((p) => p.parent === "hunter"),
  ],
  route: [
    { value: "route", label: "Route Planner", palette: "Routes: Route Planner" },
    ...INNER_PAGES.filter((p) => p.parent === "route"),
  ],
};

/** Pure. The bar entry a `?tab=` value lights up: its parent for an inner page, else itself. */
export function barValue(tab) {
  return INNER_PAGES.find((p) => p.value === tab)?.parent ?? tab;
}

/** Pure. Every inner page's `?tab=` value — valid tabs the bar doesn't list. */
export function innerPageValues() {
  return INNER_PAGES.map((p) => p.value);
}

/**
 * Pure. The ⌘K palette's page list for these bar options: each entry, except
 * an entry with inner tabs, which is listed once per inner tab (by its
 * `palette` name) — an inner page the caller may not open is left out.
 * `allowed` is a guest's tab list; omit it for a member.
 */
export function paletteEntries(options, allowed = null) {
  return tabEntries(options).flatMap((e) => {
    const inner = INNER_TABS[e.value];
    if (!inner) return [e];
    return inner
      .filter((t) => !allowed || allowed.includes(t.value))
      .map((t) => ({ value: t.value, label: t.palette ?? t.label }));
  });
}

/** Every tab value an options tree can navigate to, in bar order. */
// Pages that are NOT on the bar: Home is reached from the logo (and is where a
// corp member lands), the other three from the character chip and the footer.
// They are listed here so the page header (PageHeader.jsx, via pageMeta) has
// one place to read every page's name and one-line description from.
export const EXTRA_PAGES = [
  { value: "home", label: "Home", description: "Announcements, your action items and the corp at a glance" },
  { value: "profile", label: "Profile", description: "Your characters, Discord link and roles" },
  { value: "admin", label: "Admin", description: "Members, roles, guests and site health" },
  { value: "about", label: "About", description: "Version, appraisal stats and recent changes" },
];

/**
 * Pure. `{ label, description }` for a `?tab=` value — a page on the bar or one
 * of EXTRA_PAGES — or null for a value that names no page.
 */
export function pageMeta(tab) {
  for (const o of TAB_OPTIONS) {
    for (const c of o.children ?? [o]) {
      if (c.value === tab) return { label: c.label, description: c.description };
    }
  }
  const inner = INNER_PAGES.find((p) => p.value === tab);
  if (inner) return { label: inner.label, description: inner.description };
  const extra = EXTRA_PAGES.find((p) => p.value === tab);
  return extra ? { label: extra.label, description: extra.description } : null;
}

export function tabValues(options) {
  return (options ?? []).flatMap((o) => (
    o.type === "group" ? (o.children ?? []).map((c) => c.value) : [o.value]
  ));
}

/** The same flatten, keeping labels — what the command palette lists. */
export function tabEntries(options) {
  return (options ?? []).flatMap((o) => (o.type === "group" ? (o.children ?? []) : [o]));
}

/** The group holding `value`, or null. */
export function groupOf(options, value) {
  return (options ?? []).find((o) => o.type === "group" && (o.children ?? []).some((c) => c.value === value)) ?? null;
}

/**
 * Where clicking a menu you're not in takes you: the page you last used there,
 * if it is still one of the menu's children (a guest's trimmed menu, say),
 * else its first page. One click for regulars, a sensible default for
 * everyone else.
 */
export function menuTarget(group, lastUsed) {
  const children = group?.children ?? [];
  if (!children.length) return null;
  return children.some((c) => c.value === lastUsed) ? lastUsed : children[0].value;
}

/**
 * What a press on a menu's NAME does (0.123.0), by the pointer that pressed
 * it. A mouse has already opened the list by hovering, so its click is the
 * one-click path to a page (or, in the menu you're in, keeps the list open).
 * A finger can't hover, so its first tap opens the list — tapping straight
 * through to a page hid the list behind a second tap on the name — and a
 * second tap goes to the page (or closes the list in the menu you're in).
 * The keyboard (pointerType "") keeps the old split-button behaviour.
 *
 * → "open" | "close" | "toggle" | "go"
 */
export function nameAction({ pointerType, open, inMenu }) {
  if (pointerType === "touch" || pointerType === "pen") {
    if (!open) return "open";
    return inMenu ? "close" : "go";
  }
  if (pointerType === "mouse") return inMenu ? "open" : "go";
  return inMenu ? "toggle" : "go";
}

/**
 * What a press on a menu's ▾ does: a mouse is hovering it, so the list is
 * already open and a click must not shut it under the pointer; anything else
 * toggles.
 */
export function caretAction({ pointerType }) {
  return pointerType === "mouse" ? "open" : "toggle";
}

/** How long a hovered list stays open after the mouse leaves it, in ms —
 *  enough to cross a gap or overshoot an edge without the list snapping shut. */
export const HOVER_CLOSE_MS = 180;

/** How long the mouse must rest on a closed bar before a list opens, in ms —
 *  so a pointer passing over the bar on its way somewhere else doesn't flash
 *  menus open. Moving from one open list to another menu is immediate. */
export const HOVER_OPEN_MS = 90;

const LAST_KEY = "conduit:nav:last:";

/** The page last used in a menu — per browser, a convenience only. */
export function readLastUsed(label) {
  try { return localStorage.getItem(LAST_KEY + label); } catch { return null; }
}

export function rememberLastUsed(label, value) {
  try { localStorage.setItem(LAST_KEY + label, value); } catch { /* private mode etc. */ }
}

// ── Classic tabs (0.112.0) ───────────────────────────────────────────────────
// Some members prefer the bar the menus replaced — every page one click away,
// no menu to open — so it stays as an opt-in, switched from the footer. It is
// the old list in the old order (Navigation still the one dropdown, Warzone in
// it), with Fleet Comp beside Doctrines and, since 0.142.0, Hunt (the Hunter
// and PvP Discovery as one page) where PvP Discovery was.
//
// Built from TAB_OPTIONS' own page entries, so a label or description is
// written once; navMenus.test.js checks the two layouts list the same pages,
// which is what keeps a page added to one from going missing in the other.

const PAGE = Object.fromEntries(tabEntries(TAB_OPTIONS).map((p) => [p.value, p]));

export const CLASSIC_TAB_OPTIONS = [
  PAGE.appraise,
  PAGE.lp,
  PAGE.build,
  PAGE.srp,
  PAGE.hunter,
  PAGE.killboard,
  // Routes (0.151.0 — the Route Planner, Jump Planner and Thera as one page)
  // sits in the dropdown rather than becoming another tab: the bar already
  // wraps below a 1366px window.
  { type: "group", label: "Navigation", children: [PAGE.map, PAGE.warzone, PAGE.route] },
  PAGE.inventory,
  PAGE.fleets,
  PAGE.industry,
  PAGE.finances,
  PAGE.forum,
];

export const NAV_LAYOUTS = [
  { value: "compact", label: "Menus", hint: "Five menus: Trade, Fleet, PvP, Navigation, Corp" },
  { value: "classic", label: "Classic", hint: "Every page as its own tab, like before" },
];

// Phones always get the menus: the classic bar wraps onto three lines there,
// which is the problem the menus were built to solve. Same breakpoint as the
// bar's own phone styles in Tabs.module.css.
export const NARROW_QUERY = "(max-width: 640px)";

/** Anything but "classic" is the default — an unknown or missing value included. */
export function normalizeLayout(value) {
  return value === "classic" ? "classic" : "compact";
}

/** The layout actually drawn: the member's choice, except on a phone. */
export function effectiveLayout(pref, narrow) {
  return narrow ? "compact" : normalizeLayout(pref);
}

export function optionsForLayout(layout) {
  return layout === "classic" ? CLASSIC_TAB_OPTIONS : TAB_OPTIONS;
}

export const LAYOUT_KEY = "conduit:nav:layout";

/** The chosen layout — per browser, a convenience only. */
export function readNavLayout() {
  try { return normalizeLayout(localStorage.getItem(LAYOUT_KEY)); } catch { return "compact"; }
}

export function saveNavLayout(value) {
  try { localStorage.setItem(LAYOUT_KEY, normalizeLayout(value)); } catch { /* private mode etc. */ }
}

// ── Private pages (0.153.0) ──────────────────────────────────────────────────
// A page only certain characters may open. It is NOT in TAB_OPTIONS (which
// every member's bar, palette and link previews read) and has no short link or
// link preview, so nothing advertises it. `withPrivatePages` adds it to the bar
// — at the end of its menu, or after its `after` page on the classic bar —
// only for a caller the server has confirmed may open it. Conduit ships none;
// an entry looks like
//   { value: "mypage", label: "My Page", description: "…", menu: "Trade", after: "build" }
export const PRIVATE_PAGES = [];

/** Pure. `options` (either layout) with the private pages in `allowed` added. */
export function withPrivatePages(options, allowed) {
  const pages = PRIVATE_PAGES.filter((p) => allowed?.includes(p.value));
  if (!pages.length) return options;
  let out = options;
  for (const p of pages) {
    const entry = { value: p.value, label: p.label, description: p.description };
    const groupIdx = out.findIndex((o) => o.type === "group" && o.label === p.menu);
    if (out === TAB_OPTIONS && groupIdx !== -1) {
      out = out.map((o, i) => (i === groupIdx ? { ...o, children: [...o.children, entry] } : o));
    } else {
      const at = out.findIndex((o) => o.value === p.after);
      out = at === -1 ? [...out, entry] : [...out.slice(0, at + 1), entry, ...out.slice(at + 1)];
    }
  }
  return out;
}

/** Pure. A private page's `{ label, description }`, or null. */
export function privatePageMeta(tab) {
  const p = PRIVATE_PAGES.find((x) => x.value === tab);
  return p ? { label: p.label, description: p.description } : null;
}
