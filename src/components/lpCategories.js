// EVE category_id → friendly label for filter chips. Names follow the SDE's
// categories; a category not listed here falls back to "Other", never a raw id
// (0.175.1 — Orbitals, Special Edition Assets, Fighters and SKINs read "Cat 46").
export const CATEGORY_LABELS = {
  4: "Materials", 5: "Accessories",
  6: "Ships", 7: "Modules", 8: "Charges", 9: "Blueprints",
  16: "Skills", 17: "Commodities", 18: "Drones", 20: "Implants",
  22: "Deployables", 23: "Starbases", 24: "Reactions", 25: "Asteroids",
  30: "Apparel", 32: "Subsystems", 34: "Ancient Relics", 35: "Decryptors",
  39: "Infrastructure Upgrades", 40: "Sovereignty Structures",
  41: "Planetary Interaction", 42: "Planetary Resources", 43: "Planetary Commodities",
  46: "Orbitals", 63: "Special Edition Assets", 65: "Structures", 66: "Structure Modules",
  87: "Fighters", 91: "SKINs",
};
export const categoryLabel = (id) => CATEGORY_LABELS[id] ?? "Other";
