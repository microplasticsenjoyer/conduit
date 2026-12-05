import React, { useEffect, useRef } from "react";
import { lazyTab } from "../lib/lazyTab.js";
import { HUNT_TABS, planHuntSwitch, enteredDirectly } from "./huntTabs.js";
import styles from "./Hunt.module.css";

// Hunt (0.142.0, PvP menu): the Hunter (Ratters, `?tab=hunter`) and PvP
// Discovery (Fights, `?tab=pvp`) as two inner tabs of one page, like the
// Killboard's views. Each keeps its own `?tab=` value, component, chunk, URL
// params, look and cost model — the Hunter makes no upstream call and is left
// open while flying; PvP Discovery's zKill fan-out stays on its own tab — so
// this shell only draws the switch and decides what a switch carries
// (huntTabs.js). See docs/features/hunt.md.
const HunterToolkit = lazyTab(() => import("./HunterToolkit.jsx"));
const PvpContentDiscovery = lazyTab(() => import("./PvpContentDiscovery.jsx"));

// What each tab looked like when last left, and the system it showed when it
// was switched into — for this page load only (module scope, since every
// switch remounts the page through App's navigateTo).
let memory = {};
// The tab a switch is on its way to, so the mount after it can tell a switch
// from any other way in (a link, the menu, Back).
let switchingTo = null;

function readJson(key) {
  try { return JSON.parse(localStorage.getItem(key) ?? "null"); } catch { return null; }
}
function readText(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

/** The inner-tab switch: a segmented control, the Killboard's. Exported for the render test. */
export function HuntNav({ tab, onSwitch }) {
  return (
    <nav className={styles.nav} aria-label="Hunt">
      {HUNT_TABS.map((t) => (
        <button
          key={t.value}
          type="button"
          className={tab === t.value ? styles.navOn : styles.navBtn}
          aria-current={tab === t.value ? "page" : undefined}
          onClick={() => { if (tab !== t.value) onSwitch(t.value); }}
        >
          {t.value === "hunter" ? "◎ " : "⚔ "}{t.label}
        </button>
      ))}
    </nav>
  );
}

export default function Hunt({ tab, auth, onNavigate }) {
  // Once per tab shown (the ref keeps StrictMode's second effect run from
  // reading a switch as a direct visit).
  const handled = useRef(null);
  useEffect(() => {
    if (handled.current === tab) return;
    handled.current = tab;
    if (switchingTo !== tab) memory = enteredDirectly(memory, tab);
    switchingTo = null;
  }, [tab]);

  function onSwitch(to) {
    const view = readJson("conduit:hunter:view");
    const plan = planHuntSwitch({
      from: tab,
      to,
      search: window.location.search,
      memory,
      ratterView: view === "near" ? "near" : "region",
      fightsHome: readText("conduit:pvp:home"),
    });
    memory = plan.memory;
    switchingTo = to;
    onNavigate(to, plan.params, { replace: true });
  }

  return (
    <div className={styles.wrap}>
      <HuntNav tab={tab} onSwitch={onSwitch} />
      {/* No <Suspense> of its own on purpose: the page suspends up to App's
          boundary, so App's TabTimer still times the inner chunk and its first
          paint rather than just this shell. */}
      {tab === "hunter"
        ? <HunterToolkit auth={auth} onNavigate={onNavigate} />
        : <PvpContentDiscovery auth={auth} />}
    </div>
  );
}
