// The Jump Planner's hauling quote (0.119.0) — React-free and unit-tested.
//
// A courier reward for a jump-freighter run, built from the route the planner
// already worked out and a few rates the hauler sets:
//   fuel        the trip's isotopes at Jita sell (there and back, by default —
//               a courier JF usually flies home empty)
//   per jump    each cyno jump charged (a cyno alt's time, the hauler's)
//   per m³      the cargo's volume
//   collateral  a share of the collateral, for the risk of losing it
// then a minimum, then rounded UP to `roundTo`. Every line is shown, so the
// customer can see how the number was made.
//
// Fuel the page couldn't price is never folded in as zero: the quote is
// marked incomplete, its fuel line says "not priced", and the copied contract
// text says the reward leaves fuel out.

import { fmtInt, fmtLy } from "./jumpLogic.js";

/**
 * Is this a hull the quote is for? A courier run is a jump freighter's job —
 * a dreadnought or a carrier moving itself has nothing to quote, so the page
 * leaves the quote out and gives the map the room (0.119.0).
 */
export const canHaul = (hull) => hull?.group === "Jump Freighter";

export const DEFAULT_RATES = Object.freeze({
  perJump: 5_000_000,
  perM3: 300,
  collateralPct: 1,
  minimum: 25_000_000,
  roundTo: 1_000_000,
  fuel: true,
  back: true,
});

// Bounds a rate is clamped into — a typo of three extra zeros should give an
// absurd-looking quote, not an overflowing one.
const LIMITS = {
  perJump: [0, 10_000_000_000],
  perM3: [0, 1_000_000],
  collateralPct: [0, 100],
  minimum: [0, 1_000_000_000_000],
  roundTo: [0, 1_000_000_000],
};
export const MAX_VOLUME_M3 = 10_000_000;
export const MAX_COLLATERAL = 1_000_000_000_000_000;

const clamp = (v, [lo, hi]) => Math.max(lo, Math.min(hi, v));

/** Saved rates (or anything else) → a complete, clamped rate card. */
export function normalizeRates(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const out = {};
  for (const key of Object.keys(LIMITS)) {
    const n = Number(r[key]);
    out[key] = Number.isFinite(n) ? clamp(n, LIMITS[key]) : DEFAULT_RATES[key];
  }
  out.fuel = typeof r.fuel === "boolean" ? r.fuel : DEFAULT_RATES.fuel;
  out.back = typeof r.back === "boolean" ? r.back : DEFAULT_RATES.back;
  return out;
}

const SUFFIX = { k: 1e3, m: 1e6, mil: 1e6, b: 1e9, bil: 1e9, t: 1e12 };

/**
 * ISK as people type it: "2b", "2.5 bil", "500m", "750k", "1,250,000",
 * "1 250 000". → a non-negative number, or null for anything else (an empty
 * box is null too, never 0).
 */
export function parseIsk(text) {
  const s = String(text ?? "").trim().toLowerCase().replace(/isk$/, "").trim();
  if (!s) return null;
  const m = /^([0-9][0-9,_ ]*(?:\.[0-9]+)?|\.[0-9]+)\s*(k|m|mil|b|bil|t)?$/.exec(s);
  if (!m) return null;
  const n = Number(m[1].replace(/[,_ ]/g, ""));
  if (!Number.isFinite(n)) return null;
  const v = n * (m[2] ? SUFFIX[m[2]] : 1);
  return Number.isFinite(v) && v >= 0 ? v : null;
}

/** m³ as typed: a plain number, commas and spaces allowed, "k" for thousands. */
export function parseVolume(text) {
  const s = String(text ?? "").trim().toLowerCase().replace(/m3$|m³$/, "").trim();
  if (!s) return null;
  const m = /^([0-9][0-9,_ ]*(?:\.[0-9]+)?)\s*(k)?$/.exec(s);
  if (!m) return null;
  const v = Number(m[1].replace(/[,_ ]/g, "")) * (m[2] ? 1e3 : 1);
  return Number.isFinite(v) && v >= 0 ? Math.min(v, MAX_VOLUME_M3) : null;
}

/**
 * The quote.
 * input: { volume (m³ | null), collateral (ISK | null), rates, out: totals,
 *          back: totals | null }
 * → { lines: [{ key, label, detail, amount (null = not priced / not given) }],
 *     subtotal, minimumApplied, reward, perM3, incomplete, missing, ready,
 *     backMissing, chargedJumps, fuelCost, take, takePerJump }
 * An empty or unreadable box is null, never 0: when a rate needs the cargo or
 * the collateral and the box doesn't give it, `missing` names it, `ready` is
 * false and there is NO reward — a quote that silently dropped the
 * collateral share is a number someone would contract at. A collateral of
 * none is a typed 0.
 * `take` is what the hauler keeps: the reward less the fuel they burn on the
 * ways charged for — whether or not fuel is on the bill, since they pay for
 * it either way. Null when that fuel can't be priced, never the whole reward.
 */
export function quoteHaul({ volume, collateral, rates, out, back }) {
  const r = normalizeRates(rates);
  const vol = volume == null || !Number.isFinite(volume) ? null : Math.max(0, volume);
  const coll = collateral == null || !Number.isFinite(collateral) ? null : Math.min(Math.max(0, collateral), MAX_COLLATERAL);
  const missing = [];
  if (r.perM3 > 0 && vol == null) missing.push("cargo");
  if (r.collateralPct > 0 && coll == null) missing.push("collateral");
  const ways = r.back && back ? [out, back] : [out];
  const backMissing = r.back && !back;
  const lines = [];

  if (r.fuel) {
    const isk = ways.every((w) => w.isk != null) ? ways.reduce((s, w) => s + w.isk, 0) : null;
    const units = ways.reduce((s, w) => s + w.fuel, 0);
    lines.push({
      key: "fuel",
      label: ways.length > 1 ? "Fuel, there and back" : "Fuel",
      detail: `${fmtInt(units)} isotopes at Jita sell`,
      amount: isk,
    });
  }
  const jumps = ways.reduce((s, w) => s + w.jumps, 0);
  if (r.perJump > 0) {
    lines.push({ key: "jumps", label: ways.length > 1 ? "Jumps, there and back" : "Jumps", detail: `${jumps} × ${fmtIsk(r.perJump)}`, amount: jumps * r.perJump });
  }
  if (r.perM3 > 0) {
    lines.push({
      key: "volume",
      label: "Volume",
      detail: vol == null ? `enter the cargo · ${fmtInt(r.perM3)} ISK per m³` : `${fmtInt(vol)} m³ × ${fmtInt(r.perM3)} ISK`,
      amount: vol == null ? null : vol * r.perM3,
    });
  }
  if (r.collateralPct > 0) {
    lines.push({
      key: "collateral",
      label: "Collateral",
      detail: coll == null ? `enter the collateral · ${trimPct(r.collateralPct)}% of it` : `${trimPct(r.collateralPct)}% of ${fmtIsk(coll)}`,
      amount: coll == null ? null : (coll * r.collateralPct) / 100,
    });
  }

  const subtotal = lines.reduce((s, l) => s + (l.amount ?? 0), 0);
  // Fuel that couldn't be priced: the reward is shown, said to leave it out.
  const incomplete = lines.some((l) => l.key === "fuel" && l.amount == null);
  const ready = missing.length === 0;
  const minimumApplied = ready && r.minimum > 0 && subtotal < r.minimum;
  const floor = Math.max(subtotal, r.minimum);
  const reward = !ready ? null : r.roundTo > 0 ? Math.ceil(floor / r.roundTo - 1e-9) * r.roundTo : Math.ceil(floor);
  const fuelCost = ways.every((w) => w.isk != null) ? ways.reduce((s, w) => s + w.isk, 0) : null;
  const take = fuelCost == null || reward == null ? null : reward - fuelCost;
  return {
    lines,
    subtotal,
    minimumApplied,
    reward,
    perM3: reward != null && vol > 0 ? reward / vol : null,
    incomplete,
    missing,
    ready,
    backMissing,
    chargedJumps: jumps,
    fuelCost,
    take,
    takePerJump: take != null && jumps > 0 ? take / jumps : null,
    rates: r,
  };
}

const trimPct = (p) => (Number.isInteger(p) ? String(p) : p.toFixed(2).replace(/0+$/, "").replace(/\.$/, ""));

/** ISK, compact: 1.25B, 340M, 12.5k — the quote's own, so it never rounds a reward. */
export function fmtIsk(n) {
  if (n == null || !Number.isFinite(n)) return "—";
  const a = Math.abs(n);
  const f = (v, s) => `${Number(v.toFixed(2))}${s}`;
  if (a >= 1e12) return f(n / 1e12, "T");
  if (a >= 1e9) return f(n / 1e9, "B");
  if (a >= 1e6) return f(n / 1e6, "M");
  if (a >= 1e3) return f(n / 1e3, "k");
  return String(Math.round(n));
}

/**
 * The courier contract's details, to paste into EVE's contract window (and
 * Discord). The reward is the full number — EVE's field wants digits.
 */
export function contractText({ fromName, toName, hull, out, quote, volume, collateral }) {
  if (!quote) return "";
  const route = `${out.jumps} jump${out.jumps === 1 ? "" : "s"}${out.gates ? `, then ${out.gates} gate${out.gates === 1 ? "" : "s"}` : ""}, ${fmtLy(out.ly)} LY`;
  const lines = [
    `Courier: ${fromName} → ${toName}`,
    `Reward: ${quote.reward == null ? "—" : `${fmtInt(quote.reward)} ISK`}${quote.incomplete ? " (fuel not priced — not included)" : ""}`,
    `Collateral: ${collateral != null ? `${fmtInt(collateral)} ISK` : "—"}`,
    `Volume: ${volume != null ? `${fmtInt(volume)} m³` : "—"}`,
    `Route: ${hull?.name ?? "jump freighter"} · ${route}`,
  ];
  return lines.join("\n");
}
