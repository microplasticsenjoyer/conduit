// Admin → Outflow, React-free half. Sort/filter/label/CSV, unit-tested in plain
// Node — the srpLosses.js / doctrineLogic.js split.

/** The chips shown under each flagged event, most alarming first. */
const REASON_ORDER = [
  "roles granted", "can take corp property", "withdrawal", "unexplained",
  "outside pilot", "blueprint original", "top 5% outflow", "top 20% outflow",
  "no reason given", "withdrawals in 24h", "corp paid out", "attributed", "value out",
];

export function sortReasons(reasons) {
  const rank = (r) => {
    const i = REASON_ORDER.findIndex((p) => String(r).includes(p));
    return i === -1 ? REASON_ORDER.length : i;
  };
  return [...(reasons ?? [])].sort((a, b) => rank(a) - rank(b));
}

/** A reason chip's tone. Only the genuinely alarming ones get the danger tone. */
export function reasonTone(reason) {
  const r = String(reason ?? "");
  if (r.includes("roles granted") || r.includes("can take corp property")) return "bad";
  if (r.includes("unexplained") || r.includes("outside pilot") || r.includes("blueprint original")) return "bad";
  if (r.includes("attributed")) return "info";
  if (r.startsWith("on a finished contract") || r.startsWith("sold on the market")) return "ok";
  return "warn";
}

/** Human label for a timeline row's action. */
export function eventTitle(e, typeNames = {}) {
  if (e?.type === "journal") return String(e.title ?? "").replace(/_/g, " ");
  if (e?.type === "roles") return "Role granted";
  if (e?.type === "movement") {
    const name = typeNames[e.typeId] ?? `Type ${e.typeId}`;
    const qty = Number(e.quantity) || 0;
    const verb = e.title === "reduced" ? "Stack reduced" : e.title === "moved" ? "Moved" : "Removed";
    return qty > 1 ? `${verb}: ${qty.toLocaleString()} x ${name}` : `${verb}: ${name}`;
  }
  return String(e?.title ?? "");
}

/** The seven corp hangar divisions, for labelling a location flag. */
export function divisionLabel(flag) {
  const m = /^CorpSAG(\d)$/.exec(String(flag ?? ""));
  if (m) return `Division ${m[1]}`;
  if (flag === "CorpDeliveries") return "Deliveries";
  return flag ?? "";
}

/** Filter the timeline by feed type and by member. */
export function filterTimeline(events, { type = "all", characterId = null } = {}) {
  return (events ?? []).filter((e) => {
    if (type !== "all" && e.type !== type) return false;
    if (characterId != null && Number(e.characterId) !== Number(characterId)) return false;
    return true;
  });
}

/** Sort the per-member rollup. */
export function sortMembers(rows, key, dir = "desc") {
  const val = (r) => {
    switch (key) {
      case "isk": return Number(r.iskOut) || 0;
      case "items": return Number(r.itemValueOut) || 0;
      case "roles": return Number(r.roleGrants) || 0;
      case "events": return Number(r.events) || 0;
      default: return (Number(r.iskOut) || 0) + (Number(r.itemValueOut) || 0);
    }
  };
  const sign = dir === "asc" ? 1 : -1;
  return [...(rows ?? [])].sort((a, b) => (val(a) - val(b)) * sign);
}

function csvCell(v) {
  const s = v == null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV of the ranked timeline, for someone who wants it in a spreadsheet. */
export function buildTimelineCsv(events, names = {}, typeNames = {}) {
  const head = ["when", "who", "feed", "what", "amount", "detail", "flags", "rank"];
  const rows = (events ?? []).map((e) => [
    e.at ?? "",
    e.characterId ? (names[e.characterId] ?? e.characterId) : "",
    e.type,
    eventTitle(e, typeNames),
    e.amount == null ? "" : e.amount,
    e.detail ?? "",
    (e.reasons ?? []).join("; "),
    e.rank,
  ]);
  return [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\n");
}

/**
 * The empty-state sentence.
 *
 * "Nothing happened" and "this feed cannot see anything" look identical in an
 * empty table and mean completely different things, so they must never share a
 * message. The container-log case in particular is a to-do for leadership, not
 * a clean bill of health.
 */
export function emptyStateFor({ configured, capabilities = [], feeds = {} }) {
  if (!configured) {
    return "The background corp sync has never been set up. Admin -> Members -> Enable, with a Director character.";
  }
  if (!capabilities.length) {
    return "The stored Director grant covers none of these feeds. Re-authorize from Admin -> Members to enable them.";
  }
  if (feeds.containersPresent === false) {
    return "No audit containers found. Place Audit Log Secure Containers in the corp hangar to get per-pilot attribution for who moved what — without them, hangar movements are recorded but not attributed.";
  }
  if (!feeds.journalAt && !feeds.assetsAt) {
    return "Waiting for the first ingest. The job runs within the hour.";
  }
  return "Nothing needs review in this window.";
}

/** Has the asset snapshot only just started? Then there is nothing to diff yet. */
export function isBaseline(feeds) {
  return !!feeds?.assetsAt && !feeds?.assetItemCount;
}
