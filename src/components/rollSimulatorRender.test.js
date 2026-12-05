import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import * as DATA from "../lib/mutaData.js";
import RollSimulator, { Simulator, RollCard, RunPanel, ballparkNote } from "./RollSimulator.jsx";
import { families, mutasFor, basesFor, rollModule, percentile, verdict } from "./simLogic.js";

const strip = (s) => s.replaceAll("<!-- -->", "");
const auth = { getAccessToken: async () => "t" };

describe("Roll simulator first paint", () => {
  it("shows a loading state before the data chunk arrives", () => {
    const out = strip(renderToString(React.createElement(RollSimulator, { auth })));
    expect(out).toContain("Loading mutaplasmids");
  });
  it("opens on an Unstable Warp Scrambler II with nothing rolled", () => {
    const out = strip(renderToString(React.createElement(Simulator, { data: DATA, auth })));
    expect(out).toContain("Abyssal Warp Scrambler");
    expect(out).toContain("Unstable Warp Scrambler Mutaplasmid");
    expect(out).toContain("Hit <b>Roll</b> to mutate a Warp Scrambler II");
  });
  it("renders a rolled module with its verdict and no ballpark", () => {
    const fam = families(DATA).find((f) => f.name === "Abyssal Warp Scrambler");
    const muta = mutasFor(DATA, fam.id).find((m) => /^Unstable/.test(m.name));
    const base = basesFor(DATA, fam.id).find((b) => b.name === "Warp Scrambler II");
    const r = rollModule(DATA, muta, base.id, () => 0.9);
    const pct = percentile(r);
    const roll = { ...r, pct, verdict: verdict(pct), value: null, cost: null, n: 1, mutaName: muta.name, baseName: base.name };
    const out = strip(renderToString(React.createElement(RollCard, { roll })));
    expect(out).toContain("Optimal Range");
    expect(out).toContain("Roll #1");
    expect(out).toContain("Ballpark value <b>—</b>");
    expect(out).not.toContain("NaN");
    const rolling = strip(renderToString(React.createElement(RollCard, { roll, rolling: { stage: "Injecting mutaplasmid…", locked: roll.stats.map(() => false), batch: true } })));
    expect(rolling).toContain("Injecting mutaplasmid…");
    expect(rolling).toContain("Rolling 10, keeping the best");
    expect(rolling).toContain("calculating");
    expect(rolling).not.toContain("God roll");
    expect(ballparkNote({ ...roll, status: "ok", sampled: 3 })).toContain("needs at least 5 recent rolls of this base module and mutaplasmid to give a ballpark (it has 3)");
    // A failed price read says so — never "too few rolls".
    expect(ballparkNote({ ...roll, status: "failed" })).toMatch(/^Couldn't reach the price data/);
    expect(ballparkNote({ ...roll, status: "unsampled" })).toMatch(/hasn't seen recent rolls/);
    expect(ballparkNote({ ...roll, value: 5e6, status: "ok", sampled: 40 })).toContain("among the 40 recent rolls");
  });
  it("draws the run: tiles, loot table, roll strip, net chart and streak", () => {
    const log = [0.5, 0.97, 0.1, 0.05].map((pct, i) => ({ n: i + 1, pct, cost: 100e6, value: [80e6, 400e6, 20e6, 10e6][i], stats: [], baseName: "B", mutaName: "M" }));
    const out = strip(renderToString(React.createElement(RunPanel, { log, current: log[1], onPick: () => {}, onReset: () => {} })));
    expect(out).toContain("Loot table");
    expect(out).toContain("Where your rolls landed");
    expect(out).toContain("Net ISK over the run");
    expect(out).toContain("+110.00M ISK");
    expect(out).toContain("2 bricks in a row");
    expect(out).toContain("1 God roll");
    expect(out).not.toContain("NaN");
  });
  it("leaves net unknown and skips the net chart when a roll had no cost", () => {
    const log = [{ n: 1, pct: 0.5, cost: null, value: null, stats: [] }, { n: 2, pct: 0.6, cost: null, value: null, stats: [] }];
    const out = strip(renderToString(React.createElement(RunPanel, { log, current: null, onPick: () => {}, onReset: () => {} })));
    expect(out).toContain("a roll wasn&#x27;t costed");
    expect(out).not.toContain("Net ISK over the run");
    expect(out).not.toContain("NaN");
  });
});
