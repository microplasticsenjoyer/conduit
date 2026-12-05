import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Phones get 40px touch targets (0.162.0) through one token, `--tap`: 0 on
// desktop, 40px at phone width. These pin the token and the shared controls
// that carry it, so a later restyle can't quietly shrink them back.

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (rel) => fs.readFileSync(path.join(HERE, rel), "utf8");
const css = read("../index.css");

describe("touch targets", () => {
  it("defines --tap as 0 on desktop and 40px at phone width", () => {
    expect(css).toMatch(/:root\s*\{[^}]*--tap:\s*0px/);
    expect(css).toMatch(/@media \(max-width: 640px\)\s*\{\s*:root\s*\{\s*--tap:\s*40px;\s*\}/);
  });

  it("gives every shared tab, segment and button style the token", () => {
    const rule = css.match(/([^{}]+)\{\s*min-height:\s*var\(--tap\);\s*\}/);
    expect(rule).not.toBeNull();
    for (const cls of ["segBtn", "innerNavBtn", "innerNavOn", "uiBtn", "uiBtnSolid", "uiBtnGhost", "uiBtnDanger"]) {
      expect(rule[1]).toMatch(new RegExp(`\\.${cls}\\b`));
    }
  });

  it("covers the page-level controls that measured under 32px on a phone", () => {
    const cases = {
      "Tabs.module.css": [".tab"],
      "CorpPvpStats.module.css": [".window", ".windowOn"],
      "ActivityHeatmap.module.css": [".mode", ".modeOn"],
      "ActivityChart.module.css": [".mode", ".modeOn"],
      "Forum.module.css": [".iconBtn"],
      "UniverseMap.module.css": [".leaderBtn", ".overlayBtn"],
      "Warzone.module.css": [".spanBtn", ".zoneBtn"],
      "Inventory.module.css": [".docFilterPill"],
    };
    for (const [file, classes] of Object.entries(cases)) {
      const src = read(file);
      const rules = [...src.matchAll(/([^{}]+)\{[^}]*min-height:\s*var\(--tap\)[^}]*\}/g)].map((m) => m[1]).join(" ");
      for (const c of classes) expect(rules, `${file} ${c}`).toMatch(new RegExp(`\\${c}\\b`));
    }
  });
});
