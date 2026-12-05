import { describe, it, expect, vi } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import { QUOTES } from "../lib/quotes.js";

// The changelog head is a build-time virtual module; About only needs text.
vi.mock("virtual:changelog-head", () => ({ default: "### 0.1.0 — First *(2026-01-01)*\n- A change.\n" }));
globalThis.__APP_VERSION__ ??= "0.0.0";
const { default: About } = await import("./About.jsx");

describe("About first paint", () => {
  it("shows a corp quote under the version (0.163.0), and the changelog", () => {
    const out = renderToString(React.createElement(About, {
      auth: { getAccessToken: async () => "t" }, rng: () => 0,
    })).replaceAll("<!-- -->", "");
    expect(out).toContain(QUOTES[0].text);
    expect(out).toContain("First");
  });
});
