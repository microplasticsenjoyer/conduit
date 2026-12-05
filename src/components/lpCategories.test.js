import { describe, it, expect } from "vitest";
import { categoryLabel } from "./lpCategories.js";

describe("categoryLabel", () => {
  it("names the categories FW stores sell, never a raw id", () => {
    expect(categoryLabel(46)).toBe("Orbitals");
    expect(categoryLabel(63)).toBe("Special Edition Assets");
    expect(categoryLabel(87)).toBe("Fighters");
    expect(categoryLabel(91)).toBe("SKINs");
    expect(categoryLabel(6)).toBe("Ships");
  });
  it("falls back to Other", () => {
    expect(categoryLabel(99999)).toBe("Other");
  });
});
