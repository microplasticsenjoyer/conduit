// React-free helpers for the PvP Discovery tab's two-phase scan.
//
// /api/pvp/nearby is fetched twice: `enrich=0` returns the table (BFS + ESI
// heatmap + FW badges + cached zKill rows, no upstream calls) and `enrich=1`
// returns just the zKill summaries once the fan-out finishes. This module owns
// the merge, so it can be tested in plain Node.

// Fold phase two's summaries into the rows phase one drew.
//
// Returns a NEW object (React re-renders on identity), but reuses the row
// objects that didn't change. A row with no summary in the response keeps
// whatever phase one gave it — that's a still-fresh cached row, not a miss, so
// overwriting it with null would blank data we already had.
export function mergeRecent(prev, enriched) {
  if (!prev?.systems) return prev;
  const recent = enriched?.recent || {};
  return {
    ...prev,
    // Numeric ids index fine into a JSON object's string keys.
    systems: prev.systems.map((s) => (recent[s.id] ? { ...s, recent: recent[s.id] } : s)),
    partial: Boolean(enriched?.partial),
    generatedAt: enriched?.generatedAt ?? prev.generatedAt,
  };
}

// The systems whose zKill columns are still being fetched, for the shimmer
// placeholders. Empty unless phase two is actually in flight — a finished scan
// showing "—" means no data, and it must not look like it's still loading.
export function pendingSet(data, enriching) {
  return new Set(enriching ? data?.enrichIds || [] : []);
}
