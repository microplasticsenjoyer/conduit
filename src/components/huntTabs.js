// Hunt's inner tabs (0.142.0) — Ratters (the Hunter, `?tab=hunter`) and Fights
// (PvP Discovery, `?tab=pvp`) — and what a switch between them carries.
//
// React-free so it is tested in Node (huntTabs.test.js). Hunt.jsx owns the I/O:
// it reads the URL and localStorage, keeps the session's `memory`, and
// navigates to what planHuntSwitch returns.
//
// The rule, as a member sees it: **the system you're looking at comes with
// you; if you didn't change it, each tab comes back the way you left it.**
// Both pages already name their system `sys` (a name) and their radius `r`, so
// that is what crosses over. Everything else is each page's own and stays with
// it: PvP Discovery's `reg` is a region *filter* while the Hunter's is the
// region it shows, and the Hunter's `sel` is a system id — so a switch never
// copies a page's whole query string to the other.

import { INNER_TABS } from "../lib/navMenus.js";

export const HUNT_TABS = INNER_TABS.hunter;

/** Pure. Is this `?tab=` value one of Hunt's inner tabs? */
export function isHuntTab(tab) {
  return HUNT_TABS.some((t) => t.value === tab);
}

// Each page's own radius cap: the Hunter's endpoint clamps at 8, PvP
// Discovery's at 10.
const MAX_RADIUS = { hunter: 8, pvp: 10 };

/** Pure. A radius from the URL clamped for `tab`, or null when there is none worth carrying. */
export function carryRadius(tab, raw) {
  const n = parseInt(raw ?? "", 10);
  if (!Number.isFinite(n) || n < 1) return null;
  return Math.min(n, MAX_RADIUS[tab] ?? n);
}

function cleanSys(v) {
  const s = String(v ?? "").trim();
  return s || null;
}

function sameSys(a, b) {
  return a != null && b != null && String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
}

/** Pure. The system a query string shows (`sys`, a name), or null. */
export function systemOf(search) {
  return cleanSys(new URLSearchParams(search ?? "").get("sys"));
}

/** Pure. A query string as a params object, without App's own `tab`. */
export function paramsOf(search) {
  const out = {};
  for (const [k, v] of new URLSearchParams(search ?? "")) if (k !== "tab") out[k] = v;
  return out;
}

/**
 * Pure. The params that open `to` on system `sys`, carrying the radius.
 * The Hunter opens in the view it was last in (`ratterView`): Near me around
 * the system, or the region view on that system's region with the system
 * picked (the region endpoint resolves a system name to its region and
 * returns it as `focusSystemId`).
 */
export function carryParams(to, sys, radius, ratterView) {
  const r = carryRadius(to, radius);
  if (to === "pvp") return r != null ? { sys, r } : { sys };
  if (ratterView === "near") return r != null ? { view: "near", sys, r } : { view: "near", sys };
  return { view: "region", reg: sys };
}

/**
 * Pure. What a switch from inner tab `from` to `to` opens, and the memory to
 * keep for the next one.
 *
 *   search       — the current query string (the `from` page's state)
 *   memory       — { [tab]: { search, arrived } }: each tab's query when it
 *                  was last left, and the system it was showing when it was
 *                  switched into (`undefined`: opened some other way — a link,
 *                  the menu — so whatever it shows is the member's own pick)
 *   ratterView   — the Hunter's view to carry a system into: the one it was
 *                  left in, else this browser's saved choice
 *   fightsHome   — the system PvP Discovery would scan with no `sys` (its
 *                  saved home) — what it "arrives" showing when nothing is
 *                  carried and it has no memory
 *
 * → { params, memory }
 */
export function planHuntSwitch({ from, to, search, memory = {}, ratterView = "region", fightsHome = null }) {
  const here = systemOf(search);
  const prior = memory[from];
  // Did the member pick a different system on this tab? Only then does it
  // travel: otherwise a quick look at the other tab and back would drag the
  // other tab off the state it was left in.
  const moved = here != null && (prior?.arrived === undefined || !sameSys(here, prior.arrived));
  const left = { search: String(search ?? ""), arrived: prior?.arrived };
  const remembered = memory[to];

  let params;
  let arrived;
  if (moved) {
    const view = to === "hunter" ? (rememberedView(remembered) ?? ratterView) : null;
    params = carryParams(to, here, new URLSearchParams(search ?? "").get("r"), view);
    arrived = here;
  } else if (remembered) {
    params = paramsOf(remembered.search);
    arrived = systemOf(remembered.search) ?? (to === "pvp" ? cleanSys(fightsHome) : null);
  } else {
    params = {};
    arrived = to === "pvp" ? cleanSys(fightsHome) : null;
  }
  return { params, memory: { ...memory, [from]: left, [to]: { search: remembered?.search ?? "", arrived } } };
}

// The Hunter view a remembered query string was in: `view=region` or a `reg`
// is the region view, a `sys` (or `view=near`) Near me — the same reading
// hunterLogic's initialView gives a link.
function rememberedView(remembered) {
  if (!remembered) return null;
  const p = new URLSearchParams(remembered.search);
  if (p.get("view") === "region" || p.get("reg")) return "region";
  if (p.get("view") === "near" || p.get("sys")) return "near";
  return null;
}

/**
 * Pure. Forget how the tab on screen was reached when it was opened some
 * other way than a switch (a link, the menu, Back): its system is then the
 * member's own pick, so the next switch carries it.
 */
export function enteredDirectly(memory, tab) {
  if (!memory?.[tab]) return memory ?? {};
  return { ...memory, [tab]: { ...memory[tab], arrived: undefined } };
}
