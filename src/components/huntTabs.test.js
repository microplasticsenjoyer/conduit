import { describe, it, expect } from "vitest";
import {
  HUNT_TABS, isHuntTab, carryRadius, systemOf, paramsOf, carryParams, planHuntSwitch, enteredDirectly,
} from "./huntTabs.js";

describe("Hunt's inner tabs", () => {
  it("are Ratters (the Hunter) then Fights (PvP Discovery)", () => {
    expect(HUNT_TABS.map((t) => [t.value, t.label])).toEqual([["hunter", "Ratters"], ["pvp", "Fights"]]);
    expect(isHuntTab("pvp")).toBe(true);
    expect(isHuntTab("hunter")).toBe(true);
    expect(isHuntTab("killboard")).toBe(false);
  });
});

describe("carryRadius", () => {
  it("clamps to each page's own cap", () => {
    expect(carryRadius("hunter", "10")).toBe(8);
    expect(carryRadius("pvp", "10")).toBe(10);
    expect(carryRadius("pvp", "3")).toBe(3);
  });
  it("carries nothing it can't read", () => {
    expect(carryRadius("pvp", null)).toBeNull();
    expect(carryRadius("pvp", "x")).toBeNull();
    expect(carryRadius("pvp", "0")).toBeNull();
  });
});

describe("systemOf / paramsOf", () => {
  it("reads the system name and drops App's tab", () => {
    expect(systemOf("?tab=pvp&sys=Tama&r=5")).toBe("Tama");
    expect(systemOf("?tab=hunter&view=region&reg=Delve")).toBeNull();
    expect(paramsOf("?tab=pvp&sys=Tama&r=5")).toEqual({ sys: "Tama", r: "5" });
  });
});

describe("carryParams", () => {
  it("opens Fights on the system with the radius", () => {
    expect(carryParams("pvp", "Tama", "4", null)).toEqual({ sys: "Tama", r: 4 });
    expect(carryParams("pvp", "Tama", null, null)).toEqual({ sys: "Tama" });
  });
  it("opens Ratters in the view it was in", () => {
    expect(carryParams("hunter", "Tama", "10", "near")).toEqual({ view: "near", sys: "Tama", r: 8 });
    // The region view: the system's own region, with the system picked — never a radius.
    expect(carryParams("hunter", "Tama", "10", "region")).toEqual({ view: "region", reg: "Tama" });
  });
  it("never copies a page's own params across — PvP Discovery's reg is a filter, the Hunter's a region", () => {
    const { params } = planHuntSwitch({ from: "pvp", to: "hunter", search: "?tab=pvp&sys=Tama&r=5&reg=Placid&caps=1", ratterView: "near" });
    expect(params).toEqual({ view: "near", sys: "Tama", r: 5 });
  });
});

describe("planHuntSwitch — the system you're looking at comes with you", () => {
  it("carries a page opened by link straight across", () => {
    const { params } = planHuntSwitch({ from: "pvp", to: "hunter", search: "?tab=pvp&sys=Tama&r=6", ratterView: "region" });
    expect(params).toEqual({ view: "region", reg: "Tama" });
  });

  it("carries nothing from a region view with no single system", () => {
    const { params } = planHuntSwitch({ from: "hunter", to: "pvp", search: "?tab=hunter&view=region&reg=Delve&sel=30004622" });
    expect(params).toEqual({});
  });

  it("brings a tab back the way it was left when the system didn't change", () => {
    // Ratters, region view → Fights (opens on its saved home) → back.
    let s = planHuntSwitch({ from: "hunter", to: "pvp", search: "?tab=hunter&view=region&reg=Delve&sel=1", fightsHome: "Tama" });
    expect(s.params).toEqual({});
    s = planHuntSwitch({ from: "pvp", to: "hunter", search: "?tab=pvp&sys=Tama&r=5&w=3600", memory: s.memory });
    expect(s.params).toEqual({ view: "region", reg: "Delve", sel: "1" });
    // …and Fights comes back as it was left, drill-down and all.
    s = planHuntSwitch({ from: "hunter", to: "pvp", search: "?tab=hunter&view=region&reg=Delve&sel=1", memory: s.memory });
    expect(s.params).toEqual({ sys: "Tama", r: "5", w: "3600" });
  });

  it("carries the system once the member picks a new one", () => {
    let s = planHuntSwitch({ from: "hunter", to: "pvp", search: "?tab=hunter&view=region&reg=Delve", fightsHome: "Tama" });
    // On Fights the member scans Amamake instead.
    s = planHuntSwitch({ from: "pvp", to: "hunter", search: "?tab=pvp&sys=Amamake&r=5", memory: s.memory, ratterView: "near" });
    // The remembered Ratters was the region view, so Amamake opens there.
    expect(s.params).toEqual({ view: "region", reg: "Amamake" });
  });

  it("matches a system name case-blind", () => {
    let s = planHuntSwitch({ from: "pvp", to: "hunter", search: "?tab=pvp&sys=tama", ratterView: "near" });
    expect(s.params).toEqual({ view: "near", sys: "tama" });
    s = planHuntSwitch({ from: "hunter", to: "pvp", search: "?tab=hunter&sys=Tama", memory: s.memory });
    // Same system, not moved: Fights returns as it was left.
    expect(s.params).toEqual({ sys: "tama" });
  });

  it("follows a tracked pilot: a new system on Ratters goes to Fights", () => {
    let s = planHuntSwitch({ from: "pvp", to: "hunter", search: "?tab=pvp&sys=Tama", ratterView: "near" });
    s = planHuntSwitch({ from: "hunter", to: "pvp", search: "?tab=hunter&sys=Nourvukaiken&r=3", memory: s.memory });
    expect(s.params).toEqual({ sys: "Nourvukaiken", r: 3 });
  });

  it("treats a tab reached by link or menu as the member's own pick", () => {
    let s = planHuntSwitch({ from: "hunter", to: "pvp", search: "?tab=hunter&view=region&reg=Delve", fightsHome: "Tama" });
    // The member leaves and comes back to Fights by a link naming Tama.
    const memory = enteredDirectly(s.memory, "pvp");
    s = planHuntSwitch({ from: "pvp", to: "hunter", search: "?tab=pvp&sys=Tama", memory });
    expect(s.params).toEqual({ view: "region", reg: "Tama" });
    expect(enteredDirectly({}, "pvp")).toEqual({});
  });
});
