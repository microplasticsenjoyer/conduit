import { describe, it, expect } from "vitest";
import { parseChangelog } from "./changelog.js";

const SAMPLE = `# Changelog

All notable changes, newest first. Intro prose that must be skipped.

### 0.60.0 — Backups, server-error visibility *(2026-07-02)*
Leadership resilience tooling:
- **💾 One-click backup** — exports all irreplaceable data.
- **Server errors now show up in Admin → Audit.**

### 0.59.1 — Internal: housekeeping *(2026-07-02)*
No visible changes:
- Dropped two dead tables.

### 0.59.0 — Custom forum tags *(2026-06-25)*
- Tags are editable in-site.
`;

describe("parseChangelog", () => {
  it("splits entries on ### headings and skips the intro", () => {
    const entries = parseChangelog(SAMPLE);
    expect(entries).toHaveLength(3);
    expect(entries[0].version).toBe("0.60.0");
    expect(entries[0].title).toBe("Backups, server-error visibility");
    expect(entries[0].date).toBe("2026-07-02");
    expect(entries[0].body).toContain("One-click backup");
    expect(entries[0].body).not.toContain("Intro prose");
  });

  it("keeps entries in file (newest-first) order", () => {
    const versions = parseChangelog(SAMPLE).map((e) => e.version);
    expect(versions).toEqual(["0.60.0", "0.59.1", "0.59.0"]);
  });

  it("respects the limit option", () => {
    expect(parseChangelog(SAMPLE, { limit: 2 })).toHaveLength(2);
  });

  it("bodies are trimmed and end before the next heading", () => {
    const entries = parseChangelog(SAMPLE);
    expect(entries[1].body).toBe("No visible changes:\n- Dropped two dead tables.");
    expect(entries[1].body).not.toContain("0.59.0");
  });

  it("tolerates a heading without a date or dash", () => {
    const entries = parseChangelog("### 1.2.3\nbody line");
    expect(entries[0].version).toBe("1.2.3");
    expect(entries[0].date).toBeNull();
    expect(entries[0].body).toBe("body line");
  });

  it("never throws on garbage input", () => {
    expect(parseChangelog("")).toEqual([]);
    expect(parseChangelog(null)).toEqual([]);
    expect(parseChangelog("### not-a-version heading\ntext")[0].title).toContain("not-a-version");
  });
});
