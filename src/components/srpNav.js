// The SRP tab's in-tab routing, React-free so it can be tested in Node.
//
// Views: "list" (Fleets, the default), "mine" (My SRP), "roundup" (Monthly
// Roundup), "detail" (one fleet) and "create" (not deep-linkable — a shared
// link to an empty form is no use). Encoded as:
//   ?tab=srp                    → Fleets
//   ?tab=srp&view=mine          → My SRP
//   ?tab=srp&view=roundup       → Roundup
//   ?tab=srp&fleet=<slug>       → that fleet
//
// The URL is written with lib/urlParams.js's merge helper (`writeUrlParams`),
// never rebuilt: App owns `?tab=`, and a rebuild dropped anything else on the
// query string. Defaults stay out of the URL.

export const SRP_SECTIONS = ["list", "mine", "roundup"];

export function readSrpNav(search) {
  const params = new URLSearchParams(search ?? "");
  if ((params.get("tab") ?? params.get("returnTab")) !== "srp") {
    return { view: "list", fleetId: null };
  }
  const fleet = params.get("fleet");
  if (fleet) return { view: "detail", fleetId: fleet };
  const view = params.get("view");
  if (view === "mine" || view === "roundup") return { view, fleetId: null };
  return { view: "list", fleetId: null };
}

// The `writeUrlParams` updates for a nav state: every SRP key is named, so a
// null deletes whatever the previous view left behind.
export function srpNavParams(nav) {
  const fleet = nav?.view === "detail" && nav.fleetId ? nav.fleetId : null;
  const view = nav?.view === "mine" || nav?.view === "roundup" ? nav.view : null;
  return { fleet, view };
}

// Which sub-tab is lit for a nav state: a fleet (or the create form) lives
// under Fleets.
export function srpSection(nav) {
  return SRP_SECTIONS.includes(nav?.view) ? nav.view : "list";
}
