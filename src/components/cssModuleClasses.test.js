import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// A CSS Modules lookup for a class the stylesheet never defines resolves to
// `undefined`, so `className={styles.typo}` renders an element with no class at
// all — no error, no warning, and in a dark theme often nothing visible either.
// That is exactly how the Sales by Month chart shipped with `.salesBar` /
// `.salesBarLabel` missing: every bar rendered with SVG's default black fill on
// a black panel, and the chart read as empty.
//
// This walks each component's `styles.*` references and asserts the class
// exists in the module it imports. It is a lint-shaped test rather than an
// ESLint rule because it has to read two files and correlate them.

const HERE = path.dirname(fileURLToPath(import.meta.url));

// Gaps that predate this check. It found four on introduction; the last three
// (Forum's title editor, two `thNum` headers) were defined in 0.107.0, so the
// map is empty — keep it that way. Never add an entry for new code; define the
// class instead.
const KNOWN_GAPS = {};

// `styles.foo` and `styles["foo"]`, plus the `composes:`/plain selectors on the
// CSS side. Dynamic lookups (`styles[expr]`) are invisible to this and always
// were — the check is for the literal case, which is the one that typos.
function usedClasses(source, ident) {
  const dotted = [...source.matchAll(new RegExp(`\\b${ident}\\.([A-Za-z_]\\w*)`, "g"))];
  const bracketed = [...source.matchAll(new RegExp(`\\b${ident}\\[\\s*["']([\\w-]+)["']\\s*\\]`, "g"))];
  return new Set([...dotted, ...bracketed].map((m) => m[1]));
}

function definedClasses(css) {
  return new Set([...css.matchAll(/\.([A-Za-z_][\w-]*)/g)].map((m) => m[1]));
}

const components = fs
  .readdirSync(HERE)
  .filter((f) => f.endsWith(".jsx"))
  .map((file) => {
    const source = fs.readFileSync(path.join(HERE, file), "utf8");
    const imported = /import\s+(\w+)\s+from\s+"(\.\/[\w.]+\.module\.css)"/.exec(source);
    return imported ? { file, source, ident: imported[1], css: imported[2] } : null;
  })
  .filter(Boolean);

describe("CSS module class references", () => {
  it("finds components to check", () => {
    // Guards the regex above: a rename that stopped matching any import would
    // otherwise turn this whole suite into a silent no-op.
    expect(components.length).toBeGreaterThan(10);
  });

  for (const { file, source, ident, css } of components) {
    it(`${file} only uses classes ${css} defines`, () => {
      const defined = definedClasses(fs.readFileSync(path.join(HERE, css), "utf8"));
      const allowed = KNOWN_GAPS[file] ?? [];
      const missing = [...usedClasses(source, ident)]
        .filter((cls) => !defined.has(cls) && !allowed.includes(cls))
        .sort();
      expect(missing).toEqual([]);
    });
  }
});
