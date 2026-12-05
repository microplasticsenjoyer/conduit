// Pure helpers for the SRP fleet-detail loss table: CSV export + the sort
// comparator. Kept React-free (no imports from .jsx) so they unit-test in Node
// without a DOM — same split as markdownTokens.js out of MarkdownText.jsx.

function csvEscape(v) {
  const s = v == null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const LOSS_CSV_HEADER = [
  "Character", "Main", "Ship", "Kill Time", "Loss Value", "Payment", "Status",
  "Decided By", "Decided At", "Paid At", "Notes", "zKill URL",
];

export function lossToCsvRow(l) {
  return [
    l.characterName ?? "",
    // Blank for a main or an unfiled pilot — accounting can pay the person.
    l.mainCharacterName ?? "",
    l.shipName ?? "",
    l.killTime ?? "",
    l.lossValue != null ? Math.round(Number(l.lossValue)) : "",
    l.status === "approved" && l.paymentAmount != null ? Math.round(Number(l.paymentAmount)) : "",
    l.status ?? "",
    l.decidedBy ?? "",
    l.decidedAt ?? "",
    l.paidAt ?? "",
    l.notes ?? "",
    l.zkillUrl ?? "",
  ];
}

// Build a CSV string (header + one row per loss) for accounting/export.
export function buildLossCsv(losses) {
  const rows = (losses ?? []).map(lossToCsvRow);
  return [LOSS_CSV_HEADER, ...rows]
    .map((r) => r.map(csvEscape).join(","))
    .join("\n");
}

// Case-insensitive substring match across the human-readable loss fields.
export function lossMatchesSearch(l, query) {
  const q = (query ?? "").trim().toLowerCase();
  if (!q) return true;
  return (
    (l.characterName ?? "").toLowerCase().includes(q) ||
    // A main's name also finds the losses their alts filed.
    (l.mainCharacterName ?? "").toLowerCase().includes(q) ||
    (l.shipName ?? "").toLowerCase().includes(q) ||
    (l.submittedByName ?? "").toLowerCase().includes(q) ||
    (l.notes ?? "").toLowerCase().includes(q)
  );
}

// Comparator for an explicit column sort. Keys: characterName / shipName
// (string), lossValue / paymentAmount (number), killTime / createdAt (date).
// dir is "asc" | "desc". Nullish values always sort last.
export function compareLosses(a, b, key, dir = "desc") {
  let av = a?.[key];
  let bv = b?.[key];
  if (av == null && bv == null) return 0;
  if (av == null) return 1;
  if (bv == null) return -1;
  if (key === "lossValue" || key === "paymentAmount") {
    av = Number(av); bv = Number(bv);
  } else {
    av = String(av).toLowerCase(); bv = String(bv).toLowerCase();
  }
  if (av < bv) return dir === "asc" ? -1 : 1;
  if (av > bv) return dir === "asc" ? 1 : -1;
  return 0;
}
