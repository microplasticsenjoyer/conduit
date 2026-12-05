// Date maths for SRP fleets: what a fleet's date means, and the window the
// "file from my recent losses" picker asks for (React-free, unit-tested — see
// CONTRIBUTING.md "Writing tests").
//
// A fleet is one of two shapes, and `coversMonth` says which:
//   • an OP    — the date is a moment, the night it ran;
//   • a MONTH  — the date is 00:00 UTC on the 1st and stands for the whole
//                calendar month. The corp files general SRP this way, so its
//                date used to be a timestamp nobody meant literally.
// The server mirrors this month maths in functions/api/srp/_period.js, which
// is where a fleet's stored date is normalized.
//
// The picker window starts at the EARLIEST of the fleet's month start, two
// days before an op fleet's date, and a flat two weeks back from now — the
// month covers the monthly entry, the two-day slack covers a specialised fleet
// created after the fact, and the two weeks are the floor.
//
// That floor is the whole point of `now`: anchoring purely on the fleet date
// meant a fleet created at the turn of a month (September's entry, dated
// Aug 31) asked for losses since Aug 30 and listed nothing, while re-opening
// an older fleet showed plenty — its month start is far enough back that the
// window swept everything since. The picker offers what a pilot could
// plausibly still be filing, which is never less than the last two weeks.

const DAY_MS = 24 * 60 * 60 * 1000;
export const FLEET_SLACK_MS = 2 * DAY_MS;
export const MIN_LOOKBACK_MS = 14 * DAY_MS;

/** UTC start of the month a timestamp falls in, as ms. */
export function monthStartMs(ts) {
  const d = new Date(ts);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
}

/** UTC start of the month AFTER the one `ts` falls in (exclusive month end). */
export function monthEndMs(ts) {
  const d = new Date(ts);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
}

/** The `YYYY-MM` an `<input type="month">` wants for a timestamp — also what
 *  SrpTab's existing `fmtMonth` formats, so a month fleet's period is written
 *  ("September 2026") by the same helper as the Monthly Roundup's headings. */
export function monthInputValue(ts) {
  const t = Date.parse(ts);
  if (!Number.isFinite(t)) return "";
  return new Date(t).toISOString().slice(0, 7);
}

/**
 * ISO `since` for the picker query — never later than two weeks before `now`,
 * which is also the whole window when the fleet has no date. A month fleet
 * starts exactly at its month start: its period has a real boundary, so the
 * op-fleet slack would only reach pointlessly into the previous month.
 */
export function pickerSince(fleetDate, now = Date.now(), { coversMonth = false } = {}) {
  const floor = now - MIN_LOOKBACK_MS;
  const t = fleetDate ? Date.parse(fleetDate) : NaN;
  if (!Number.isFinite(t)) return new Date(floor).toISOString();
  const anchor = coversMonth
    ? monthStartMs(t)
    : Math.min(monthStartMs(t), t - FLEET_SLACK_MS);
  return new Date(Math.min(anchor, floor)).toISOString();
}

/**
 * The losses the picker actually offers: those not already filed for SRP.
 * `claimed` is set by /api/srp/mylosses for any non-rejected claim in any
 * fleet, so a rejected one stays offered — it is legitimately re-filable.
 * Filing a loss drops it from the list rather than greying it out: the list is
 * "what you can still claim", and a row you cannot click is only noise.
 */
export function filableLosses(rows) {
  return (rows ?? []).filter((l) => !l?.claimed);
}

/**
 * Should the submit form warn that this kill looks filed against the wrong
 * fleet?
 *
 * For a month fleet the answer is exact: inside its calendar month or not.
 * For an op fleet it's a judgement call — a kill in the same month never
 * warns (a one-night fleet still commonly collects that month's stragglers),
 * and outside it, more than `gapMs` away does.
 */
export function killOffFleet(killTime, fleetDate, { gapMs = 48 * 60 * 60 * 1000, coversMonth = false } = {}) {
  const k = Date.parse(killTime);
  const f = Date.parse(fleetDate);
  if (!Number.isFinite(k) || !Number.isFinite(f)) return false;
  if (coversMonth) return k < monthStartMs(f) || k >= monthEndMs(f);
  if (monthStartMs(k) === monthStartMs(f)) return false;
  return Math.abs(k - f) > gapMs;
}

/**
 * The kill ID in whatever was pasted into the zKillboard URL field, or null —
 * the client mirror of `parseKillId` in functions/api/srp/_kill.js, so the
 * preview fires for exactly what the submit will accept.
 */
export function killIdFromInput(text) {
  const m = String(text ?? "").trim().match(/\/kill\/(\d+)/i);
  if (!m) return null;
  const id = Number(m[1]);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * The preview for a kill the recent-losses picker already holds, or null.
 * Those rows come from our own killmail store — the same source the submit's
 * fast path reads — so their fitted value is the one that will be stored, and
 * asking the server again would only repeat it.
 */
export function previewFromPicker(rows, killId) {
  const row = (rows ?? []).find((l) => Number(l?.killId) === Number(killId));
  if (!row) return null;
  return {
    killId: Number(row.killId),
    shipName: row.shipName ?? null,
    lossValue: row.fittedValue ?? null,
    killTime: row.killTime ?? null,
  };
}
