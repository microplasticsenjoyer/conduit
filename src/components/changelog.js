// Pure CHANGELOG.md parser for the About screen (React-free so it's testable
// in Node — see CONTRIBUTING.md "Writing tests"). The changelog's entry format is
//
//   ### <version> — <title> *(<date>)*
//   <markdown body until the next ### heading>
//
// Everything before the first ### heading (the intro + cadence note) is
// skipped. Malformed headings still produce an entry (raw heading as title)
// so a format drift never blanks the About screen.

const HEADING_RE = /^###\s+([\d.]+)\s*(?:—|-)?\s*(.*?)\s*(?:\*\((.+?)\)\*)?\s*$/;

export function parseChangelog(md, { limit = Infinity } = {}) {
  if (typeof md !== "string" || !md.trim()) return [];
  const entries = [];
  let current = null;
  for (const line of md.split("\n")) {
    if (line.startsWith("### ")) {
      if (entries.length >= limit) break;
      const m = line.match(HEADING_RE);
      current = m
        ? { version: m[1], title: m[2] || "", date: m[3] || null, body: "" }
        : { version: null, title: line.slice(4).trim(), date: null, body: "" };
      entries.push(current);
    } else if (current) {
      current.body += (current.body ? "\n" : "") + line;
    }
  }
  for (const e of entries) e.body = e.body.trim();
  return entries;
}
