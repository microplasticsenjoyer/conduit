import { describe, it, expect } from "vitest";
import {
  chartDomain, networthDelta, sortAssetRows, assetCsv,
  bpLabel, jobProgress, jobStatusTone, marginTone, fmtMargin,
  CHARACTER_CAPABILITY_LABELS, missingCapabilities, pollErrorLabel,
  OPTIONAL_CHARACTER_CAPABILITIES, isNpcCorp, corpWalletState, fmtPlex, plexPending, networthComposition,
} from "./industryLogic.js";
import { CAPABILITY_NAMES, OPTIONAL_CAPABILITIES } from "../../functions/api/characters/_capabilities.js";
import { corpWalletSkipReason } from "../../functions/api/characters/_networth.js";

describe("chartDomain", () => {
  it("lifts the floor for a clustered series and says it did", () => {
    // The reason this is not CumulativeBalanceLine: anchoring an
    // always-positive series at zero spends most of the canvas on empty space
    // and renders a 10% move as a flat line.
    const d = chartDomain([980e9, 1000e9, 1010e9]);
    expect(d.min).toBeGreaterThan(0);
    expect(d.zeroBased).toBe(false);
  });

  it("anchors at zero when the data actually reaches near it", () => {
    const d = chartDomain([0, 50, 100]);
    expect(d.min).toBeLessThanOrEqual(0);
    expect(d.zeroBased).toBe(true);
  });

  it("gives a flat series a box to draw in", () => {
    const d = chartDomain([100, 100, 100]);
    expect(d.max).toBeGreaterThan(d.min);
  });

  it("survives an empty series", () => {
    expect(chartDomain([])).toEqual({ min: 0, max: 1, zeroBased: true });
    expect(chartDomain(undefined).max).toBe(1);
  });

  it("always reports zeroBased so the caption cannot be forgotten", () => {
    // An axis that silently starts at 900 B makes a 2% wobble look like a
    // collapse, so the flag is part of the contract, not a nicety.
    for (const s of [[1, 2, 3], [900, 901], [0, 1000]]) {
      expect(typeof chartDomain(s).zeroBased).toBe("boolean");
    }
  });
});

describe("networthDelta", () => {
  it("reports the absolute and proportional change", () => {
    const d = networthDelta([{ total: 100 }, { total: 150 }]);
    expect(d.abs).toBe(50);
    expect(d.pct).toBeCloseTo(0.5);
  });

  it("returns a NULL pct when the series starts at zero", () => {
    // A percentage change from zero is undefined, not infinity, and "+∞%" on a
    // member's first week makes people distrust the whole page.
    const d = networthDelta([{ total: 0 }, { total: 500 }]);
    expect(d.abs).toBe(500);
    expect(d.pct).toBeNull();
  });

  it("handles a decline", () => {
    expect(networthDelta([{ total: 200 }, { total: 100 }]).abs).toBe(-100);
  });

  it("returns nulls with fewer than two points", () => {
    expect(networthDelta([{ total: 5 }]).abs).toBeNull();
    expect(networthDelta([]).abs).toBeNull();
    expect(networthDelta(undefined).abs).toBeNull();
  });

  it("skips points with no usable total", () => {
    const d = networthDelta([{ total: null }, { total: 100 }, { total: 200 }]);
    expect(d.from).toBe(100);
    expect(d.to).toBe(200);
  });
});

describe("sortAssetRows", () => {
  const rows = [
    { typeName: "Tritanium", estValue: 500, quantity: 100 },
    { typeName: "Alloy", estValue: null, quantity: 5 },
    { typeName: "Zydrine", estValue: 900, quantity: 2 },
  ];

  it("sorts by value descending by default", () => {
    expect(sortAssetRows(rows, "value").map((r) => r.typeName))
      .toEqual(["Zydrine", "Tritanium", "Alloy"]);
  });

  it("sinks an unpriced row even on an ASCENDING sort", () => {
    // It is not worth zero — we simply do not know — so letting it lead would
    // put "we don't know" above "this is cheap".
    expect(sortAssetRows(rows, "value", "asc").map((r) => r.typeName))
      .toEqual(["Tritanium", "Zydrine", "Alloy"]);
  });

  it("sorts names alphabetically", () => {
    expect(sortAssetRows(rows, "name", "asc")[0].typeName).toBe("Alloy");
  });

  it("does not mutate its input", () => {
    const before = rows.map((r) => r.typeName);
    sortAssetRows(rows, "value");
    expect(rows.map((r) => r.typeName)).toEqual(before);
  });
});

describe("assetCsv", () => {
  it("writes a header and one row per asset", () => {
    const csv = assetCsv([{
      typeName: "Tritanium", quantity: 100, characterName: "Pilot",
      locationName: "Jita IV - 4", locationFlag: "Hangar", estValue: 500,
    }]);
    const lines = csv.split("\n");
    expect(lines[0]).toContain("Item");
    expect(lines[1]).toContain("Tritanium");
  });

  it("writes 'unpriced' rather than a blank or a zero", () => {
    // A zero in an export is a claim; a blank is a dropped cell.
    const csv = assetCsv([{ typeName: "Alloy", quantity: 1, estValue: null }]);
    expect(csv).toContain("unpriced");
    expect(csv).not.toMatch(/,0$/m);
  });

  it("says a location could not be named rather than leaving it empty", () => {
    const csv = assetCsv([{ typeName: "X", quantity: 1, locationId: 123, estValue: 1 }]);
    expect(csv).toContain("Unnamed location 123");
  });

  it("escapes a name containing a comma or a quote", () => {
    const csv = assetCsv([{ typeName: 'Big, "Special" Thing', quantity: 1, estValue: 1 }]);
    expect(csv).toContain('"Big, ""Special"" Thing"');
  });
});

describe("bpLabel", () => {
  it("labels an original as BPO, never as -1 runs", () => {
    expect(bpLabel({ materialEfficiency: 10, timeEfficiency: 20, isOriginal: true, runs: null }))
      .toBe("ME 10 · TE 20 · BPO");
  });

  it("labels a copy with its run count", () => {
    expect(bpLabel({ materialEfficiency: 2, timeEfficiency: 4, isOriginal: false, runs: 30 }))
      .toBe("ME 2 · TE 4 · 30 runs");
  });

  it("defaults a blank blueprint rather than printing undefined", () => {
    expect(bpLabel({})).toBe("ME 0 · TE 0 · 0 runs");
  });
});

describe("jobProgress", () => {
  const start = Date.parse("2026-09-21T00:00:00Z");
  const end = Date.parse("2026-09-21T10:00:00Z");
  const job = { startDate: new Date(start).toISOString(), endDate: new Date(end).toISOString() };

  it("is half done at the halfway point", () => {
    const got = jobProgress(job, start + 5 * 3600_000);
    expect(got.pct).toBeCloseTo(0.5);
    expect(got.label).toBe("5h 0m");
  });

  it("reads ready once the end has passed", () => {
    const got = jobProgress(job, end + 1000);
    expect(got.pct).toBe(1);
    expect(got.label).toBe("ready");
  });

  it("takes nowMs so a countdown actually counts down", () => {
    // Computed once at mount, a countdown does not.
    const a = jobProgress(job, start + 3600_000);
    const b = jobProgress(job, start + 2 * 3600_000);
    expect(b.pct).toBeGreaterThan(a.pct);
    expect(a.label).not.toBe(b.label);
  });

  it("returns nulls when the dates are missing or inverted", () => {
    expect(jobProgress({}, start).pct).toBeNull();
    expect(jobProgress({ startDate: job.endDate, endDate: job.startDate }, start).pct).toBeNull();
  });

  it("switches to days past 48 hours", () => {
    const long = { startDate: job.startDate, endDate: new Date(start + 5 * 86_400_000).toISOString() };
    expect(jobProgress(long, start).label).toMatch(/^\d+d/);
  });
});

describe("jobStatusTone", () => {
  it("separates ready, delivered, cancelled and running", () => {
    expect(jobStatusTone("ready")).toBe("ready");
    expect(jobStatusTone("delivered")).toBe("done");
    expect(jobStatusTone("cancelled")).toBe("bad");
    expect(jobStatusTone("active")).toBe("active");
  });
});

describe("marginTone / fmtMargin", () => {
  it("gives a NULL margin its own tone, never the loss tone", () => {
    // Null means we could not price something. Rendering it in the same red as
    // a genuine loss tells a builder a profitable build is unprofitable.
    expect(marginTone(null)).toBe("unknown");
    expect(marginTone(undefined)).toBe("unknown");
    expect(marginTone(NaN)).toBe("unknown");
    expect(marginTone(-0.3)).toBe("loss");
  });

  it("separates a healthy margin from a thin one", () => {
    expect(marginTone(0.5)).toBe("good");
    expect(marginTone(0.05)).toBe("thin");
  });

  it("never renders a null margin as 0%", () => {
    expect(fmtMargin(null)).toBe("—");
    expect(fmtMargin(0)).toBe("0.0%");
    expect(fmtMargin(0.123)).toBe("12.3%");
  });
});

// ── My Characters card (0.107.0) ────────────────────────────────────────────

describe("CHARACTER_CAPABILITY_LABELS", () => {
  it("mirrors the server's capability vocabulary exactly", () => {
    // A capability added server-side and missing here would never be
    // reported as missing on the card.
    expect(Object.keys(CHARACTER_CAPABILITY_LABELS)).toEqual(CAPABILITY_NAMES);
  });
});

describe("missingCapabilities", () => {
  it("lists what a partial grant lacks, in a stable order", () => {
    expect(missingCapabilities(["assets", "blueprints", "jobs", "orders", "structures"]))
      .toEqual(["wallet"]);
    expect(missingCapabilities(["assets"]))
      .toEqual(["wallet", "blueprints", "industry jobs", "market orders", "structure names"]);
  });

  it("says nothing for a full grant", () => {
    expect(missingCapabilities(CAPABILITY_NAMES)).toEqual([]);
  });

  it("says nothing for a character with no grant at all", () => {
    // "Not tracked" already covers it; six missing permissions would be noise.
    expect(missingCapabilities([])).toEqual([]);
    expect(missingCapabilities(null)).toEqual([]);
  });
});

describe("pollErrorLabel", () => {
  it("is null when there is nothing to say", () => {
    expect(pollErrorLabel(null)).toBeNull();
    expect(pollErrorLabel("")).toBeNull();
  });

  it("drops budget deferrals — a busy tick is not a failure", () => {
    expect(pollErrorLabel("assets: budget · wallet: budget")).toBeNull();
  });

  it("names each affected feed once", () => {
    expect(pollErrorLabel("assets: not authorized · wallet: ESI 502 · networth: skipped, assets not read"))
      .toBe("Last read: assets not authorized, wallet failed to read, net worth not updated");
  });

  it("explains a refused token refresh", () => {
    expect(pollErrorLabel("refresh: invalid_grant")).toBe("Last read: EVE refused the last sign-in refresh");
  });

  it("passes an unprefixed note through", () => {
    expect(pollErrorLabel("grant covers nothing — re-authorize"))
      .toBe("Last read: grant covers nothing — re-authorize");
  });
});

// ── PLEX vault + corp wallets (0.111.0) ─────────────────────────────────────

describe("OPTIONAL_CHARACTER_CAPABILITIES", () => {
  it("mirrors the server's optional set", () => {
    expect(OPTIONAL_CHARACTER_CAPABILITIES).toEqual(OPTIONAL_CAPABILITIES);
  });
});

describe("missingCapabilities — the opt-in corp wallet", () => {
  it("never reports the corp wallet as missing — almost nobody is asked for it", () => {
    const ordinary = CAPABILITY_NAMES.filter((c) => c !== "corp_funds");
    expect(missingCapabilities(ordinary)).toEqual([]);
    expect(missingCapabilities(["assets"])).not.toContain("corp wallet");
  });
});

describe("pollErrorLabel — corp wallet", () => {
  it("names the missing ROLE rather than sending the member to re-authorize", () => {
    expect(pollErrorLabel("corp wallet: needs the Accountant role"))
      .toBe("Last read: corp wallet needs the Accountant (or Director) role in that corp");
  });

  it("treats a corp wallet budget deferral as nothing to report", () => {
    expect(pollErrorLabel("corp wallet: budget")).toBeNull();
  });

  it("explains a held-back snapshot", () => {
    expect(pollErrorLabel("corp wallet: ESI /corporations/1/wallets/ returned 502 · networth: skipped, corp wallet not read"))
      .toBe("Last read: corp wallet failed to read, net worth not updated");
  });
});

describe("isNpcCorp", () => {
  it("is the 1,000,000–1,999,999 block", () => {
    expect(isNpcCorp(1000167)).toBe(true);
    expect(isNpcCorp(98000001)).toBe(false);
    expect(isNpcCorp(null)).toBe(false);
  });
});

describe("isNpcCorp mirrors the server's corpWalletSkipReason", () => {
  it("agrees on every boundary", () => {
    // The card decides what to OFFER and the poll decides what to READ; if
    // they disagreed on the NPC range, the card would offer a wallet the poll
    // will never read, or hide one it would.
    for (const id of [999_999, 1_000_000, 1_000_167, 1_999_999, 2_000_000, 98_000_001]) {
      expect(isNpcCorp(id)).toBe(corpWalletSkipReason(id, null) === "npc");
    }
  });
});

describe("corpWalletState", () => {
  const tracked = (o) => ({ status: "tracked", capabilities: ["wallet"], inCorp: false, corporationId: 98000002, ...o });

  it("offers the opt-in only for a character in another player corp", () => {
    expect(corpWalletState(tracked())).toBe("offer");
  });

  it("offers nothing to a character in the main corp or an NPC corp", () => {
    expect(corpWalletState(tracked({ inCorp: true, corporationId: 98000001 }))).toBeNull();
    expect(corpWalletState(tracked({ corporationId: 1000167 }))).toBeNull();
  });

  it("does not guess when the corp has never been read", () => {
    // inCorp is tri-state; null is "nobody has looked", not "outside".
    expect(corpWalletState(tracked({ inCorp: null }))).toBeNull();
  });

  it("says nothing for a character that is not being read", () => {
    for (const status of ["untracked", "revoked", "paused", "suspended"]) {
      expect(corpWalletState(tracked({ status }))).toBeNull();
    }
    expect(corpWalletState(null)).toBeNull();
  });

  it("shows the switch once granted, and says why when it cannot count", () => {
    const caps = ["wallet", "corp_funds"];
    expect(corpWalletState(tracked({ capabilities: caps }))).toBe("granted");
    expect(corpWalletState(tracked({ capabilities: caps, inCorp: true }))).toBe("home");
    expect(corpWalletState(tracked({ capabilities: caps, corporationId: 1000167 }))).toBe("npc");
  });
});

describe("fmtPlex", () => {
  it("prints a count, not ISK", () => {
    expect(fmtPlex(1234)).toBe("1,234 PLEX");
    expect(fmtPlex(null)).toBe("—");
  });
});

describe("plexPending", () => {
  const breakdown = [{ characterId: 1, plexUnits: 100 }, { characterId: 2, plexUnits: null }];

  it("is false once the latest reading carries what was entered", () => {
    expect(plexPending(1, 100, breakdown)).toBe(false);
  });

  it("is true while a new quantity waits for the next reading", () => {
    expect(plexPending(1, 150, breakdown)).toBe(true);
    expect(plexPending(2, 10, breakdown)).toBe(true);
    expect(plexPending(3, 10, breakdown)).toBe(true);    // never read yet
  });

  it("treats 'nothing entered' and 'nothing read' as the same", () => {
    expect(plexPending(2, null, breakdown)).toBe(false);
    expect(plexPending(2, 0, breakdown)).toBe(false);
  });
});

import { combineSnapshots } from "../../functions/api/characters/_networth.js";

describe("networthComposition on what the endpoint really sends", () => {
  it("names a wallet nobody could read", () => {
    const cur = combineSnapshots([{ total_isk: 500, wallet_isk: null, assets_isk: 300, sell_orders_isk: 200, buy_escrow_isk: 0 }]);
    expect(cur.walletBalance).toBeNull();
    expect(networthComposition(cur).unread).toEqual(["Wallet"]);
  });

  it("says how many characters are missing from a partly-read wallet", () => {
    const cur = combineSnapshots([
      { total_isk: 400, wallet_isk: 100, assets_isk: 300, sell_orders_isk: 0, buy_escrow_isk: 0 },
      { total_isk: 50, wallet_isk: null, assets_isk: 50, sell_orders_isk: 0, buy_escrow_isk: 0 },
    ]);
    expect(cur.walletBalance).toBe(100);
    expect(cur.walletUnread).toBe(1);
    expect(networthComposition(cur).unread).toEqual(["the wallet of 1 character"]);
  });

  it("stays quiet when every wallet was read, an empty one included", () => {
    const cur = combineSnapshots([{ total_isk: 300, wallet_isk: 0, assets_isk: 300, sell_orders_isk: 0, buy_escrow_isk: 0 }, { total_isk: 10, wallet_isk: 10, assets_isk: 0, sell_orders_isk: 0, buy_escrow_isk: 0 }]);
    expect(networthComposition(cur).unread).toEqual([]);
  });
});

describe("networthComposition", () => {
  it("orders the parts biggest first with shares and relative lengths", () => {
    const c = networthComposition({ walletBalance: 100, assetValue: 300, sellOrderValue: 0, buyEscrow: 100 });
    expect(c.parts.map((p) => p.key)).toEqual(["assets", "wallet", "escrow"]);
    expect(c.total).toBe(500);
    expect(c.parts[0]).toMatchObject({ share: 0.6, rel: 1 });
    expect(c.parts[1].rel).toBeCloseTo(1 / 3);
  });

  it("names an unread component instead of drawing it as zero", () => {
    const c = networthComposition({ walletBalance: null, assetValue: 300, sellOrderValue: 50, buyEscrow: 0 });
    expect(c.unread).toEqual(["Wallet"]);
    expect(c.parts.map((p) => p.key)).toEqual(["assets", "sellOrders"]);
  });

  it("treats a missing optional component as not in use, not as unread", () => {
    const c = networthComposition({ walletBalance: 10, assetValue: 20, sellOrderValue: 0, buyEscrow: 0 });
    expect(c.unread).toEqual([]);
    expect(networthComposition({ walletBalance: 10, assetValue: 20, sellOrderValue: 0, buyEscrow: 0, plexValue: 70 }).parts[0].key).toBe("plex");
  });

  it("is null when nothing readable holds value", () => {
    expect(networthComposition(null)).toBeNull();
    expect(networthComposition({ walletBalance: 0, assetValue: 0, sellOrderValue: 0, buyEscrow: 0 })).toBeNull();
    expect(networthComposition({ walletBalance: null, assetValue: null })).toBeNull();
  });
});
