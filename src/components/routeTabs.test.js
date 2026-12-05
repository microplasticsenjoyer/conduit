import { describe, it, expect } from "vitest";
import { ROUTE_TABS, isRouteTab, planRouteSwitch, paramsOf } from "./routeTabs.js";

describe("Routes' inner tabs", () => {
  it("are the Route Planner, the Jump Planner, Pochven and Thera, in that order (Thera last: a live list, not a planner)", () => {
    expect(ROUTE_TABS.map((t) => t.value)).toEqual(["route", "jump", "pochven", "thera"]);
    expect(isRouteTab("pochven")).toBe(true);
    expect(isRouteTab("thera")).toBe(true);
    expect(isRouteTab("map")).toBe(false);
  });
});

describe("planRouteSwitch", () => {
  it("carries a typed trip between the two planners", () => {
    const r = planRouteSwitch({ from: "route", to: "jump", search: "?tab=route&from=Jita&to=Amamake&size=large", memory: {} });
    expect(r.params).toEqual({ from: "Jita", to: "Amamake" });
    expect(r.memory.route).toEqual({ from: "Jita", to: "Amamake", size: "large" });
  });

  it("brings a tab back the way it was left, with the other planner's newer trip", () => {
    const memory = { jump: { from: "Huola", to: "Jita", ship: "Rhea" } };
    const r = planRouteSwitch({ from: "route", to: "jump", search: "?tab=route&from=Amarr", memory });
    expect(r.params).toEqual({ from: "Amarr", ship: "Rhea" });
  });

  it("carries nothing into or out of Thera", () => {
    const r = planRouteSwitch({ from: "route", to: "thera", search: "?tab=route&from=Jita", memory: { thera: { view: "watches" } } });
    expect(r.params).toEqual({ view: "watches" });
    const back = planRouteSwitch({ from: "thera", to: "route", search: "?tab=thera&q=pulsar", memory: r.memory });
    expect(back.params).toEqual({ from: "Jita" });
  });

  it("carries a typed trip into Pochven and back (0.176.0)", () => {
    const r = planRouteSwitch({ from: "route", to: "pochven", search: "?tab=route&from=Amarr&to=Jita&size=large", memory: {} });
    expect(r.params).toEqual({ from: "Amarr", to: "Jita" });
    const back = planRouteSwitch({ from: "pochven", to: "route", search: "?tab=pochven&from=Hek&to=Jita&fil=perun", memory: r.memory });
    expect(back.params).toEqual({ from: "Hek", to: "Jita", size: "large" });
  });

  it("never carries App's own tab param", () => {
    expect(paramsOf("?tab=jump&from=A")).toEqual({ from: "A" });
  });
});
