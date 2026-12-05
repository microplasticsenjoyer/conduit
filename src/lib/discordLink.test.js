import { describe, it, expect } from "vitest";
import { discordConfigProblem } from "./discordLink.js";

describe("discordConfigProblem", () => {
  it("is null when linking can start", () => {
    expect(discordConfigProblem({ discordClientId: "123" })).toBe(null);
  });

  it("blames the connection, not the admin, when the config never arrived", () => {
    // 0.108.1: a click before the config request finished — or after it failed
    // — used to say "Discord is not configured — contact the site admin".
    const msg = discordConfigProblem(null);
    expect(msg).toMatch(/couldn't reach/i);
    expect(msg).not.toMatch(/admin/i);
  });

  it("names a real misconfiguration as one", () => {
    expect(discordConfigProblem({ discordClientId: "" })).toMatch(/not configured/i);
    expect(discordConfigProblem({})).toMatch(/not configured/i);
  });
});
