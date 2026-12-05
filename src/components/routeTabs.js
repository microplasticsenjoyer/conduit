// Routes' inner tabs (0.151.0) — the Route Planner (`?tab=route`), the Jump
// Planner (`?tab=jump`) and Thera (`?tab=thera`) — and what a switch between
// them carries.
//
// React-free so it is tested in Node (routeTabs.test.js). Routes.jsx owns the
// I/O: it reads the URL, keeps the session's `memory`, and navigates to what
// planRouteSwitch returns.
//
// The rule, as a member sees it: **each tab comes back the way you left it,
// and a trip you typed comes with you between the two planners.** Both
// planners name their ends `from` / `to` (system names), so those cross over —
// a fleet route checked here is one click from the cyno route for the capital
// escort, and back. Nothing else crosses: the Jump Planner's ship, skills and
// vias mean nothing to a gate route, and Thera's filters nothing to either.

import { INNER_TABS } from "../lib/navMenus.js";

export const ROUTE_TABS = INNER_TABS.route;

// Pochven (0.176.0) names its ends `from` / `to` too, so a trip carries there.
const PLANNERS = new Set(["route", "jump", "pochven"]);

/** Pure. Is this `?tab=` value one of Routes' inner tabs? */
export function isRouteTab(tab) {
  return ROUTE_TABS.some((t) => t.value === tab);
}

/** Pure. A query string as a params object, without App's own `tab`. */
export function paramsOf(search) {
  const out = {};
  for (const [k, v] of new URLSearchParams(search ?? "")) if (k !== "tab") out[k] = v;
  return out;
}

/**
 * Pure. What a switch from inner tab `from` to `to` opens, and the memory to
 * keep for the next one.
 *   search — the current query string (the `from` page's state)
 *   memory — { [tab]: params } each tab's params when it was last left
 * → { params, memory }
 */
export function planRouteSwitch({ from, to, search, memory = {} }) {
  const here = paramsOf(search);
  const next = { ...memory, [from]: here };
  const params = { ...(memory[to] ?? {}) };
  if (PLANNERS.has(from) && PLANNERS.has(to)) {
    for (const k of ["from", "to"]) {
      if (here[k]) params[k] = here[k];
      else delete params[k];
    }
  }
  return { params, memory: next };
}
