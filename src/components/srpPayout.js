// SRP payout policy and the Ready-to-Pay rollup. React-free, Node-tested.

// Corp SRP payout policy: pay 70% of fitted loss value, capped at 200M per loss.
// Leaders can override both in the bulk-approve dialog for special fleets, and
// set any amount on a single approval — so to a pilot this is an estimate.
export const SRP_DEFAULT_PCT = 0.7;
export const SRP_PAYOUT_CAP = 200_000_000;

// The payout a loss gets at `pct`, capped at `cap` per loss. Used to prefill
// an approval, where an unknown value has to become *some* number to edit.
export function computePayout(lossValue, pct, cap) {
  const v = Math.max(0, Number(lossValue) || 0);
  const p = Math.max(0, Math.min(1, Number(pct) || 0));
  const c = cap == null || !isFinite(cap) ? Infinity : Math.max(0, Number(cap));
  return Math.round(Math.min(v * p, c));
}

// What a pilot can expect under the default policy, for the kill preview.
// Unknown is null, never 0: a kill with no fitted value has no estimate, and
// printing "0 ISK expected" would read as "this loss pays nothing".
export function expectedPayout(lossValue, { pct = SRP_DEFAULT_PCT, cap = SRP_PAYOUT_CAP } = {}) {
  if (lossValue == null || lossValue === "") return null;
  const v = Number(lossValue);
  if (!Number.isFinite(v) || v < 0) return null;
  return { amount: computePayout(v, pct, cap), capped: v * pct > cap };
}

// Ready-to-pay rollup: approved losses grouped by pilot, with paid state
// folded in. paid_at is stamped per loss when leadership presses "Paid".
// Paid vs unpaid totals are tracked separately so the headline "Amount" is the
// *outstanding* (still-owed) sum — a freshly-approved loss bundled in after an
// earlier payout shows as the new amount to send, not a confusing grand total.
// A pilot row counts as fully paid once every approved loss is. A loss with no
// positive payment is not something to pay and is left out.
export function groupReadyToPay(losses) {
  const m = new Map();
  for (const l of losses ?? []) {
    if (l.status !== "approved") continue;
    const amt = Number(l.paymentAmount ?? 0);
    if (!(amt > 0)) continue;
    const key = l.characterName ?? "Unknown";
    const cur = m.get(key) ?? {
      name: key, total: 0, count: 0,
      // Whose alt this pilot is, if anyone's — shown beside the name so the
      // payer knows who to send the ISK to.
      mainName: l.mainCharacterName ?? null,
      paidCount: 0, paidTotal: 0,
      unpaidCount: 0, unpaidTotal: 0,
      paidAt: null, paidBy: null,
      losses: [],
    };
    cur.total += amt;
    cur.count += 1;
    cur.losses.push(l);
    if (l.paidAt) {
      cur.paidCount += 1;
      cur.paidTotal += amt;
      if (!cur.paidAt || l.paidAt > cur.paidAt) {
        cur.paidAt = l.paidAt;
        cur.paidBy = l.paidBy ?? null;
      }
    } else {
      cur.unpaidCount += 1;
      cur.unpaidTotal += amt;
    }
    m.set(key, cur);
  }
  return [...m.values()]
    .map((p) => ({
      ...p,
      paid: p.count > 0 && p.paidCount === p.count,
      // Unpaid losses first within a pilot, then oldest-first — the order
      // leadership works through them.
      losses: [...p.losses].sort((a, b) =>
        (a.paidAt ? 1 : 0) - (b.paidAt ? 1 : 0) ||
        (a.createdAt ?? "").localeCompare(b.createdAt ?? "")
      ),
    }))
    // Biggest outstanding balance first; fully-paid pilots sink to the bottom.
    .sort((a, b) => (b.unpaidTotal - a.unpaidTotal) || (b.total - a.total));
}
