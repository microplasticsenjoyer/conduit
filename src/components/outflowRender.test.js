import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import AdminOutflow from "./AdminOutflow.jsx";

// Render smoke tests in the style of killboardRender.test.js — react-dom/server
// in plain Node, no jsdom. These catch what the pure outflowView tests
// structurally cannot: a component that throws on first paint, or a hook
// ordering slip. Under renderToString the effect never runs, so what we
// actually assert here is that the loading path renders — which is exactly the
// failure mode (a crash before first paint) that ships green otherwise.

const auth = { getAccessToken: async () => "token" };

describe("AdminOutflow", () => {
  it("renders its loading state without throwing", () => {
    const html = renderToString(React.createElement(AdminOutflow, { auth }));
    expect(html).toBeTruthy();
  });

  it("renders a skeleton rather than an empty shell", () => {
    // A blank panel and a loading panel look the same to the code and very
    // different to a director wondering whether the page is broken.
    const html = renderToString(React.createElement(AdminOutflow, { auth }));
    expect(html).toMatch(/skeleton|Reading the corp ledger/i);
  });
});
