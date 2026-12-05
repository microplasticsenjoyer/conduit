import { describe, it, expect } from "vitest";
import { scrollEdges } from "./KillShowcase.jsx";

// The Highlights row's edge fade and "›" button (0.162.0) key off this.
describe("scrollEdges", () => {
  it("is null when everything fits", () => {
    expect(scrollEdges(0, 400, 400)).toBeNull();
    expect(scrollEdges(0, 400, 403)).toBeNull(); // subpixel slack
  });
  it("names the side that has more", () => {
    expect(scrollEdges(0, 400, 900)).toBe("right");
    expect(scrollEdges(500, 400, 900)).toBe("left");
    expect(scrollEdges(200, 400, 900)).toBe("both");
  });
});
