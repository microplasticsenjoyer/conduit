// The Build Calculator's math (0.152.0), React-free so it is tested in Node
// (buildCalcLogic.test.js). BuildCalculator.jsx draws what computeBuild returns.
//
// The server (functions/api/build) gathers a recipe and Jita prices; the
// browser reads CCP's adjusted prices and the cost index from ESI (withEsi,
// below); everything a member chooses —
// runs, ME, structure, rig, fees, how they buy and sell — is applied here.
//
// DATA RULES (CONTRIBUTING.md "Unknown is null, never 0"):
//   - A material with no Jita price makes the material cost, the total cost
//     and the profit NULL. Counting it as free would make every build look
//     profitable — the one lie a profit calculator must not tell.
//   - A product with no price makes revenue and profit null.
//   - The job installation cost needs the system's cost index AND a price for
//     every material's EIV share — CCP's adjusted price, else ESI's average
//     price, else the Jita sell (0.152.1; such a cost is labeled an estimate).
//     Formerly it needed an adjusted
//     price for every material. Without either it is null, left out of the
//     total, and the page says so next to the profit (industry/_build.js's
//     precedent: no fee without an index, and no substitute index either).

/** CCP's SCC surcharge on every industry job, % of the estimated item value. */
export const SCC_SURCHARGE_PCT = 4;
/** NPC stations' facility tax, %. Player structures set their own. */
export const NPC_FACILITY_TAX_PCT = 0.25;

/**
 * Where the job runs. `materialPct` is the structure's own material reduction,
 * `jobCostPct` its reduction of the system cost (the structure role bonus).
 * Engineering Complexes: 1% materials; 3/4/5% job cost (Raitaru/Azbel/Sotiyo).
 */
export const STRUCTURES = [
  { value: "station", label: "NPC station", materialPct: 0, jobCostPct: 0 },
  { value: "raitaru", label: "Raitaru", materialPct: 1, jobCostPct: 3 },
  { value: "azbel", label: "Azbel", materialPct: 1, jobCostPct: 4 },
  { value: "sotiyo", label: "Sotiyo", materialPct: 1, jobCostPct: 5 },
];

/** Manufacturing material rigs, base bonus % before the security multiplier. */
export const RIGS = [
  { value: "none", label: "No rig", materialPct: 0 },
  { value: "t1", label: "T1 ME rig", materialPct: 2 },
  { value: "t2", label: "T2 ME rig", materialPct: 2.4 },
];

export const DEFAULTS = {
  runs: 1, me: 0, structure: "station", rig: "none",
  facilityTaxPct: NPC_FACILITY_TAX_PCT, sccPct: SCC_SURCHARGE_PCT,
  buyFrom: "sell", sellTo: "sell",
  salesTaxPct: 4.5, brokerFeePct: 2.5,
  // The ME of the blueprints behind components built yourself (0.180.0). 0 —
  // like the main ME — so an unresearched guess never flatters the cost.
  componentMe: 0,
};

export const MAX_RUNS = 100000;

/**
 * How the product is sold (0.181.0 adds "contract"): a sell order pays broker
 * fee + sales tax, selling into buy orders pays sales tax only, and an item
 * exchange contract pays neither — how capitals change hands, since they can't
 * be sold in high-sec. A contract is priced like a sell order (Jita sell, else
 * the reference below).
 */
export const SELL_TO = ["sell", "buy", "contract"];

/**
 * The fee share of a sale, as a fraction: broker fee (sell order only) plus
 * sales tax (sell order and buy orders). A contract pays neither.
 */
export function saleFeeShare(inputs) {
  if (inputs?.sellTo === "contract") return 0;
  const tax = (num(inputs?.salesTaxPct) ?? 0) / 100;
  const broker = inputs?.sellTo === "buy" ? 0 : (num(inputs?.brokerFeePct) ?? 0) / 100;
  return broker + tax;
}

/**
 * The per-unit price the product is valued at, and where it came from
 * (0.181.0). In order:
 *   1. "ask"     — the member's own asking price, typed in;
 *   2. "jita"    — the Jita sell (or buy, when selling into buy orders);
 *   3. "average" — CCP's EVE-wide average price (ESI /markets/prices/), a
 *                  reference for what has no Jita market, such as capitals:
 *                  built from real trades in every region, hull only (a
 *                  killmail's value also counts the fit and the cargo).
 * Selling into buy orders never falls back to the average: that is an order
 * someone must have placed, and an average is not one. None → null.
 */
export function salePrice(product, inputs, askPrice = null) {
  const ask = num(askPrice);
  if (ask !== null && ask > 0) return { price: ask, source: "ask" };
  const jita = num(product?.[inputs?.sellTo === "buy" ? "buy" : "sell"]);
  if (jita !== null && jita > 0) return { price: jita, source: "jita" };
  const avg = num(product?.average);
  if (inputs?.sellTo !== "buy" && avg !== null && avg > 0) return { price: avg, source: "average" };
  return { price: null, source: null };
}

/**
 * The per-unit sale price that covers the total cost after the sale's fees —
 * what a seller must ask to not lose ISK. Null when the cost is unknown, or
 * the fees take the whole sale.
 */
export function breakEvenPrice(totalCost, units, inputs) {
  const cost = num(totalCost);
  const n = num(units);
  const keep = 1 - saleFeeShare(inputs);
  if (cost === null || n === null || n <= 0 || keep <= 0) return null;
  return cost / (n * keep);
}

/**
 * A typed ISK amount → a number, or null. Takes "2.5b", "2,450m", "900k",
 * "2 450 000 000" and plain numbers; anything else (or ≤ 0) is null. A comma
 * is read only as a thousands separator (groups of three): a decimal comma
 * such as "2,5b" is refused, never read as 25b.
 */
export function parseIskInput(raw) {
  let s = String(raw ?? "").trim().toLowerCase().replace(/[\s_]/g, "").replace(/isk$/, "");
  if (s.includes(",")) {
    if (!/^\d{1,3}(,\d{3})+(\.\d+)?[kmbt]?$/.test(s)) return null;
    s = s.replace(/,/g, "");
  }
  const m = /^(\d+(?:\.\d+)?|\.\d+)([kmbt]?)$/.exec(s);
  if (!m) return null;
  const mult = { "": 1, k: 1e3, m: 1e6, b: 1e9, t: 1e12 }[m[2]];
  const n = Number(m[1]) * mult;
  return Number.isFinite(n) && n > 0 ? n : null;
}

const num = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const clamp = (v, lo, hi, fallback) => {
  const n = num(v);
  return n === null ? fallback : Math.min(Math.max(n, lo), hi);
};

/**
 * A rig's bonus is multiplied by where the structure is: high-sec ×1, low-sec
 * ×1.9, null-sec and wormholes ×2.1. Security is rounded to one decimal the
 * way EVE shows it (0.45 is high-sec). Unknown security is treated as high —
 * the smallest bonus, so an unknown never flatters the cost.
 */
export function rigSecurityMultiplier(security) {
  const s = num(security);
  if (s === null) return 1;
  const shown = Math.round(s * 10) / 10;
  if (shown >= 0.5) return 1;
  if (shown > 0) return 1.9;
  return 2.1;
}

/** The structure's and rig's material bonuses, as two percentages. */
export function materialBonuses({ structure, rig, security }) {
  const st = STRUCTURES.find((s) => s.value === structure) ?? STRUCTURES[0];
  // An NPC station cannot fit a rig: whatever the rig select says, it is 0.
  const rg = st.value === "station" ? RIGS[0] : (RIGS.find((r) => r.value === rig) ?? RIGS[0]);
  return {
    structurePct: st.materialPct,
    rigPct: rg.materialPct * rigSecurityMultiplier(security),
    jobCostPct: st.jobCostPct,
  };
}

/**
 * EVE's material formula for one material over a job:
 *   max(runs, ceil(round(base × runs × (1 − ME) × (1 − structure) × (1 − rig), 2)))
 * The round-to-2 before the ceil is EVE's own (it stops 99.0000001 becoming
 * 100), and the floor of one unit per run is why a 1-unit material never
 * shrinks — the trap that understates cost on the cheapest-looking builds.
 */
export function materialQuantity(baseQuantity, runs, { me = 0, structurePct = 0, rigPct = 0 } = {}) {
  const base = num(baseQuantity);
  const n = num(runs);
  if (base === null || base <= 0 || n === null || n <= 0) return 0;
  const m = (1 - clamp(me, 0, 10, 0) / 100) * (1 - (num(structurePct) ?? 0) / 100) * (1 - (num(rigPct) ?? 0) / 100);
  const raw = Math.round(base * n * m * 100) / 100;
  return Math.max(n, Math.ceil(raw));
}

/**
 * The job installation cost, or null when it cannot be known.
 *
 *   EIV          = Σ base quantity (at ME0) × runs × adjusted price
 *   system cost  = EIV × cost index × (1 − structure role bonus)
 *   facility tax = EIV × facility tax rate
 *   SCC          = EIV × SCC surcharge rate
 *
 * EIV is CCP's estimated item value: ME, structures and rigs do NOT reduce it.
 *
 * ESI publishes no adjusted price for some materials — faction parts such as
 * Sansha NET Resonator (0.152.1, a Phantasm in Huola). Refusing the whole job
 * cost for one of them hid a figure that is mostly known, so such a material is
 * priced, in order, at ESI's average price, then the Jita sell price, and the
 * result is returned with `estimated` naming each one (the page says so). A
 * material with none of the three still makes the job cost null.
 */
export function jobInstallCost({ materials, runs, costIndex, jobCostPct = 0, facilityTaxPct = 0, sccPct = SCC_SURCHARGE_PCT }) {
  const idx = num(costIndex);
  if (idx === null || idx < 0) return null;
  const n = num(runs);
  if (n === null || n <= 0) return null;
  let eiv = 0;
  const estimated = [];
  for (const m of materials ?? []) {
    const { price, source } = eivPrice(m);
    if (price === null) return null; // one unknown and the EIV is unknown
    if (source !== "adjusted") estimated.push({ typeId: m?.typeId, name: m?.name ?? null, source });
    eiv += (num(m?.quantity) ?? 0) * n * price;
  }
  const systemCost = eiv * idx * (1 - (num(jobCostPct) ?? 0) / 100);
  const facilityTax = eiv * (num(facilityTaxPct) ?? 0) / 100;
  const scc = eiv * (num(sccPct) ?? 0) / 100;
  return { eiv, systemCost, facilityTax, scc, total: systemCost + facilityTax + scc, estimated };
}

/** One material's EIV unit price and where it came from, or { price: null }. */
export function eivPrice(m) {
  for (const [key, source] of [["adjusted", "adjusted"], ["average", "average"], ["sell", "jita"]]) {
    const v = num(m?.[key]);
    if (v !== null && v > 0) return { price: v, source };
  }
  return { price: null, source: null };
}

// ── ESI's two whole-universe tables ──────────────────────────────────────────
// Read by the BROWSER, not the Worker (0.152.0 review): /markets/prices/ and
// /industry/systems/ are ~1 MB and ~2 MB of JSON, and parsing either in a
// Worker on a cold isolate is past the free plan's CPU budget.

/**
 * ESI's /markets/prices/ payload → { [typeId]: { adjusted, average } }. A
 * missing or non-positive price is null, not 0 — an EIV built on it is then
 * "not known", never "free". A type with neither is absent.
 */
export function adjustedPriceMap(payload) {
  const out = {};
  const pos = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  for (const row of Array.isArray(payload) ? payload : []) {
    const id = Number(row?.type_id);
    if (!Number.isInteger(id)) continue;
    const adjusted = pos(row?.adjusted_price);
    const average = pos(row?.average_price);
    if (adjusted !== null || average !== null) out[id] = { adjusted, average };
  }
  return out;
}

/**
 * ESI's /industry/systems/ payload → { [systemId]: manufacturing index }.
 * A system with no manufacturing entry is absent, never 0: an index of zero
 * would be a free job, and "we could not read it" is not that. A real 0 is kept.
 */
export function manufacturingIndices(payload) {
  const out = {};
  for (const sys of Array.isArray(payload) ? payload : []) {
    const id = Number(sys?.solar_system_id);
    if (!Number.isInteger(id)) continue;
    const mfg = (sys?.cost_indices ?? []).find((i) => i?.activity === "manufacturing");
    const idx = Number(mfg?.cost_index);
    if (mfg && Number.isFinite(idx) && idx >= 0) out[id] = idx;
  }
  return out;
}

/**
 * /api/build's payload with ESI's two tables folded in. `adjusted` / `indices`
 * are the maps above, or null when that table could not be read; either null
 * leaves the job cost out (and buildNotes says which).
 */
export function withEsi(data, { adjusted = null, indices = null } = {}) {
  if (!data) return data;
  const prices = (id) => ({
    adjusted: adjusted?.[id]?.adjusted ?? null,
    average: adjusted?.[id]?.average ?? null,
  });
  const idx = data.system && indices && Number.isFinite(indices[data.system.id]) ? indices[data.system.id] : null;
  const components = {};
  for (const [id, c] of Object.entries(data.components ?? {})) {
    components[id] = { ...c, materials: (c?.materials ?? []).map((m) => ({ ...m, ...prices(m.typeId) })) };
  }
  return {
    ...data,
    components,
    product: data.product ? { ...data.product, ...prices(data.product.typeId) } : data.product,
    materials: (data.materials ?? []).map((m) => ({ ...m, ...prices(m.typeId) })),
    adjustedAvailable: !!adjusted,
    indicesAvailable: !!indices,
    system: data.system ? { ...data.system, costIndex: idx } : null,
  };
}

/** Normalizes the form's inputs, clamping each into a range EVE allows. */
export function normalizeInputs(raw = {}) {
  return {
    runs: Math.round(clamp(raw.runs, 1, MAX_RUNS, DEFAULTS.runs)),
    me: Math.round(clamp(raw.me, 0, 10, DEFAULTS.me)),
    componentMe: Math.round(clamp(raw.componentMe, 0, 10, DEFAULTS.componentMe)),
    structure: STRUCTURES.some((s) => s.value === raw.structure) ? raw.structure : DEFAULTS.structure,
    rig: RIGS.some((r) => r.value === raw.rig) ? raw.rig : DEFAULTS.rig,
    facilityTaxPct: clamp(raw.facilityTaxPct, 0, 50, DEFAULTS.facilityTaxPct),
    sccPct: clamp(raw.sccPct, 0, 50, DEFAULTS.sccPct),
    buyFrom: raw.buyFrom === "buy" ? "buy" : "sell",
    sellTo: SELL_TO.includes(raw.sellTo) ? raw.sellTo : "sell",
    salesTaxPct: clamp(raw.salesTaxPct, 0, 100, DEFAULTS.salesTaxPct),
    brokerFeePct: clamp(raw.brokerFeePct, 0, 100, DEFAULTS.brokerFeePct),
  };
}

/**
 * The type ids among `data.components` that `built` asks for — the materials
 * the member chose to build. An id that isn't a buildable material is ignored.
 */
export function builtIds(data, built) {
  const ids = new Set();
  for (const id of built ?? []) {
    const n = Number(id);
    if (data?.components?.[n] && (data?.materials ?? []).some((m) => Number(m.typeId) === n)) ids.add(n);
  }
  return ids;
}

/** The buildable materials' type ids, in the recipe's order — the bit order of `make`. */
function buildableOrder(data) {
  return (data?.materials ?? []).map((m) => Number(m.typeId)).filter((id) => data?.components?.[id]);
}

/**
 * The Build choices as a short link param (0.180.0): null for none, "all"
 * when every buildable component is built, else a bitmask over the buildable
 * materials in the recipe's order, in base 36 — a capital with 20 parts and
 * any mix switched on is at most 4 characters. The recipe's order comes from
 * the cached blueprint, so a link keeps meaning the same parts.
 */
export function encodeMake(data, built) {
  const order = buildableOrder(data);
  const on = builtIds(data, built);
  if (on.size === 0) return null;
  if (order.length > 0 && order.every((id) => on.has(id))) return "all";
  let mask = 0n;
  order.forEach((id, i) => { if (on.has(id)) mask |= 1n << BigInt(i); });
  return mask.toString(36);
}

/** A link's `make` param → the type ids to build; bits past the parts list are ignored. */
export function decodeMake(data, param) {
  const raw = String(param ?? "").trim().toLowerCase();
  const order = buildableOrder(data);
  if (!raw) return [];
  if (raw === "all") return order;
  if (!/^[0-9a-z]{1,20}$/.test(raw)) return [];
  let mask = 0n;
  for (const ch of raw) mask = mask * 36n + BigInt(parseInt(ch, 36));
  return order.filter((_, i) => (mask >> BigInt(i)) & 1n);
}

/**
 * A material's unit price (0.183.0). The member's own price ("My prices")
 * wins when `myPrices` has one for it, and 0 there is a deliberate "free"
 * (I mined it). Otherwise the Jita price on `priceKey`'s side, where 0 means
 * "no orders" and is unpriced, never free. `jitaUnit` is the Jita price
 * either way, so the page can show what a member's price replaced.
 */
export function materialUnit(m, priceKey, myPrices) {
  const jita = num(m?.[priceKey]);
  const jitaUnit = jita !== null && jita > 0 ? jita : null;
  const own = myPriceOf(myPrices, m?.typeId);
  if (own !== null) return { unit: own, priced: true, mine: true, jitaUnit };
  return { unit: jitaUnit, priced: jitaUnit !== null, mine: false, jitaUnit };
}

/** The member's price for a type from a Map or plain object, or null. 0 is a price. */
export function myPriceOf(myPrices, typeId) {
  if (!myPrices || typeId === null || typeId === undefined) return null;
  const v = myPrices instanceof Map ? myPrices.get(Number(typeId)) : myPrices[typeId];
  const n = num(v);
  return n !== null && n >= 0 ? n : null;
}

/**
 * How many distinct materials a build priced at the member's own prices, and
 * how many of those at 0 — the verdict's "4 of 7 at your prices" line. Counts
 * the inputs of a component the member builds, not the component itself.
 */
export function myPricedTally(lines) {
  const all = new Set();
  const mine = new Set();
  const free = new Set();
  const visit = (l) => {
    all.add(Number(l.typeId));
    if (l.mine) {
      mine.add(Number(l.typeId));
      if (l.unitPrice === 0) free.add(Number(l.typeId));
    }
  };
  for (const l of lines ?? []) {
    if (l.built && l.build) l.build.lines.forEach(visit);
    else visit(l);
  }
  return { count: mine.size, of: all.size, free: free.size };
}

/**
 * A pasted price list (0.183.0), one material per line: "Tritanium 3.6",
 * "Tritanium<TAB>3.60", "Isogen  1,250.50 ISK", "Morphite 9.8k". The price is
 * the second column (tab-separated) or the last word; the name is the first
 * column or everything before the price. A tab-separated line with more than
 * two columns is refused: an in-game inventory copy's last column is the
 * stack's total value, not a unit price, and reading it as one would price
 * Tritanium at thousands of ISK without a word. Prices take parseIskInput's forms plus 0
 * and a decimal comma ("7,10"); a comma before exactly three digits is a
 * thousands separator. Returns [{ line, name, price }] for lines it read and
 * [{ line, text, error }] for the rest; blank lines are skipped.
 */
export function parsePriceList(text) {
  const out = [];
  String(text ?? "").split(/\r?\n/).forEach((raw, i) => {
    const line = i + 1;
    const t = raw.trim().replace(/\s+isk$/i, "");
    if (!t) return;
    let name;
    let priceText;
    if (t.includes("\t")) {
      const cols = t.split("\t").map((c) => c.trim()).filter(Boolean);
      if (cols.length > 2) {
        out.push({ line, text: t.slice(0, 80), error: "more than a name and a unit price" });
        return;
      }
      name = cols[0];
      priceText = cols.length > 1 ? cols[1].replace(/\s*isk$/i, "") : "";
    } else {
      const m = /^(.*\S)\s+(\S+)$/.exec(t);
      name = m ? m[1] : t;
      priceText = m ? m[2] : "";
    }
    const price = parsePastedPrice(priceText);
    if (!name || price === null) out.push({ line, text: t.slice(0, 80), error: priceText ? `can't read "${priceText.slice(0, 20)}"` : "no price" });
    else out.push({ line, name: name.slice(0, 100), price });
  });
  return out;
}

/** One pasted price: parseIskInput's forms, plus 0 and a decimal comma. */
export function parsePastedPrice(raw) {
  let s = String(raw ?? "").trim().toLowerCase().replace(/isk$/, "");
  if (/^0+([.,]0*)?$/.test(s)) return 0;
  // "7,10" / "52,5": a decimal comma (not three digits after it).
  if (/^\d+,\d{1,2}[kmbt]?$/.test(s) || /^\d+,\d{4,}[kmbt]?$/.test(s)) s = s.replace(",", ".");
  const n = parseIskInput(s);
  // The server keeps cents below 1e13: a price it would refuse (or round to
  // a "free" 0) is unreadable here too, so the preview never promises it.
  return n === null || n >= 1e13 || n < 0.005 ? null : n;
}

/** True when a saved price is older than `days` (a hint that it may be stale). */
export function isOldPrice(updatedAt, now = Date.now(), days = 30) {
  const t = Date.parse(updatedAt ?? "");
  return Number.isFinite(t) && now - t > days * 86400000;
}

/**
 * Building `needed` units of a component yourself (0.180.0): one job of
 * ceil(needed / per run) runs at the component blueprint's ME, in the same
 * structure, rig and system as the main job. Every unit the job makes is
 * costed against the `needed` ones — a spare unit is not credited, so a
 * component that comes 10 a run never looks cheaper than it is.
 *
 * Same data rules as the main build: an unpriced input makes the component's
 * material cost null (never free); its job cost is null without an index or
 * a price for every input's EIV, and is then left out (and named in a note).
 */
export function componentBuild(component, needed, { priceKey = "sell", myPrices = null, me = 0, bonuses = {}, costIndex = null, facilityTaxPct = 0, sccPct = SCC_SURCHARGE_PCT, adjustedAvailable = true } = {}) {
  const perRun = Math.max(1, Number(component?.quantityPerRun) || 1);
  const want = Math.max(0, num(needed) ?? 0);
  const runs = Math.max(1, Math.ceil(want / perRun));
  let partial = 0;
  let missing = 0;
  let marketPartial = 0;
  const lines = (component?.materials ?? []).map((m) => {
    const quantity = materialQuantity(m.quantity, runs, { me, structurePct: bonuses.structurePct, rigPct: bonuses.rigPct });
    const p = materialUnit(m, priceKey, myPrices);
    if (p.priced) {
      partial += p.unit * quantity;
      if (!p.mine) marketPartial += p.unit * quantity;
    } else missing += 1;
    return {
      typeId: m.typeId, name: m.name, baseQuantity: num(m.quantity) ?? 0, quantity,
      unitPrice: p.priced ? p.unit : null, value: p.priced ? p.unit * quantity : null,
      mine: p.mine, jitaUnit: p.jitaUnit,
    };
  });
  const materialCost = missing === 0 && lines.length > 0 ? partial : null;
  const job = adjustedAvailable === false ? null : jobInstallCost({
    materials: component?.materials, runs, costIndex, jobCostPct: bonuses.jobCostPct, facilityTaxPct, sccPct,
  });
  const total = materialCost === null ? null : materialCost + (job?.total ?? 0);
  return {
    runs, perRun, made: runs * perRun, spare: runs * perRun - want,
    lines, missing, materialCost, materialPartial: partial, marketPartial, job,
    total, unitCost: total === null || want <= 0 ? null : total / want,
  };
}

/**
 * The whole build: material lines, costs, revenue, fees and profit.
 *
 * `data` is /api/build's payload; `inputs` the member's choices (normalized
 * here). Buying materials with buy orders pays the broker fee on them; selling
 * the product with a sell order pays broker fee + sales tax, selling into buy
 * orders pays sales tax only. `built` lists the components (material type ids)
 * the member builds instead of buying: their own materials are bought instead
 * (and pay the broker fee if bought with buy orders), and their jobs' install
 * costs are added as "Component jobs".
 */
export function computeBuild(data, rawInputs, built = [], { askPrice = null, myPrices = null } = {}) {
  const inputs = normalizeInputs(rawInputs);
  const { runs, me } = inputs;
  const bonuses = materialBonuses({ structure: inputs.structure, rig: inputs.rig, security: data?.system?.security });
  const priceKey = inputs.buyFrom === "buy" ? "buy" : "sell";
  const building = builtIds(data, built);

  let materialCost = 0;
  // The part of materialCost bought on the market: the broker fee for buying
  // with buy orders applies to it, never to a price the member set.
  let marketCost = 0;
  let missing = 0;
  let componentJobs = 0;
  const componentJobGaps = [];
  const componentJobEstimates = [];
  const lines = (data?.materials ?? []).map((m) => {
    const quantity = materialQuantity(m.quantity, runs, { me, structurePct: bonuses.structurePct, rigPct: bonuses.rigPct });
    const p = materialUnit(m, priceKey, myPrices);
    const unit = p.unit;
    const buyPriced = p.priced;
    const buyValue = buyPriced ? unit * quantity : null;
    const buildable = !!data?.components?.[m.typeId];
    const base = {
      typeId: m.typeId, name: m.name, baseQuantity: num(m.quantity) ?? 0, quantity, buildable,
      buyUnitPrice: buyPriced ? unit : null, buyValue, mine: p.mine, jitaUnit: p.jitaUnit,
    };
    if (building.has(Number(m.typeId))) {
      const b = componentBuild(data.components[m.typeId], quantity, {
        priceKey, myPrices, me: inputs.componentMe, bonuses, costIndex: data?.system?.costIndex,
        facilityTaxPct: inputs.facilityTaxPct, sccPct: inputs.sccPct, adjustedAvailable: data?.adjustedAvailable,
      });
      materialCost += b.materialPartial;
      marketCost += b.marketPartial;
      missing += b.missing;
      if (b.job) {
        componentJobs += b.job.total;
        if (b.job.estimated?.length) componentJobEstimates.push(m.name ?? `type ${m.typeId}`);
      } else componentJobGaps.push(m.name ?? `type ${m.typeId}`);
      return {
        ...base, built: true, build: b,
        unitPrice: b.unitCost, value: b.total,
        // Without a cost index the component's job cost isn't in `total` —
        // the page marks such a saving as before job costs.
        saving: b.total !== null && buyValue !== null ? buyValue - b.total : null,
      };
    }
    if (buyPriced) {
      materialCost += buyValue;
      if (!p.mine) marketCost += buyValue;
    } else missing += 1;
    return { ...base, built: false, unitPrice: buyPriced ? unit : null, value: buyValue };
  });
  const materialsKnown = missing === 0 && lines.length > 0;
  const matCost = materialsKnown ? materialCost : null;
  const materialBroker = matCost === null ? null
    : inputs.buyFrom === "buy" ? marketCost * inputs.brokerFeePct / 100 : 0;

  // ESI's price table unread: no estimate from Jita alone — the job cost is
  // left out and buildNotes names the outage.
  const job = data?.adjustedAvailable === false ? null : jobInstallCost({
    materials: data?.materials, runs, costIndex: data?.system?.costIndex,
    jobCostPct: bonuses.jobCostPct, facilityTaxPct: inputs.facilityTaxPct, sccPct: inputs.sccPct,
  });

  const builtCount = lines.filter((l) => l.built).length;
  const compJobs = builtCount > 0 ? componentJobs : null;
  const totalCost = matCost === null ? null : matCost + materialBroker + (job?.total ?? 0) + (compJobs ?? 0);

  const units = Math.max(1, Number(data?.product?.quantityPerRun) || 1) * runs;
  const sale = salePrice(data?.product, inputs, askPrice);
  const unitSale = sale.price;
  const gross = unitSale !== null ? unitSale * units : null;
  const saleBroker = gross === null ? null : inputs.sellTo === "sell" ? gross * inputs.brokerFeePct / 100 : 0;
  const salesTax = gross === null ? null : inputs.sellTo === "contract" ? 0 : gross * inputs.salesTaxPct / 100;
  const net = gross === null ? null : gross - saleBroker - salesTax;

  const profit = net !== null && totalCost !== null ? net - totalCost : null;
  const margin = profit !== null && gross > 0 ? profit / gross : null;
  const returnOnCost = profit !== null && totalCost > 0 ? profit / totalCost : null;

  return {
    inputs, bonuses, lines, missing, units,
    materialCost: matCost, materialPartial: materialCost, materialBroker,
    job, jobIncluded: job !== null,
    builtCount, componentJobs: compJobs, componentJobGaps, componentJobEstimates,
    totalCost,
    myPriced: myPricedTally(lines),
    unitSale, saleSource: sale.source,
    // The Jita price on the side being sold to, whatever the sale uses — so
    // the page can show it beside an asking price.
    jitaSale: (() => { const j = num(data?.product?.[inputs.sellTo === "buy" ? "buy" : "sell"]); return j !== null && j > 0 ? j : null; })(),
    referencePrice: (() => { const a = num(data?.product?.average); return a !== null && a > 0 ? a : null; })(),
    breakEven: breakEvenPrice(totalCost, units, inputs),
    gross, saleBroker, salesTax, net, profit, margin, returnOnCost,
    costPerUnit: totalCost === null ? null : totalCost / units,
    profitPerUnit: profit === null ? null : profit / units,
    notes: buildNotes({ data, missing, job, unitSale, saleSource: sale.source, inputs, componentJobGaps, componentJobEstimates }),
  };
}

/** Why a figure is absent or partial, in words the page shows verbatim. */
export function buildNotes({ data, missing, job, unitSale, saleSource = null, inputs, componentJobGaps = [], componentJobEstimates = [] }) {
  const out = [];
  if (missing > 0) {
    const side = inputs?.buyFrom === "buy" ? "buy order" : "sell order";
    out.push(missing === 1
      ? `1 material has no Jita ${side} price — cost and profit aren't stated.`
      : `${missing} materials have no Jita ${side} price — cost and profit aren't stated.`);
  }
  const side = inputs?.sellTo === "buy" ? "buy order" : "sell order";
  if (!(num(unitSale) > 0)) {
    out.push(inputs?.sellTo === "buy"
      ? "The product has no Jita buy order price — revenue and profit aren't stated. Sell it with a sell order or a contract to use a reference price, or type your asking price."
      : "The product has no Jita sell order price and no EVE-wide average — revenue and profit aren't stated. Type your asking price to see them.");
  } else if (saleSource === "average") {
    out.push(`The product has no Jita ${side} price, so revenue and profit use CCP's EVE-wide average price — a reference from trades in every region, not a quote. Type your asking price to use your own.`);
  }
  if (job === null) {
    if (!data?.system) out.push("Pick the system you build in to include the job installation cost.");
    else if (data.indicesAvailable === false) out.push("ESI's cost indices couldn't be read — the job installation cost isn't included.");
    else if (num(data.system.costIndex) === null) out.push(`No cost index for ${data.system.name} — the job installation cost isn't included.`);
    else if (!data.adjustedAvailable) out.push("CCP's adjusted prices couldn't be read — the job installation cost isn't included.");
    else out.push("A material has no price at all to value the job on — the job installation cost isn't included.");
  } else if (job.estimated?.length) {
    const names = job.estimated.map((e) => e.name ?? `type ${e.typeId}`);
    const list = names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", ");
    out.push(`CCP publishes no adjusted price for ${list}, so the job cost values ${names.length === 1 ? "it" : "them"} at ESI's average or the Jita price — an estimate.`);
  }
  // A component's own job cost is missing while the main one is known: name
  // it (when the main job is missing too, the note above already says why).
  if (job !== null && componentJobGaps.length) {
    out.push(`The job cost of building ${listNames(componentJobGaps)} isn't included — a material in ${componentJobGaps.length === 1 ? "it" : "them"} has no price to value the job on.`);
  }
  if (componentJobEstimates.length) {
    out.push(`CCP publishes no adjusted price for something that goes into ${listNames(componentJobEstimates)}, so ${componentJobEstimates.length === 1 ? "that component's" : "those components'"} job cost uses ESI's average or the Jita price — an estimate.`);
  }
  if (data && data.componentsChecked === false) {
    out.push("Couldn't check every material you could build yourself — press Calculate again in a moment to fill in the rest.");
  }
  return out;
}

function listNames(names) {
  return names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", ");
}

/** "+12.4%" / "−3.1%" / "—" for null. */
export function fmtPct(v, digits = 1) {
  const n = num(v);
  if (n === null) return "—";
  const s = (Math.abs(n) * 100).toFixed(digits);
  return `${n > 0 ? "+" : n < 0 ? "−" : ""}${s}%`;
}

/** The tone of a profit figure: sell (green) / loss (red) / none for unknown. */
export function profitTone(v) {
  const n = num(v);
  if (n === null) return undefined;
  return n > 0 ? "sell" : n < 0 ? "loss" : undefined;
}

// ── The verdict card, price ladder and system comparison (0.182.0) ─────────

/**
 * Where the sale goes, as a stacked bar: materials (with any broker fee on
 * buy orders), job installation (with component jobs), the sale's fees, then
 * the profit — or, when the costs run past the sale, the loss as the overhang.
 * Every share is of `scale` = the larger of sale and spend, so the bar is
 * always full width and the sale line sits inside it. Null when the cost or
 * the sale isn't known: an unknown is never drawn as a zero-length segment.
 */
export function costStack(r) {
  const gross = num(r?.gross);
  if (!r || r.totalCost === null || r.totalCost === undefined || gross === null) return null;
  const materials = (num(r.materialCost) ?? 0) + (num(r.materialBroker) ?? 0);
  const job = (r.job ? num(r.job.total) ?? 0 : 0) + (num(r.componentJobs) ?? 0);
  const fees = (num(r.saleBroker) ?? 0) + (num(r.salesTax) ?? 0);
  const spent = materials + job + fees;
  const scale = Math.max(spent, gross);
  if (!(scale > 0)) return null;
  const seg = (key, value) => ({ key, value, pct: (value / scale) * 100 });
  const result = gross - spent;
  return {
    parts: [seg("materials", materials), seg("job", job), seg("fees", fees)].filter((p) => p.value > 0),
    profit: result > 0 ? seg("profit", result) : null,
    loss: result < 0 ? seg("loss", -result) : null,
    gross,
    salePct: (gross / scale) * 100,
    // No cost index or adjusted prices: the bar has no job slice, and says so.
    jobMissing: !r.job,
  };
}

/**
 * The sale price strip as one number line: break-even, Jita (the side being
 * sold to), CCP's EVE-wide average and the asking price, each a marker at its
 * place between `lo` and `hi`. Below break-even the build loses ISK; above it,
 * it makes some. Markers with no figure are left off (never drawn at 0). Null
 * with nothing to draw.
 */
export function priceLadder(r) {
  const marks = [];
  const add = (key, value, inUse) => {
    const v = num(value);
    if (v !== null && v > 0) marks.push({ key, value: v, inUse });
  };
  add("breakEven", r?.breakEven, false);
  add("jita", r?.jitaSale, r?.saleSource === "jita");
  add("average", r?.referencePrice, r?.saleSource === "average");
  add("ask", r?.saleSource === "ask" ? r.unitSale : null, r?.saleSource === "ask");
  if (marks.length === 0) return null;
  const vals = marks.map((m) => m.value);
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  const pad = hi > lo ? (hi - lo) * 0.15 : hi * 0.1;
  lo = Math.max(0, lo - pad);
  hi += pad;
  const at = (v) => ((v - lo) / (hi - lo)) * 100;
  // Left to right. The page labels them in a key under the line, never on
  // it: two prices a hair apart would print over each other (0.182.1).
  const placed = marks
    .map((m) => ({ ...m, pct: at(m.value) }))
    .sort((a, b) => a.value - b.value);
  const be = num(r?.breakEven);
  return { lo, hi, marks: placed, breakEvenPct: be !== null && be > 0 ? at(be) : null };
}

/**
 * The same build in other systems: the systems near the build system (any
 * security — `comparisonSystems` below), the member's pinned systems, and the
 * build's own, each re-costed with its cost index from ESI's table
 * (`indices`, the map the page already read) and its security's rig bonus.
 * Sorted by profit, best first. A system with no cost index has no job cost —
 * its profit is null (sorted last), never a flattering figure with the job
 * left out.
 */
export function compareSystems(data, rawInputs, built = [], { askPrice = null, myPrices = null, systems = [], indices = null } = {}) {
  if (!data?.system || !indices) return [];
  const list = new Map();
  const own = Number(data.system.id);
  for (const s of Array.isArray(systems) ? systems : []) {
    const id = Number(s?.systemId);
    if (!Number.isInteger(id) || list.has(id)) continue;
    list.set(id, {
      id, name: s.systemName ?? `System ${id}`, security: num(s.security),
      jumps: num(s.jumps), pinned: !!s.pinned,
    });
  }
  if (!list.has(own)) {
    list.set(own, { id: own, name: data.system.name, security: num(data.system.security), jumps: 0, pinned: false });
  }
  const rows = [...list.values()].map((s) => {
    const idx = Number.isFinite(indices[s.id]) ? indices[s.id] : null;
    const r = computeBuild({ ...data, system: { id: s.id, name: s.name, security: s.security, region: null, costIndex: idx } }, rawInputs, built, { askPrice, myPrices });
    const known = r.jobIncluded;
    return {
      id: s.id, name: s.name, security: s.security, costIndex: idx,
      jumps: s.id === own ? 0 : s.jumps, pinned: s.pinned,
      quiet: idx !== null && idx < QUIET_INDEX,
      jobCost: known ? r.job.total + (r.componentJobs ?? 0) : null,
      profit: known ? r.profit : null,
      current: s.id === own,
    };
  });
  return rows.sort((a, b) => {
    if (a.profit === null && b.profit === null) return a.name.localeCompare(b.name);
    if (a.profit === null) return 1;
    if (b.profit === null) return -1;
    return b.profit - a.profit;
  });
}

// ── Nearby systems (0.182.0) ─────────────────────────────────────────────────
// The comparison follows the member: every system a few gate jumps from the
// build system, whatever its security (the corp builds in low-sec), from the
// Jump Planner's bundled universe (lib/jumpUniverse.js: SYSTEMS + GATES, read
// by a dynamic import so it stays out of this tab's chunk until needed).

export const NEARBY_JUMPS = [3, 5, 8];
export const DEFAULT_NEARBY_JUMPS = 5;
// Pinned systems are found this far out; past it they show no jump count.
const PIN_SEARCH_JUMPS = 40;

const adjacencyCache = new WeakMap();

/** { GATES, GATE_BASE } → Map(systemId → [neighbor ids]), built once per module. */
export function gateAdjacency(universe) {
  if (!universe || typeof universe !== "object") return new Map();
  const hit = adjacencyCache.get(universe);
  if (hit) return hit;
  const adj = new Map();
  const base = Number(universe.GATE_BASE ?? 30000000);
  const g = universe.GATES ?? [];
  const add = (a, b) => { if (!adj.has(a)) adj.set(a, []); adj.get(a).push(b); };
  for (let i = 0; i + 1 < g.length; i += 2) {
    const a = g[i] + base;
    const b = g[i + 1] + base;
    add(a, b);
    add(b, a);
  }
  adjacencyCache.set(universe, adj);
  return adj;
}

/** Gate jumps from `startId` to every system within `maxJumps`: Map(id → jumps). */
export function jumpsFrom(universe, startId, maxJumps) {
  const adj = gateAdjacency(universe);
  const start = Number(startId);
  const dist = new Map([[start, 0]]);
  let frontier = [start];
  for (let d = 1; d <= maxJumps && frontier.length; d += 1) {
    const next = [];
    for (const id of frontier) {
      for (const nb of adj.get(id) ?? []) {
        if (dist.has(nb)) continue;
        dist.set(nb, d);
        next.push(nb);
      }
    }
    frontier = next;
  }
  return dist;
}

/**
 * The systems to compare: every system within `maxJumps` of the build system
 * plus every pinned one (at any distance; `jumps` null past
 * PIN_SEARCH_JUMPS or with no gate route), in the shape compareSystems takes.
 * A system the bundled map doesn't know is skipped.
 */
export function comparisonSystems(universe, startId, { maxJumps = DEFAULT_NEARBY_JUMPS, pins = [] } = {}) {
  const sys = universe?.SYSTEMS;
  if (!sys || !Number.isInteger(Number(startId))) return [];
  const pinSet = new Set((pins ?? []).map(Number));
  const dist = jumpsFrom(universe, startId, pinSet.size ? Math.max(maxJumps, PIN_SEARCH_JUMPS) : maxJumps);
  const out = [];
  const add = (id, jumps) => {
    const row = sys[id];
    if (!row) return;
    const sec = Number(row[1]);
    out.push({ systemId: id, systemName: row[0], security: Number.isFinite(sec) ? sec : null, jumps, pinned: pinSet.has(id) });
  };
  for (const [id, d] of dist) if (d <= maxJumps || pinSet.has(id)) add(id, d);
  for (const id of pinSet) if (!dist.has(id)) add(id, null);
  return out;
}

/**
 * A manufacturing index under this is a "quiet" system. EVE sets the index
 * from the industry run there over the last 28 days, so a near-floor index
 * means almost nobody builds there — which usually means no structure (or NPC
 * station) anyone uses for it. A cheap job nobody can install is no use, so
 * quiet systems are hidden by default (a pinned one, or the build's own, is
 * always shown).
 */
export const QUIET_INDEX = 0.005;

/**
 * The rows the table shows: the build's own system first (the page pins it at
 * the top), then the rest in profit order, quiet systems dropped unless asked
 * for — a pinned one always stays. `hiddenQuiet` counts the quiet ones left out.
 */
export function visibleComparison(rows, { showQuiet = false } = {}) {
  const all = rows ?? [];
  const current = all.filter((r) => r.current);
  const rest = all.filter((r) => !r.current && (showQuiet || !r.quiet || r.pinned));
  return { shown: [...current, ...rest], hiddenQuiet: all.length - current.length - rest.length };
}

export const PINS_KEY = "conduit:build:pins";
export const MAX_PINS = 20;

/** The pinned system ids (per browser), newest last; junk is dropped. */
export function readPins(storage) {
  try {
    const raw = JSON.parse(storage?.getItem(PINS_KEY) ?? "[]");
    return Array.isArray(raw) ? [...new Set(raw.map(Number).filter(Number.isInteger))].slice(-MAX_PINS) : [];
  } catch { return []; }
}

/** Pins or unpins a system; the oldest pin drops off past MAX_PINS. */
export function togglePin(pins, id) {
  const n = Number(id);
  const cur = (pins ?? []).filter((p) => p !== n);
  return cur.length === (pins ?? []).length ? [...cur, n].slice(-MAX_PINS) : cur;
}

/** The folded fees' one-line summary: what the member would otherwise open. */
export function feeSummary(inputs) {
  const i = normalizeInputs(inputs);
  const pct = (v) => `${+Number(v).toFixed(2)}%`;
  const bought = i.buyFrom === "buy" ? `buy orders (${pct(i.brokerFeePct)} broker)` : "sell orders";
  const sold = i.sellTo === "contract" ? "contract, no fees"
    : i.sellTo === "buy" ? `into buy orders, ${pct(i.salesTaxPct)} tax`
    : `sell order, ${pct(i.brokerFeePct)} broker + ${pct(i.salesTaxPct)} tax`;
  return `${pct(i.facilityTaxPct)} facility · ${pct(i.sccPct)} SCC · buy from ${bought} · ${sold}`;
}

// ── Saved choices ────────────────────────────────────────────────────────────
// The form's settings persist per browser. The two trading fees start from the
// ones the member saved on Appraise (synced across devices by useSyncedPrefs),
// so a member who set them once is not asked again.

export const STORE_KEY = "conduit:build:settings";
export const RECENT_KEY = "conduit:build:recent";
export const MAX_RECENT = 8;

export function readSettings(storage) {
  let saved = {};
  try { saved = JSON.parse(storage?.getItem(STORE_KEY) ?? "{}") ?? {}; } catch { saved = {}; }
  const appraise = (k) => {
    try { return storage?.getItem(`conduit:appraise:${k}`); } catch { return null; }
  };
  return normalizeInputs({
    ...saved,
    salesTaxPct: saved.salesTaxPct ?? appraise("salesTax"),
    brokerFeePct: saved.brokerFeePct ?? appraise("brokerFee"),
  });
}

export function writeSettings(storage, inputs) {
  try { storage?.setItem(STORE_KEY, JSON.stringify(inputs)); } catch { /* private mode */ }
}

/** Most recent first, deduped case-insensitively, capped. */
export function pushRecent(list, name) {
  const n = String(name ?? "").trim();
  if (!n) return Array.isArray(list) ? list.slice(0, MAX_RECENT) : [];
  const rest = (Array.isArray(list) ? list : []).filter((x) => String(x).toLowerCase() !== n.toLowerCase());
  return [n, ...rest].slice(0, MAX_RECENT);
}
