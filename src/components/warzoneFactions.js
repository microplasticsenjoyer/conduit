// Faction lookup + CSS-key mapping for the Warzone map. React-free so it can be
// unit-tested in Node (see warzoneFactions.test.js), same split as
// markdownTokens.js from MarkdownText.jsx.
//
// `facKey` returns the short suffix the map's CSS-module classes are built from
// — `styles["dot_" + key]`, `terr_`, `occ_`, `fac_`. Every militia faction gets
// one so a map can be rendered for any warzone without new code; anything
// unrecognised (pirate factions in an advantage row, an empty system) falls
// back to "neutral", which every class family defines.

export const FACTION_NAMES = {
  500001: "Caldari",
  500002: "Minmatar",
  500003: "Amarr",
  500004: "Gallente",
  500010: "Guristas",
  500011: "Angel Cartel",
};

export const FACTION_KEY = {
  500001: "cal",
  500002: "min",
  500003: "ama",
  500004: "gal",
};

export const NEUTRAL_KEY = "neutral";

export function facKey(factionId) {
  return FACTION_KEY[factionId] || NEUTRAL_KEY;
}

export function factionName(factionId) {
  return FACTION_NAMES[factionId] || (factionId ? `Faction ${factionId}` : "—");
}

// Split the systems of a warzone into per-faction held counts plus a contested
// tally, driven off the zone's own faction pair rather than hardcoded IDs.
// `factions` is the [a, b] pair the API echoes; `held` is keyed by faction ID so
// the caller can render them in that same order.
export function summarizeHoldings(systems, factions) {
  if (!Array.isArray(systems) || !Array.isArray(factions)) return null;
  const held = new Map(factions.map((f) => [f, 0]));
  let contested = 0;
  for (const s of systems) {
    const live = s?.live;
    if (!live) continue;
    const occ = live.occupierFactionId;
    if (held.has(occ)) held.set(occ, held.get(occ) + 1);
    if (live.contested === "Contested") contested++;
  }
  return { held: factions.map((f) => ({ factionId: f, count: held.get(f) || 0 })), contested };
}

// The advantage feed sometimes carries pirate-faction rows alongside the two
// empires contesting the zone; the panel only wants the empires.
export function empireAdvantage(advantage, factions) {
  if (!Array.isArray(advantage) || !Array.isArray(factions)) return [];
  return advantage.filter((a) => factions.includes(a?.factionID));
}
