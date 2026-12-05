import { describe, it, expect } from "vitest";
import { scoreTab, TAB_KEYWORDS } from "./paletteLogic.js";

const industry = { value: "industry", label: "Industry" };
const profile = { value: "profile", label: "Profile" };
const doctrines = { value: "inventory", label: "Doctrines" };

describe("scoreTab", () => {
  it("ranks a label prefix above a substring above a keyword", () => {
    expect(scoreTab(industry, "ind")).toBe(3);
    expect(scoreTab(industry, "dust")).toBe(2);
    expect(scoreTab(industry, "assets")).toBe(1);
  });

  it("finds a tab by what it contains", () => {
    expect(scoreTab(industry, "net worth")).toBe(1);
    expect(scoreTab(profile, "alts")).toBe(1);
    expect(scoreTab(doctrines, "fitt")).toBe(1);
  });

  it("does not match unrelated words", () => {
    expect(scoreTab(industry, "wormhole")).toBe(0);
    expect(scoreTab({ value: "nope", label: "Nope" }, "assets")).toBe(0);
  });

  it("treats an empty query as a match for everything", () => {
    expect(scoreTab(industry, "")).toBe(1);
    expect(scoreTab(industry, "   ")).toBe(1);
  });

  it("keeps every keyword lower-case, since the query is lower-cased", () => {
    for (const words of Object.values(TAB_KEYWORDS)) {
      for (const w of words) expect(w).toBe(w.toLowerCase());
    }
  });
});
