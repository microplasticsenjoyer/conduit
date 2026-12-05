import React, { useEffect, useRef } from "react";
import { lazyTab } from "../lib/lazyTab.js";
import { ROUTE_TABS, planRouteSwitch } from "./routeTabs.js";
import styles from "./Routes.module.css";

// Routes (0.151.0, Navigation menu): the Route Planner (`?tab=route`), the
// Jump Planner (`?tab=jump`), Pochven (`?tab=pochven`, 0.176.0) and Thera
// (`?tab=thera`, last: a live hole list, not a planner) as inner tabs of one page, the way Hunt holds the Ratters and Fights. Each keeps its own
// `?tab=` value, component, chunk, URL params and look — so every old link to
// the Jump Planner or Thera still opens it — and this shell only draws the
// switch and decides what a switch carries (routeTabs.js). See
// docs/features/route-planner.md.
const RoutePlanner = lazyTab(() => import("./RoutePlanner.jsx"));
const JumpPlanner = lazyTab(() => import("./JumpPlanner.jsx"));
const Thera = lazyTab(() => import("./Thera.jsx"));
const Pochven = lazyTab(() => import("./Pochven.jsx"));

// Each tab's params when last left — for this page load only (module scope,
// since every switch remounts the page through App's navigateTo).
let memory = {};

const GLYPH = { route: "⇄", jump: "✦", thera: "◌", pochven: "△" };

/** The inner-tab switch: Hunt's segmented control. Exported for the render test. */
export function RoutesNav({ tab, onSwitch }) {
  // Four tabs overflow a phone's row (0.176.0): keep the open one in view.
  const nav = useRef(null);
  useEffect(() => {
    nav.current?.querySelector("[aria-current]")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [tab]);
  return (
    <nav className={styles.nav} aria-label="Routes" ref={nav}>
      {ROUTE_TABS.map((t) => (
        <button
          key={t.value}
          type="button"
          className={tab === t.value ? styles.navOn : styles.navBtn}
          aria-current={tab === t.value ? "page" : undefined}
          onClick={() => { if (tab !== t.value) onSwitch(t.value); }}
        >
          <span className={styles.glyph} aria-hidden="true">{GLYPH[t.value]} </span>{t.label}
        </button>
      ))}
    </nav>
  );
}

export default function Routes({ tab, auth, isAdmin, onNavigate }) {
  // `extra` lets a page open the next tab on a specific view — the Route
  // Planner's Via Pochven line passes the filament it quoted (0.176.0).
  function onSwitch(to, extra = null) {
    const plan = planRouteSwitch({ from: tab, to, search: window.location.search, memory });
    memory = plan.memory;
    onNavigate(to, extra ? { ...plan.params, ...extra } : plan.params, { replace: true });
  }

  return (
    <div className={styles.wrap}>
      <RoutesNav tab={tab} onSwitch={onSwitch} />
      {/* No <Suspense> of its own: the page suspends up to App's boundary,
          so App's TabTimer times the inner chunk's first paint (Hunt's rule). */}
      {tab === "route" ? <RoutePlanner auth={auth} onNavigate={onNavigate} onSwitchTab={onSwitch} />
        : tab === "jump" ? <JumpPlanner auth={auth} />
          : tab === "pochven" ? <Pochven />
            : <Thera auth={auth} isAdmin={isAdmin} />}
    </div>
  );
}
