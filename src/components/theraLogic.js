// React-free logic for the Thera tab — the same split as srpLosses.js and
// markdownTokens.js, so filtering, sorting and rule description are testable in
// plain Node without mounting a component.

import { CLASS_ORDER, classShort } from "./whClasses.js";

export const HUBS = [
  { value: "thera", label: "Thera" },
  { value: "turnur", label: "Turnur" },
];

// Mirrors SHIP_SIZES in functions/api/thera/_match.js. Duplicated rather than
// imported because the frontend must not pull a functions/ module into its
// bundle; the server validates anyway, so a drift here degrades to a rejected
// save rather than a wrong alert.
export const SHIP_SIZES = ["frigate", "medium", "large", "xlarge"];

export const EFFECTS = [
  "Black Hole", "Cataclysmic Variable", "Magnetar",
  "Pulsar", "Red Giant", "Wolf-Rayet Star",
];

// The classes worth offering as a filter: wormhole space plus the three k-space
// bands a Thera exit can land in. Drifter systems and Pochven are omitted —
// neither has an EVE-Scout connection, so listing them would be noise.
export const CLASS_CHOICES = CLASS_ORDER
  .filter((k) => /^c[0-9]+$/.test(k) || k === "thera" || ["hs", "ls", "ns"].includes(k))
  .map((k) => ({ value: k, label: classShort(k) }));

export function emptyDraft() {
  return {
    id: null, label: "", hub: "",
    systems: [], classes: [], effects: [], statics: [], regions: [],
    minShipSize: "", enabled: true,
  };
}

// Sub-hour lifetimes read in minutes: "0h" is indistinguishable from unknown,
// and the difference between 50 minutes and 5 matters to someone deciding
// whether to fly it.
export function fmtHoursLeft(h) {
  if (h == null) return "—";
  if (h <= 0) return "expired";
  if (h < 1) return `${Math.round(h * 60)}m`;
  return h < 10 ? `${h.toFixed(1)}h` : `${Math.round(h)}h`;
}

export function filterSignatures(signatures, { q = "", hub = "" } = {}) {
  const needle = String(q).trim().toLowerCase();
  return signatures.filter((s) => {
    if (hub && s.hub !== hub) return false;
    if (!needle) return true;
    // One haystack over everything visible in the row, so typing "pulsar" or
    // "C-R00015" or "J1127" all narrow the table the way you'd expect.
    return [
      s.systemName, s.regionName, s.classKey, s.className, s.effect,
      s.whType, s.shipSize, s.hubSignature, s.signature,
      ...(s.staticClasses ?? []),
    ].some((v) => v && String(v).toLowerCase().includes(needle));
  });
}

const CLASS_RANK = Object.fromEntries(CLASS_ORDER.map((k, i) => [k, i]));

const rankOrNull = (size) => {
  const i = SHIP_SIZES.indexOf(size);
  return i === -1 ? null : i;
};

export function sortSignatures(signatures, { col = "hoursLeft", dir = "asc" } = {}) {
  const sign = dir === "desc" ? -1 : 1;
  return [...signatures].sort((a, b) => {
    let av = a[col];
    let bv = b[col];

    // Class sorts by depth into wormhole space, not alphabetically — C13 after
    // C6, k-space last, which is the order the legend uses. Both derived
    // columns normalize "not in the table" to null rather than to a sentinel
    // number or indexOf's -1, so the nulls-last rule below is what handles
    // them — otherwise an unknown size sorts *first*, ahead of every real one.
    if (col === "classKey") { av = CLASS_RANK[av] ?? null; bv = CLASS_RANK[bv] ?? null; }
    if (col === "shipSize") { av = rankOrNull(av); bv = rankOrNull(bv); }

    // Nulls sort last in both directions: a row we know nothing about is never
    // the most interesting thing on the page.
    if (av == null && bv == null) return 0;
    if (av == null) return 1;
    if (bv == null) return -1;

    if (typeof av === "number" && typeof bv === "number") return (av - bv) * sign;
    return String(av).localeCompare(String(bv)) * sign;
  });
}

export function summarize(signatures) {
  let thera = 0, turnur = 0, jspace = 0, kspace = 0;
  for (const s of signatures) {
    if (s.hub === "turnur") turnur++; else thera++;
    if (s.kspace) kspace++; else jspace++;
  }
  return { total: signatures.length, thera, turnur, jspace, kspace };
}

// A one-line human reading of what a rule matches, so the list is scannable
// without opening each editor. Mirrors the AND-across / OR-within semantics the
// server enforces, and says so in words rather than symbols.
export function ruleSummary(w) {
  const parts = [];
  if (w.hub) parts.push(w.hub === "turnur" ? "from Turnur" : "from Thera");
  if (w.systems?.length) parts.push(w.systems.join(" or "));
  if (w.classes?.length) parts.push(w.classes.map((c) => classShort(c)).join(" or "));
  if (w.effects?.length) parts.push(w.effects.join(" or "));
  if (w.statics?.length) parts.push(`static to ${w.statics.map((c) => classShort(c)).join(" or ")}`);
  if (w.regions?.length) parts.push(`in ${w.regions.join(" or ")}`);
  if (w.minShipSize) parts.push(`${w.minShipSize}+`);
  return parts.length ? parts.join(" · ") : "any new connection";
}
