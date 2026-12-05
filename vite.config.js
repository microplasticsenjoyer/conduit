import { defineConfig } from "vitest/config";

// Unit tests target pure logic (parsers, formatters, role/tier rules) so they
// run in plain Node — no jsdom needed. A short per-test timeout means a runaway
// loop (e.g. the old shared-regex markdown hang) fails fast instead of stalling.
export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    testTimeout: 5000,
    include: ["src/**/*.test.js", "functions/**/*.test.js", "worker/**/*.test.js"],
  },
});
