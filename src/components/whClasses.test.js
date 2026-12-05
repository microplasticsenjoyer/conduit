import { describe, it, expect } from "vitest";
import { CLASS_ORDER, classSuffix, classShort } from "./whClasses.js";

describe("classSuffix", () => {
  it("gives every known class a suffix", () => {
    for (const key of CLASS_ORDER) {
      expect(typeof classSuffix(key)).toBe("string");
      expect(classSuffix(key).length).toBeGreaterThan(0);
    }
  });

  it("collapses the five drifter systems onto one colour set", () => {
    for (const key of ["sentinel", "barbican", "vidette", "conflux", "redoubt"]) {
      expect(classSuffix(key)).toBe("drifter");
    }
  });

  it("degrades an unrecognised class to neutral rather than dropping it", () => {
    // A future expansion adding a class should render, not vanish.
    expect(classSuffix("c19")).toBe("unknown");
    expect(classSuffix(undefined)).toBe("unknown");
  });
});

describe("classShort", () => {
  it("labels every class", () => {
    for (const key of CLASS_ORDER) expect(classShort(key)).toBeTruthy();
    expect(classShort("c5")).toBe("C5");
    expect(classShort("nonsense")).toBe("?");
  });
});
