import React, { useState } from "react";
import styles from "./SrpTab.module.css";
import Tabs from "./Tabs.jsx";
import { PageActions } from "./PageHeader.jsx";
import { writeUrlParams } from "../lib/urlParams.js";
import { readSrpNav, srpNavParams, srpSection } from "./srpNav.js";
import FleetList from "./SrpFleetList.jsx";
import FleetDetail from "./SrpFleetDetail.jsx";
import CreateFleet from "./SrpCreateFleet.jsx";
import MyClaims from "./SrpMyClaims.jsx";
import MonthlyRoundup from "./SrpRoundup.jsx";

// SRP (Ship Replacement Program). Since 0.127.0 the tab is a shell with three
// sub-tabs — Fleets · My SRP · Roundup — that stay visible in every view, so
// My SRP is one click from a fleet. A fleet (and the create form) sits under
// Fleets with a breadcrumb back. The views live in their own Srp*.jsx files;
// routing is srpNav.js.

const SECTION_OPTIONS = [
  { value: "list", label: "Fleets" },
  { value: "mine", label: "My SRP" },
  { value: "roundup", label: "Roundup" },
];

export default function SrpTab({ auth, onNavigate }) {
  const [nav, setNav] = useState(() => readSrpNav(window.location.search));
  const { view, fleetId } = nav;

  // In-tab navigation merges into the URL with replaceState (lib/urlParams.js),
  // like every other tab — App owns ?tab=, and Back walks between tabs.
  function navigate(next) {
    setNav(next);
    writeUrlParams(srpNavParams(next));
  }

  // `prefill` (not in the URL) carries a kill link into the fleet's form —
  // "File it there →" from a monthly entry to the op it belongs to (0.128.0).
  const openFleet = (idOrSlug, prefill = null) => navigate({ view: "detail", fleetId: idOrSlug, prefill });
  const goList    = () => navigate({ view: "list", fleetId: null });

  let body;
  if (view === "create") {
    body = <CreateFleet auth={auth} onCreated={openFleet} onBack={goList} />;
  } else if (view === "detail" && fleetId) {
    body = (
      <FleetDetail
        key={fleetId}
        auth={auth}
        fleetId={fleetId}
        prefill={nav.prefill ?? null}
        onBack={goList}
        onOpenFleet={openFleet}
        onOpenSheet={onNavigate ? (compId) => onNavigate("fleets", { fleet: compId }) : undefined}
      />
    );
  } else if (view === "mine") {
    body = <MyClaims auth={auth} onSelect={openFleet} />;
  } else if (view === "roundup") {
    body = <MonthlyRoundup auth={auth} />;
  } else {
    body = (
      <FleetList
        auth={auth}
        onSelect={openFleet}
        onViewMine={() => navigate({ view: "mine", fleetId: null })}
      />
    );
  }

  return (
    <div className={styles.wrap}>
      {view !== "create" && (
        <PageActions>
          <button
            type="button"
            className={styles.btnPrimary}
            onClick={() => navigate({ view: "create", fleetId: null })}
          >
            + New fleet
          </button>
        </PageActions>
      )}
      <Tabs
        variant="sub"
        value={srpSection(nav)}
        onChange={(v) => navigate({ view: v, fleetId: null })}
        options={SECTION_OPTIONS}
      />
      {body}
    </div>
  );
}
