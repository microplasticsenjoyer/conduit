export function timeAgo(isoString) {
  if (!isoString) return null;
  const diffMs = Date.now() - new Date(isoString).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

// Full timestamp for ledger/audit rows, e.g. "Jun 11, 2026, 14:32".
// Use timeAgo for freshness stamps instead. Pass { tz: true } to append the
// viewer's timezone abbreviation (SrpTab uses this for kill timestamps).
export function fmtDate(ts, { tz = false } = {}) {
  if (!ts) return "—";
  return new Date(ts).toLocaleString("en-US", {
    year: "numeric", month: "short", day: "numeric",
    hour: "2-digit", minute: "2-digit", hour12: false,
    ...(tz ? { timeZoneName: "short" } : {}),
  });
}

// Compact ISK, e.g. 1.23B / 4.5k. Options:
//   zeroDash         — render exactly 0 as "—" (price tables that mean "none").
//   maxFractionDigits — decimals for sub-1000 values (default 0; appraiser
//                       price columns pass 2 to keep cheap-item precision).
// Byte sizes, in the binary units storage limits are quoted in (Supabase's free
// tier is "500 MB"). Frontend mirror of the copy in functions/api/admin/_usage.js
// — the same split as militias.js / _militias.js, so the Admin → Usage panel
// doesn't have to import a server module carrying retention tables it can't use.
export function fmtBytes(n) {
  if (n == null || !isFinite(Number(n))) return "—";
  const v = Number(n);
  const abs = Math.abs(v);
  if (abs >= 1024 ** 3) return `${(v / 1024 ** 3).toFixed(2)} GB`;
  if (abs >= 1024 ** 2) return `${(v / 1024 ** 2).toFixed(1)} MB`;
  if (abs >= 1024)      return `${(v / 1024).toFixed(0)} KB`;
  return `${Math.round(v)} B`;
}

export function fmtIsk(v, { zeroDash = false, maxFractionDigits = 0 } = {}) {
  if (v == null || !isFinite(Number(v))) return "—";
  const n = Number(v);
  if (zeroDash && n === 0) return "—";
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (abs >= 1e12) return sign + (abs / 1e12).toFixed(2) + "T";
  if (abs >= 1e9)  return sign + (abs / 1e9).toFixed(2)  + "B";
  if (abs >= 1e6)  return sign + (abs / 1e6).toFixed(2)  + "M";
  if (abs >= 1e3)  return sign + (abs / 1e3).toFixed(1)  + "k";
  return n.toLocaleString("en-US", { maximumFractionDigits: maxFractionDigits });
}
