// One-off audit: hit ESI for each disabled Main FW corp, resolve product
// names, run them through the existing isWrongFactionItem() filter, and dump
// the residue (items the filter does NOT flag). Surfaces gaps before we
// flip `disabled: false` in `_corps.js`.
//
// Usage:  node scripts/audit-lp-faction-filter.mjs
// No env vars, no DB writes — pure read-only ESI traffic.

import { LP_CORPS, isWrongFactionItem } from "../functions/api/lp/_corps.js";

const ESI_BASE = "https://esi.evetech.net/latest";
const UA = "conduit-audit/1.0";

const TARGET_CORPS = Object.entries(LP_CORPS)
  .filter(([, c]) => c.race) // only the four Main FW militias have a race tag
  .map(([id, c]) => ({ id: parseInt(id, 10), ...c }));

async function fetchOffers(corpId) {
  const r = await fetch(
    `${ESI_BASE}/loyalty/stores/${corpId}/offers/?datasource=tranquility`,
    { headers: { "User-Agent": UA } }
  );
  if (!r.ok) throw new Error(`offers ${corpId}: HTTP ${r.status}`);
  return r.json();
}

async function resolveNames(typeIds) {
  const map = {};
  for (let i = 0; i < typeIds.length; i += 1000) {
    const chunk = typeIds.slice(i, i + 1000);
    const r = await fetch(`${ESI_BASE}/universe/names/?datasource=tranquility`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": UA },
      body: JSON.stringify(chunk),
    });
    if (!r.ok) throw new Error(`names: HTTP ${r.status}`);
    for (const it of await r.json()) {
      if (it.category === "inventory_type") map[it.id] = it.name;
    }
  }
  return map;
}

function looksCrossFaction(corp, name) {
  // Heuristic for the residue dump only: flag obvious other-faction tokens
  // that the current filter doesn't catch, so the human reviewer can scan
  // the residue list quickly.
  const others = ["Amarr", "Gallente", "Caldari", "Minmatar"].filter(
    (r) => r !== corp.race
  );
  const tokens = {
    Amarr: ["Imperial", "Khanid", "Amarr"],
    Gallente: ["Federation", "Federal", "Gallente"],
    Caldari: ["Caldari", "State"],
    Minmatar: ["Republic", "Minmatar", "Tribal"],
  };
  for (const r of others) {
    for (const t of tokens[r]) {
      if (name.includes(t)) return r;
    }
  }
  return null;
}

async function auditCorp(corp) {
  console.log(`\n━━━ ${corp.name} (id ${corp.id}, race ${corp.race}) ━━━`);
  const offers = await fetchOffers(corp.id);
  const typeIds = [...new Set(offers.map((o) => o.type_id))];
  const names = await resolveNames(typeIds);

  let kept = 0;
  let filtered = 0;
  let bpcs = 0;
  const residueSuspect = [];

  for (const o of offers) {
    const name = names[o.type_id] ?? `(unresolved type ${o.type_id})`;
    if (isWrongFactionItem(corp.id, name)) {
      filtered++;
      continue;
    }
    kept++;
    if (name.endsWith(" Blueprint")) bpcs++;
    const flag = looksCrossFaction(corp, name);
    if (flag) residueSuspect.push({ name, suspectedFaction: flag });
  }

  console.log(
    `  total offers : ${offers.length}\n  filtered out : ${filtered}\n  kept         : ${kept}\n  BPCs (cold-fetch from Fuzzwork, 1 subrequest each) : ${bpcs}\n  suspect kept : ${residueSuspect.length}`
  );

  if (residueSuspect.length > 0) {
    console.log("  ── suspicious survivors (filter missed these?) ──");
    for (const s of residueSuspect) {
      console.log(`    [${s.suspectedFaction}]  ${s.name}`);
    }
  }

  // Spot-check: 12 random product names so a human can confirm the store
  // actually looks like its own faction (not silently full of wrong stuff
  // that our heuristic missed).
  const sample = [...new Set(Object.values(names))]
    .sort(() => Math.random() - 0.5)
    .slice(0, 12);
  console.log("  ── sample of 12 product names ──");
  for (const n of sample) console.log(`    ${n}`);
}

async function main() {
  for (const corp of TARGET_CORPS) {
    try {
      await auditCorp(corp);
    } catch (e) {
      console.error(`!! ${corp.name}: ${e.message}`);
    }
  }
}

main();
