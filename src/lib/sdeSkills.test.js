import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { skillTypeIds, allSkillsAt } from "./sdeSkills.js";

// Read against the real sde.dat the build ships, so a format change in an
// @eveshipfit/sde upgrade fails here instead of silently fitting every pilot
// as untrained. (The file is a dependency; the guard only covers a broken
// checkout.)
const SDE = new URL("../../node_modules/@eveshipfit/sde/dist/sde.dat", import.meta.url);

describe("skillTypeIds", () => {
  it.skipIf(!existsSync(SDE))("reads every published skill out of the real SDE", () => {
    const ids = skillTypeIds(readFileSync(SDE));
    expect(ids.length).toBeGreaterThan(400);
    expect(ids.length).toBeLessThan(1000);
    // Gunnery, Spaceship Command, Shield Management, Hull Upgrades, Drones.
    for (const id of [3300, 3327, 3419, 3394, 3436]) expect(ids).toContain(id);
    // Not a skill: the Rifter.
    expect(ids).not.toContain(587);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("refuses a buffer that isn't an SDE", () => {
    expect(() => skillTypeIds(new Uint8Array(16))).toThrow(/SDE/);
  });
});

describe("allSkillsAt", () => {
  it("maps every id to the level", () => {
    expect(allSkillsAt([1, 2], 5)).toEqual({ 1: 5, 2: 5 });
    expect(allSkillsAt([], 4)).toEqual({});
  });
});
