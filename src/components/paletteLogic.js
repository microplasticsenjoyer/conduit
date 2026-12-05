// The command palette's tab matching, React-free so it can be tested (0.107.0).
//
// A tab used to be findable only by its own label, so the features a tab
// CONTAINS were invisible to the palette: "assets", "net worth", "alts" or
// "fittings" found nothing, although each is one tab away. Keywords are
// matched after the label and score lower, so typing a tab's actual name
// always ranks it first.

/** Extra words each tab answers to, keyed by its `?tab=` value. */
export const TAB_KEYWORDS = {
  home: ["overview", "dashboard", "landing", "start", "summary"],
  appraise: ["price", "appraisal", "cargo scan", "jita"],
  lp: ["loyalty points", "isk/lp"],
  srp: ["ship replacement", "losses", "payout"],
  pvp: ["content", "kills nearby", "fights"],
  hunter: ["hunting", "ratting", "ratters", "npc kills", "tracking", "targets", "whole region"],
  build: ["manufacturing", "blueprint", "bpo", "bpc", "profit", "industry", "job cost", "material efficiency", "me", "taxes", "broker"],
  killboard: ["kills", "losses", "corp stats", "pilot"],
  map: ["universe", "regions", "sovereignty", "dotlan"],
  thera: ["turnur", "eve-scout", "wormhole", "wormhole alerts"],
  pochven: ["triglavian", "filament", "krai", "c729", "proximity", "logistics", "haul", "hauling", "shortcut"],
  jump: ["jump freighter", "jf", "cyno", "capital", "carrier", "dread", "fax", "rorqual", "black ops", "titan", "fatigue", "isotopes", "jump range", "light years", "dotlan", "haul", "hauling", "courier", "quote", "collateral", "round trip"],
  warzone: ["faction warfare", "fw", "insurgency", "militia"],
  inventory: ["fittings", "doctrine", "stock", "contracts", "sales"],
  fleets: ["fleet", "comp", "sign up", "roles", "logi", "tackle", "dps", "ehp", "theory", "theorycraft"],
  industry: ["assets", "net worth", "wallet", "blueprints", "jobs", "hangar"],
  finances: ["income", "trust fund", "corp projects", "isk"],
  forum: ["topics", "posts", "announcements"],
  profile: ["characters", "my characters", "alts", "add alt", "discord", "main"],
  admin: ["members", "guests", "audit", "health", "usage", "outflow"],
  about: ["changelog", "version"],
};

/**
 * How well one tab matches a lower-cased query: 3 label prefix, 2 label
 * substring, 1 keyword hit, 0 no match.
 */
export function scoreTab(tab, q) {
  const term = String(q ?? "").trim().toLowerCase();
  if (!term) return 1;
  const label = String(tab?.label ?? "").toLowerCase();
  if (label.startsWith(term)) return 3;
  if (label.includes(term)) return 2;
  const words = TAB_KEYWORDS[tab?.value] ?? [];
  return words.some((w) => w.includes(term)) ? 1 : 0;
}
