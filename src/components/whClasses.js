// Wormhole-class vocabulary for the Thera tab: how a system's class turns into
// a short label and a CSS-module class name.
//
// Same pattern as warzoneFactions.js — the mapping lives here so adding a class
// means adding a color set to the stylesheet, not a branch in the renderer.
// React-free and unit-tested.

// Render/legend order, roughly "how deep into wormhole space is this".
export const CLASS_ORDER = [
  "c1", "c2", "c3", "c4", "c5", "c6", "c13",
  "thera", "sentinel", "barbican", "vidette", "conflux", "redoubt",
  "hs", "ls", "ns", "pochven", "unknown",
];

// Short label for a class chip, where there is room for ~4 characters.
const SHORT = {
  c1: "C1", c2: "C2", c3: "C3", c4: "C4", c5: "C5", c6: "C6", c13: "C13",
  thera: "Thera", sentinel: "Sentinel", barbican: "Barbican",
  vidette: "Vidette", conflux: "Conflux", redoubt: "Redoubt",
  hs: "HS", ls: "LS", ns: "NS", pochven: "Pochven", unknown: "?",
};

// The five drifter systems share one colour set — they behave alike and there
// is no reason to spend five palette entries distinguishing them.
const DRIFTERS = new Set(["sentinel", "barbican", "vidette", "conflux", "redoubt"]);

// CSS-module family suffix. Drifters collapse to one set; anything unrecognised
// falls through to `unknown` so a new class from a future expansion renders in
// a neutral colour instead of vanishing.
export function classSuffix(key) {
  if (DRIFTERS.has(key)) return "drifter";
  return CLASS_ORDER.includes(key) ? key : "unknown";
}

export function classShort(key) {
  return SHORT[key] ?? "?";
}
