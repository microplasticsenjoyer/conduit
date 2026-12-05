// Pure helpers for the Appraise result. React-free, tested in Node.

/**
 * Where an appraisal's value sits: the `top` biggest lines by sell total, plus
 * everything else as "other".
 *
 * An item with no sell price — null, or the 0 that means "no sell orders" — is
 * UNPRICED, never free: it is left out of the bar and counted in `unpriced`,
 * so the caller can say "N items have no sell orders and aren't shown" rather
 * than drawing them as a sliver of nothing.
 *
 * Returns null when there is nothing to compare: fewer than two priced lines.
 * Shares are of the PRICED total and sum to 1.
 */
export function valueShares(items, { top = 5 } = {}) {
  if (!Array.isArray(items)) return null;
  const priced = [];
  let unpriced = 0;
  for (const it of items) {
    const v = Number(it?.sellTotal);
    if (Number.isFinite(v) && v > 0) priced.push({ name: it.name ?? "—", typeID: it.typeID ?? null, value: v });
    else unpriced += 1;
  }
  if (priced.length < 2) return null;
  priced.sort((a, b) => b.value - a.value || String(a.name).localeCompare(String(b.name)));
  const total = priced.reduce((s, p) => s + p.value, 0);
  const head = priced.slice(0, Math.max(1, top));
  const rest = priced.slice(head.length);
  const restValue = rest.reduce((s, p) => s + p.value, 0);
  return {
    total,
    segments: head.map((p) => ({ ...p, share: p.value / total })),
    other: rest.length ? { count: rest.length, value: restValue, share: restValue / total } : null,
    unpriced,
  };
}

/** "42%" — but "<1%" for a real sliver, so a present item never reads as 0%. */
export function fmtShare(share) {
  if (share == null || !Number.isFinite(share)) return "—";
  const pct = share * 100;
  if (pct > 0 && pct < 1) return "<1%";
  return `${Math.round(pct)}%`;
}
