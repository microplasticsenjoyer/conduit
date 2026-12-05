import { describe, it, expect } from "vitest";
import {
  TANKS, SIZES, STYLES, ROLES, LIVE_WINDOW_MS, POLL_MS, pollDelay,
  fleetPhase, sortPastFleets, fmtSpan, fmtEveTime, formUpLabel, eveInputToIso, isoToEveInput, quickFormUp,
  groupByRole, roleStatus, compHints, canRemoveSlot, canEditSlotFit,
  fitSignature, matchDoctrineFit, doctrineFitOptions, doctrineTags,
  fitCapabilities, fleetCoverage, coverageDetail, hullDetail, fleetStats, buildPingText,
  fmtLocalTime, discordTime, planFill, planShipText,
  formFromFleet, bodyFromForm, changedFields,
  MAX_LINES, MAX_LINE_COUNT, MAX_THEORY_SHIPS, MAX_FIT_LEN, newLineId, readShipBox, draftFromLines, linesBody,
  draftCounts, moveRow, dropIndex, rowSlots, expandRows, targetsFromCounts, linesFromSlots, guessRole,
  costRequest, costKey, compCost, textHash, SHORT_CODE_RE, fleetShareUrl, shortLinkNotice,
} from "./fleetCompLogic.js";
import { parseEftFitting } from "./doctrineLogic.js";
import { SHORT_CODE_RE as SERVER_SHORT_CODE_RE, parseShortPath } from "../../functions/_shortlinks.js";
import * as server from "../../functions/api/fleetcomp/_fleet.js";
import { DOZE_MS, DOZE_AFTER_MS, DORMANT_AFTER_MS, MAX_BACKOFF_MS } from "../lib/pollPacing.js";

const NOW = Date.parse("2026-10-22T18:00:00Z");

describe("vocabulary mirrors the server", () => {
  // A key only the client knows is a button the server will 400; a key only
  // the server knows is a fleet the client can't draw. Change them together.
  it("matches TANKS / SIZES / STYLES / ROLES, in order", () => {
    expect(TANKS).toEqual(server.TANKS);
    expect(SIZES).toEqual(server.SIZES);
    expect(STYLES).toEqual(server.STYLES);
    expect(ROLES).toEqual(server.ROLES);
  });
});

describe("pollDelay", () => {
  // Every poll is a Worker request against the free plan's 100k a day: one
  // sheet left visible at a flat 10s was ~13k of them.
  it("is brisk while in use, a minute once quiet, and stops when untouched", () => {
    expect(pollDelay({ quietMs: 0 })).toBe(POLL_MS);
    expect(pollDelay({ quietMs: DOZE_AFTER_MS - 1 })).toBe(POLL_MS);
    expect(pollDelay({ quietMs: DOZE_AFTER_MS })).toBe(DOZE_MS);
    expect(pollDelay({ quietMs: DORMANT_AFTER_MS })).toBeNull();
  });

  it("goes dormant for a fleet where nothing is going to change", () => {
    expect(pollDelay({ phase: "closed" })).toBeNull();
    expect(pollDelay({ phase: "past" })).toBeNull();
    expect(pollDelay({ phase: "upcoming" })).toBe(POLL_MS);
  });

  it("backs off on failures, capped", () => {
    expect(pollDelay({ failures: 1 })).toBe(POLL_MS * 2);
    expect(pollDelay({ failures: 2 })).toBe(POLL_MS * 4);
    expect(pollDelay({ failures: 10 })).toBe(MAX_BACKOFF_MS);
    expect(pollDelay({ quietMs: DOZE_AFTER_MS, failures: 3 })).toBe(MAX_BACKOFF_MS);
  });
});

describe("time", () => {
  it("phases a fleet by status and form-up", () => {
    expect(fleetPhase({ status: "closed", formUpAt: "2026-10-23T00:00:00Z" }, NOW)).toBe("closed");
    expect(fleetPhase({ status: "open", formUpAt: "2026-10-22T19:00:00Z" }, NOW)).toBe("upcoming");
    expect(fleetPhase({ status: "open", formUpAt: "2026-10-22T17:00:00Z" }, NOW)).toBe("live");
    expect(fleetPhase({ status: "open", formUpAt: null, createdAt: "2026-10-22T17:30:00Z" }, NOW)).toBe("live");
    const old = new Date(NOW - LIVE_WINDOW_MS - 60_000).toISOString();
    expect(fleetPhase({ status: "open", formUpAt: old }, NOW)).toBe("past");
    expect(fleetPhase({ status: "open", createdAt: old }, NOW)).toBe("past");
  });

  it("formats spans and EVE time", () => {
    expect(fmtSpan(80 * 60_000)).toBe("1h 20m");
    expect(fmtSpan(45 * 60_000)).toBe("45m");
    expect(fmtSpan(51 * 3600_000)).toBe("2d 3h");
    expect(fmtSpan(10_000)).toBe("<1m");
    expect(fmtEveTime("2026-10-22T19:05:00Z")).toMatch(/^19:05 EVE · Thu 22 Oct$/);
    expect(fmtEveTime(null)).toBeNull();
  });

  it("labels form-up in both directions, and its absence", () => {
    expect(formUpLabel({ formUpAt: "2026-10-22T19:20:00Z" }, NOW)).toBe("Forms up in 1h 20m");
    expect(formUpLabel({ formUpAt: "2026-10-22T17:30:00Z" }, NOW)).toBe("Formed up 30m ago");
    expect(formUpLabel({ formUpAt: null }, NOW)).toBe("No set form-up");
  });

  it("round-trips the form-up input as EVE time (UTC), whatever the browser's zone", () => {
    expect(eveInputToIso("2026-10-22T19:00")).toBe("2026-10-22T19:00:00.000Z");
    expect(isoToEveInput("2026-10-22T19:00:00.000Z")).toBe("2026-10-22T19:00");
    expect(eveInputToIso("nope")).toBeNull();
    expect(isoToEveInput(null)).toBe("");
    // Rounded up to the next five minutes.
    expect(quickFormUp(30, Date.parse("2026-10-22T18:02:00Z"))).toBe("2026-10-22T18:35");
  });
});

describe("roles", () => {
  it("groups by role with every role present", () => {
    const g = groupByRole([{ role: "logi" }, { role: "dps" }, { role: "nope" }]);
    expect(Object.keys(g)).toEqual(ROLES);
    expect(g.logi).toHaveLength(1);
    expect(g.tackle).toEqual([]);
  });

  it("only talks about need when a target was set", () => {
    expect(roleStatus(2, undefined)).toEqual({ text: "2", need: null, met: null });
    expect(roleStatus(1, 3)).toEqual({ text: "1 / 3", need: 2, met: false });
    expect(roleStatus(5, 2)).toEqual({ text: "5 / 2", need: 0, met: true });
  });

  it("hints are facts: targets short, and no logi once a gang has formed", () => {
    expect(compHints({ dps: 1, tackle: 0, ewar: 0, logi: 0, total: 1 }, { tackle: 2 }))
      .toEqual([{ tone: "warn", text: "Need 2 more Tackle" }]);
    expect(compHints({ dps: 3, tackle: 0, ewar: 0, logi: 0, total: 3 }, {})).toEqual([]);
    expect(compHints({ dps: 5, tackle: 0, ewar: 0, logi: 0, total: 5 }, {}))
      .toEqual([{ tone: "dim", text: "No logi yet" }]);
  });

  it("mirrors the server's removal rule", () => {
    const slot = { characterId: 2, addedById: 3 };
    const fleet = { createdById: 1 };
    // The overlap with the server's cheap check (pilot / slotter / creator) is
    // compared against the server function itself; the cluster and canManage
    // cases below are the client's deliberate widening, which the endpoint
    // backs with characterCluster and isLeader.
    const serverSlot = { character_id: 2, added_by_id: 3 };
    const serverFleet = { created_by_id: 1 };
    for (const meId of [1, 2, 3, 9]) {
      expect(canRemoveSlot(slot, { meId, fleet }))
        .toBe(server.slotCheapAccess(serverSlot, serverFleet, meId));
    }
    expect(canRemoveSlot(slot, { meId: 2, fleet })).toBe(true);
    expect(canRemoveSlot(slot, { meId: 3, fleet })).toBe(true);
    expect(canRemoveSlot(slot, { meId: 1, fleet })).toBe(true);
    expect(canRemoveSlot(slot, { meId: 9, myIds: [9, 2], fleet })).toBe(true);
    expect(canRemoveSlot(slot, { meId: 9, fleet, canManage: true })).toBe(true);
    expect(canRemoveSlot(slot, { meId: 9, myIds: [9], fleet })).toBe(false);
  });
});

describe("doctrine fits", () => {
  const doctrineFit = `[Thorax, Armor Brawl]
Magnetic Field Stabilizer II
Medium Armor Repairer II

Warp Scrambler II

Heavy Neutron Blaster II, Void M

Hammerhead II x5`;

  it("ignores ammo, drones, cargo, case and order", () => {
    const pilotFit = `[thorax, my copy]
Medium Armor Repairer II
Magnetic Field Stabilizer II
[Empty Rig slot]
warp scrambler ii
Heavy Neutron Blaster II, Null M
Nanite Repair Paste x20`;
    expect(fitSignature(pilotFit)).toBe(fitSignature(doctrineFit));
  });

  it("matches a library entry exactly, and nothing for a changed module", () => {
    const entries = [{ id: "a", doctrine: "ARMOR", name: "Thorax", fitting: doctrineFit }];
    expect(matchDoctrineFit(doctrineFit, entries)?.id).toBe("a");
    expect(matchDoctrineFit(doctrineFit.replace("Warp Scrambler II", "Warp Disruptor II"), entries)).toBeNull();
    expect(matchDoctrineFit(null, entries)).toBeNull();
    expect(fitSignature("Caracal")).toBeNull();
  });

  it("offers the fleet's doctrine first, and only entries with a fit", () => {
    const entries = [
      { id: 1, doctrine: "SHIELD", name: "Caracal", fitting: "[Caracal, x]" },
      { id: 2, doctrine: "ARMOR", name: "Thorax", fitting: "[Thorax, x]" },
      { id: 3, doctrine: "ARMOR", name: "Arbitrator", fitting: null },
    ];
    const opts = doctrineFitOptions(entries, "SHIELD");
    expect(opts.map((g) => g.doctrine)).toEqual(["SHIELD", "ARMOR"]);
    expect(opts[1].entries.map((e) => e.id)).toEqual([2]);
    expect(doctrineTags(entries)).toEqual(["ARMOR", "SHIELD"]);
  });
});

describe("coverage", () => {
  const brawler = `[Thorax, Brawl]
Medium Armor Repairer II
Warp Scrambler II
Stasis Webifier II
Heavy Neutron Blaster II, Void M
Heavy Neutron Blaster II, Void M
Hammerhead II x5`;
  const tackle = `[Atron, Tackle]
Warp Disruptor II
Warp Scrambler II
Small Ancillary Armor Repairer, Nanite Repair Paste`;
  const ewar = `[Maulus, Damps]
Remote Sensor Dampener II
Remote Sensor Dampener II
Target Painter II
Small Energy Neutralizer II`;
  const logi = `[Exequror, Logi]
Medium Remote Armor Repairer II
Medium Remote Armor Repairer II
Large Remote Shield Booster II
Remote Capacitor Transmitter II`;

  it("reads what a fit carries, and not what's in its cargo", () => {
    expect(fitCapabilities(brawler)).toMatchObject({ weapons: 2, scrams: 1, points: 1, webs: 1 });
    expect(fitCapabilities(tackle)).toMatchObject({ points: 2, disruptors: 1, weapons: 0 });
    expect(fitCapabilities(ewar)).toMatchObject({ damps: 2, painters: 1, neuts: 1 });
    expect(fitCapabilities(logi)).toMatchObject({ armorReps: 2, shieldReps: 1, capTransfers: 1 });
    expect(fitCapabilities(null).weapons).toBe(0);
  });

  it("doesn't count probe or bubble launchers as weapons", () => {
    const c = fitCapabilities("[Sabre, Bubbler]\nInterdiction Sphere Launcher I\nCore Probe Launcher I\n125mm Gatling AutoCannon II");
    expect(c.weapons).toBe(1);
    expect(c.bubbles).toBe(1);
  });

  it("counts a pilot by role OR by what their fit carries", () => {
    const slots = [
      { role: "dps", fit: brawler },           // damage + tackle (scram, web)
      { role: "tackle", fit: tackle },
      { role: "ewar", fit: ewar },
      { role: "logi", fit: logi },
      { role: "logi", fit: null },             // counted by role alone
    ];
    const c = fleetCoverage(slots, { tank: "armor" });
    expect(c.total).toBe(5);
    expect(c.fits).toBe(4);
    expect(c.damage.pilots).toBe(1);
    expect(c.tackle.pilots).toBe(2);
    expect(c.tackle.modules).toMatchObject({ points: 3, webs: 1 });
    expect(c.logi.pilots).toBe(2);
    expect(c.logi.share).toBeCloseTo(0.4);
    // The shield rep on an armor fleet's logi can't help it.
    expect(c.offTankReps).toBe(1);
  });

  it("is all zeros, not NaN, for an empty sheet", () => {
    const c = fleetCoverage([], { tank: "shield" });
    expect(c.damage.share).toBe(0);
    expect(c.total).toBe(0);
  });

  it("words module totals, skipping zeros", () => {
    expect(coverageDetail("tackle", { points: 3, webs: 1, bubbles: 0 })).toBe("3 points · 1 web");
    expect(coverageDetail("logi", { armorReps: 0, shieldReps: 0, capTransfers: 0 })).toBe("");
    expect(coverageDetail("nope", {})).toBe("");
  });

  it("names the hulls doing damage instead of counting guns", () => {
    const slots = [
      { role: "dps", shipName: "Ferox" },
      { role: "dps", shipName: "Thorax" },
      { role: "dps", shipName: "ferox" },              // a draft not saved yet: same hull
      { role: "tackle", fit: brawler },                 // its blasters count it; hull from the fit
      { role: "dps", shipName: null },                  // signed up with no ship
      { role: "logi", shipName: "Scythe" },             // no weapons, not DPS: not on the card
      { role: "dps", shipName: "Thorx", shipCheck: "unknown" },              // a typo, not a hull
      { role: "dps", shipName: "Warp Scrambler II", shipCheck: "not_ship" }, // a module, not a hull
    ];
    const d = fleetCoverage(slots, { tank: "armor" }).damage;
    expect(d.pilots).toBe(7);
    expect(d.hulls).toEqual([{ name: "Ferox", count: 2 }, { name: "Thorax", count: 2 }]);
    expect(d.unnamed).toBe(3);
    expect(d).not.toHaveProperty("modules");
  });

  it("doesn't put a drone boat on the Damage card unless it signed up as DPS", () => {
    // Drones are counted in Fleet DPS (the engine's ship DPS); here they don't
    // make a ship a damage ship — only the DPS role or a turret/launcher does.
    const ishtar = "[Ishtar, Drones]\nWarp Scrambler II\n\nOgre II x5\nHammerhead II x5";
    expect(fitCapabilities(ishtar).weapons).toBe(0);
    expect(fleetCoverage([{ role: "tackle", fit: ishtar }], { tank: "armor" }).damage.pilots).toBe(0);
    expect(fleetCoverage([{ role: "dps", fit: ishtar }], { tank: "armor" }).damage.hulls)
      .toEqual([{ name: "Ishtar", count: 1 }]);
  });

  it("words the damage hulls, most first, folding the tail", () => {
    const hulls = [{ name: "Ferox", count: 3 }, { name: "Thorax", count: 2 }, { name: "Vexor", count: 1 }, { name: "Rifter", count: 1 }];
    expect(hullDetail(hulls)).toBe("3 Ferox · 2 Thorax · 1 Vexor · +1 more");
    expect(hullDetail(hulls, { max: Infinity })).toBe("3 Ferox · 2 Thorax · 1 Vexor · 1 Rifter");
    expect(hullDetail(hulls.slice(0, 1), { unnamed: 2 })).toBe("3 Ferox · 2 with no known hull");
    expect(hullDetail([], { unnamed: 0 })).toBe("");
    expect(hullDetail(undefined)).toBe("");
  });
});

describe("fleetStats", () => {
  const fleet = { tank: "armor", targets: { logi: 2, tackle: 2 } };
  const doctrine = [{ doctrine: "ARMOR", fitting: "[Thorax, x]\nWarp Scrambler II" }];

  it("says nothing about size or tank when nobody gave a ship or a fit", () => {
    // Six pilots with no hull and no fit are not "0 over the cap" in green —
    // there is nothing to judge.
    const bare = Array.from({ length: 6 }, () => ({ role: "dps", fit: null, shipClass: null, fitTank: null, overSize: false }));
    const s = fleetStats(bare, fleet, doctrine);
    expect(s.pilots).toBe(6);
    expect(s.overSize).toBeNull();
    expect(s.offTank).toBeNull();
  });

  it("counts what the strip shows", () => {
    const slots = [
      { role: "dps", fit: "[Thorax, mine]\nWarp Scrambler II", shipClass: "Cruiser", fitTank: null },
      { role: "dps", fit: "[Raven, y]\nLarge Shield Extender II", shipClass: "Battleship", overSize: true, fitTank: "shield" },
      { role: "logi", fit: null, shipClass: "Cruiser" },
      { role: "tackle", fit: null, shipClass: "Frigate" },
    ];
    const s = fleetStats(slots, fleet, doctrine);
    expect(s.pilots).toBe(4);
    expect(s.wanted).toBe(4);
    expect(s.fitsShared).toBe(2);
    expect(s.onDoctrine).toBe(1);
    expect(s.overSize).toBe(1);
    expect(s.sized).toBe(4);
    expect(s.offTank).toBe(1);
    expect(s.tanked).toBe(1);
    expect(s.logiRatio).toBe(3);
    expect(s.hullMix).toEqual([
      { cls: "Frigate", count: 1 }, { cls: "Cruiser", count: 2 }, { cls: "Battleship", count: 1 },
    ]);
  });

  it("says 'nothing to measure' rather than zero", () => {
    const s = fleetStats([], { tank: "armor", targets: {} }, []);
    expect(s.fitsShared).toBeNull();
    expect(s.onDoctrine).toBeNull();
    expect(s.logiRatio).toBeNull();
    expect(s.wanted).toBeNull();
  });
});

describe("local time", () => {
  const iso = "2026-10-22T19:00:00Z";
  it("formats the form-up in a given zone and says when it differs from EVE", () => {
    const ny = fmtLocalTime(iso, { timeZone: "America/New_York", locale: "en-GB" });
    expect(ny.text).toMatch(/^15:00 .+ · Thu 22 Oct$/);
    expect(ny.same).toBe(false);
    const tokyo = fmtLocalTime(iso, { timeZone: "Asia/Tokyo", locale: "en-GB" });
    expect(tokyo.text).toMatch(/^04:00 .+ · Fri 23 Oct$/);   // the next day there
  });
  it("calls a zone on EVE's clock the same", () => {
    expect(fmtLocalTime(iso, { timeZone: "UTC", locale: "en-GB" }).same).toBe(true);
    // London is on GMT in December, BST in October.
    expect(fmtLocalTime("2026-12-05T19:00:00Z", { timeZone: "Europe/London", locale: "en-GB" }).same).toBe(true);
    expect(fmtLocalTime(iso, { timeZone: "Europe/London", locale: "en-GB" }).same).toBe(false);
  });
  it("is null with no time or a zone the browser can't format", () => {
    expect(fmtLocalTime(null)).toBeNull();
    expect(fmtLocalTime("nope")).toBeNull();
    expect(fmtLocalTime(iso, { timeZone: "Not/AZone" })).toBeNull();
  });
  it("writes Discord's timestamp markup", () => {
    expect(discordTime(iso)).toBe("<t:1792695600:f>");
    expect(discordTime(iso, "R")).toBe("<t:1792695600:R>");
    expect(discordTime(null)).toBeNull();
  });
});

describe("planFill", () => {
  const fitA = "[Thorax, Brawl]\nWarp Scrambler II";
  const fitB = "[Thorax, Kite]\nWarp Disruptor II";
  const lines = [
    { id: "a", role: "dps", count: 2, shipName: "Thorax", fit: fitA },
    { id: "b", role: "dps", count: 2, shipName: "Thorax", fit: fitB },
    { id: "c", role: "tackle", count: 1, shipName: null, fit: null },
  ];
  const slot = (characterId, role, shipName = null, fit = null) => ({ characterId, role, shipName, fit });

  it("counts each pilot toward one row: exact fit, then hull, then a no-ship row", () => {
    const rows = planFill(lines, [
      slot(1, "dps", "Thorax", fitB),        // exact → b
      slot(2, "dps", "thorax", null),        // hull → a (first with room)
      slot(3, "dps", "Thorax", fitA),        // exact → a
      slot(4, "tackle", "Atron", null),      // no hull row → the any-ship row
      slot(5, "logi", "Guardian", null),     // no logi row → nowhere
    ]);
    expect(rows.map((r) => [r.id, r.pilots.map((p) => p.characterId)])).toEqual([["a", [3, 2]], ["b", [1]], ["c", [4]]]);
    expect(rows.map((r) => [r.taken, r.full])).toEqual([[2, true], [1, false], [1, true]]);
  });

  it("stops a row at its count and never takes a pilot of another role", () => {
    const rows = planFill([{ id: "x", role: "dps", count: 1, shipName: "Thorax", fit: null }],
      [slot(1, "dps", "Thorax"), slot(2, "dps", "Thorax"), slot(3, "logi", "Thorax")]);
    expect(rows[0].pilots.map((p) => p.characterId)).toEqual([1]);
  });

  it("is empty without a plan, and puts a row's fit (else hull) in the box", () => {
    expect(planFill(null, [slot(1, "dps")])).toEqual([]);
    expect(planShipText(lines[0])).toBe(fitA);
    expect(planShipText({ shipName: "Atron", fit: null })).toBe("Atron");
    expect(planShipText(lines[2])).toBe("");
  });
});

describe("buildPingText", () => {
  it("writes what, when, who's still wanted, and the link", () => {
    const fleet = {
      name: "Saturday roam", tank: "armor", maxSize: "cruiser", style: "brawl",
      formUpAt: "2026-10-22T19:00:00Z", createdByName: "FC Pilot", targets: { logi: 2 }, doctrine: "ARMOR",
    };
    const text = buildPingText(fleet, { dps: 4, tackle: 1, ewar: 0, logi: 1, total: 6 }, { now: NOW, url: "https://x/?f=1" });
    expect(text).toContain("**Saturday roam** — Armor · ≤ Cruiser · Brawl");
    expect(text).toContain("Form-up 19:00 EVE");
    // Discord timestamps: each reader sees their own time zone, and a live countdown.
    const unix = Date.parse("2026-10-22T19:00:00Z") / 1000;
    expect(text).toContain(`your time <t:${unix}:f> (<t:${unix}:R>)`);
    expect(text).not.toContain("forms up in");
    expect(text).toContain("DPS 4 · Tackle 1 · EWAR 0 · Logi 1 / 2");
    expect(text).toContain("Need: 1 more Logi");
    expect(text).toContain("Doctrine: ARMOR");
    expect(text.endsWith("https://x/?f=1")).toBe(true);
  });
});

describe("fleet form", () => {
  const fleet = {
    name: "Roam", tank: "shield", maxSize: "frigate", style: "kite",
    formUpAt: "2026-10-21T19:00:00.000Z", doctrine: null, notes: null, targets: { logi: 1 },
  };

  it("round-trips a fleet through the form", () => {
    expect(bodyFromForm(formFromFleet(fleet))).toEqual({
      name: "Roam", tank: "shield", maxSize: "frigate", style: "kite",
      formUpAt: "2026-10-21T19:00:00.000Z", doctrine: null, notes: null, targets: { logi: 1 },
    });
  });

  it("defaults a new fleet sensibly", () => {
    expect(formFromFleet(null)).toMatchObject({ tank: "armor", maxSize: "cruiser", style: "brawl", formUp: "" });
  });

  it("sends only what changed — never re-sends yesterday's form-up", () => {
    const form = { ...formFromFleet(fleet), name: "Roam 2", targets: { dps: "", tackle: "2", ewar: "", logi: "1" } };
    expect(changedFields(fleet, form)).toEqual({ name: "Roam 2", targets: { tackle: 2, logi: 1 } });
    expect(changedFields(fleet, formFromFleet(fleet))).toEqual({});
  });
});

describe("theory comps", () => {
  const thorax = "[Thorax, Armor Brawl]\nMedium Armor Repairer II\n\nWarp Scrambler II\nStasis Webifier II\n\n"
    + "Heavy Neutron Blaster II, Void M\n".repeat(5).trim();
  const augoror = "[Augoror, Logi]\nLarge Remote Armor Repairer II\nLarge Remote Armor Repairer II";

  it("mirrors the server's bounds", () => {
    expect(MAX_LINES).toBe(server.MAX_LINES);
    expect(MAX_LINE_COUNT).toBe(server.MAX_LINE_COUNT);
    expect(MAX_THEORY_SHIPS).toBe(server.MAX_THEORY_SHIPS);
    expect(MAX_FIT_LEN).toBe(server.MAX_FIT_LEN);
  });

  it("makes row ids the server accepts", () => {
    const seq = [0.123456789, 0.987654321];
    const ids = seq.map((x) => newLineId(() => x));
    for (const id of ids) expect(server.LINE_ID_RE.test(id)).toBe(true);
    expect(ids[0]).not.toBe(ids[1]);
  });

  it("reads a ship box the way the server will", () => {
    expect(readShipBox("Thorax")).toEqual({ shipName: "Thorax", fit: null });
    expect(readShipBox(thorax)).toEqual({ shipName: "Thorax", fit: thorax });
    expect(readShipBox("  ")).toEqual({ shipName: null, fit: null });
    expect(readShipBox("Thorax\nVexor").shipName).toBeNull();
    for (const t of ["Thorax", thorax, ""]) {
      const srv = server.parseShipInput(t);
      expect(readShipBox(t)).toEqual({ shipName: srv.shipName, fit: srv.fit });
    }
  });

  it("round-trips rows between the API and the editor", () => {
    const saved = [
      { id: "a", role: "dps", count: 12, fit: thorax, shipName: "Thorax" },
      { id: "b", role: "tackle", count: 4, fit: null, shipName: "Atron" },
      { id: "c", role: "ewar", count: 1, fit: null, shipName: null },
    ];
    const draft = draftFromLines(saved);
    expect(draft.map((r) => r.ship)).toEqual([thorax, "Atron", ""]);
    expect(linesBody(draft)).toEqual([
      { id: "a", role: "dps", count: 12, ship: thorax },
      { id: "b", role: "tackle", count: 4, ship: "Atron" },
      { id: "c", role: "ewar", count: 1, ship: "" },
    ]);
    expect(server.validateLines(linesBody(draft)).error).toBeUndefined();
    expect(draftCounts(draft)).toEqual({ dps: 12, tackle: 4, ewar: 1, logi: 0, total: 17 });
  });

  it("moves one row to a new place, and hands back the same rows for a no-op", () => {
    const rows = [{ id: "t" }, { id: "d1" }, { id: "l" }, { id: "e" }, { id: "d2" }];
    // The case that asked for it: a second DPS row added at the bottom.
    expect(moveRow(rows, "d2", 2).map((r) => r.id)).toEqual(["t", "d1", "d2", "l", "e"]);
    expect(moveRow(rows, "t", 4).map((r) => r.id)).toEqual(["d1", "l", "e", "d2", "t"]);
    expect(moveRow(rows, "d2", -3).map((r) => r.id)).toEqual(["d2", "t", "d1", "l", "e"]);   // clamped
    expect(moveRow(rows, "l", 2)).toBe(rows);
    expect(moveRow(rows, "gone", 0)).toBe(rows);
    expect(moveRow(null, "x", 0)).toEqual([]);
    expect(rows.map((r) => r.id)).toEqual(["t", "d1", "l", "e", "d2"]);              // never mutated
  });

  it("lands a dragged row after every other row whose middle is above the pointer", () => {
    const mids = [50, 150, 250];
    expect(dropIndex(mids, 10)).toBe(0);
    expect(dropIndex(mids, 120)).toBe(1);
    expect(dropIndex(mids, 900)).toBe(3);
    expect(dropIndex([], 10)).toBe(0);
    expect(dropIndex(undefined, 10)).toBe(0);
  });

  // The list as drawn: rows top to bottom with a 6px gap, the dragged one
  // previewed in its tentative slot. Drives the pure halves exactly as
  // useRowDrag does on each pointer move.
  const otherMids = (rows, id) => {
    let top = 0;
    const mids = [];
    for (const r of rows) {
      if (r.id !== id) mids.push(top + r.h / 2);
      top += r.h + 6;
    }
    return mids;
  };
  const drag = (rows, id, ys) => {
    let preview = rows;
    return ys.map((y) => {
      const to = dropIndex(otherMids(preview, id), y);
      preview = moveRow(rows, id, to);
      return to;
    });
  };
  const range = (a, b) => Array.from({ length: Math.abs(b - a) + 1 }, (_, i) => a + (b > a ? i : -i));
  const monotonic = (xs, dir) => xs.every((x, i) => i === 0 || (dir > 0 ? x >= xs[i - 1] : x <= xs[i - 1]));

  it("settles when a short row crosses a tall one, in either direction", () => {
    // Measuring against the preview with the dragged row included flipped
    // slot on every pixel across a band half the height difference wide.
    const down = drag([{ id: "a", h: 50 }, { id: "b", h: 110 }], "a", range(25, 200));
    expect(monotonic(down, 1)).toBe(true);
    expect(down.at(-1)).toBe(1);
    const up = drag([{ id: "b", h: 200 }, { id: "a", h: 46 }], "a", range(229, 0));
    expect(monotonic(up, -1)).toBe(true);
    expect(up.at(-1)).toBe(0);
  });

  it("doesn't move a row for a 1px twitch on the lower half of its handle", () => {
    const rows = [{ id: "a", h: 46 }, { id: "b", h: 46 }, { id: "c", h: 46 }];
    expect(drag(rows, "a", [30, 29, 31, 30])).toEqual([0, 0, 0, 0]);
  });

  it("takes verdicts from the saved row only while it says the same thing", () => {
    const saved = [{ id: "a", role: "dps", count: 2, shipName: "Thorax", fit: null, shipTypeId: 627, shipClass: "Cruiser", overSize: false, fitTank: null, shipCheck: null }];
    const same = rowSlots([{ id: "a", role: "dps", count: 2, ship: "Thorax " }], saved)[0];
    expect(same).toMatchObject({ shipClass: "Cruiser", shipTypeId: 627, pending: false, count: 2, characterId: "a" });
    const typing = rowSlots([{ id: "a", role: "dps", count: 2, ship: "Vexor" }], saved)[0];
    expect(typing).toMatchObject({ shipName: "Vexor", shipClass: null, shipTypeId: null, pending: true });
    const empty = rowSlots([{ id: "z", role: "logi", count: 1, ship: "" }], saved)[0];
    expect(empty).toMatchObject({ characterName: "Any ship", pending: false });
  });

  it("matches a hull typed in any case to the spelling the server saved", () => {
    const saved = [{ id: "a", role: "dps", count: 2, shipName: "Thorax", fit: null, shipTypeId: 627, shipClass: "Cruiser", overSize: false, fitTank: null, shipCheck: null }];
    const lower = rowSlots([{ id: "a", role: "dps", count: 2, ship: "thorax" }], saved)[0];
    expect(lower).toMatchObject({ shipName: "Thorax", shipTypeId: 627, pending: false });
    // A fit is compared exactly, and a fit never matches a saved bare hull.
    const fitRow = rowSlots([{ id: "a", role: "dps", count: 2, ship: "[Thorax, Brawl]\nWarp Scrambler II" }], saved)[0];
    expect(fitRow).toMatchObject({ shipTypeId: null, pending: true });
    const savedFit = [{ ...saved[0], fit: "[Thorax, Brawl]\nWarp Scrambler II" }];
    expect(rowSlots([{ id: "a", role: "dps", count: 2, ship: "[Thorax, Brawl]\nWarp Scrambler II" }], savedFit)[0].pending).toBe(false);
    expect(rowSlots([{ id: "a", role: "dps", count: 2, ship: "[thorax, brawl]\nwarp scrambler ii" }], savedFit)[0].pending).toBe(true);
    expect(rowSlots([{ id: "a", role: "dps", count: 2, ship: "Thorax" }], savedFit)[0].pending).toBe(true);
  });

  it("expands rows into one stand-in per ship, sharing the row's id", () => {
    const rows = rowSlots([{ id: "a", role: "dps", count: 3, ship: thorax }, { id: "b", role: "logi", count: 1, ship: augoror }], []);
    const ships = expandRows(rows);
    expect(ships).toHaveLength(4);
    expect(ships.map((s) => s.characterId)).toEqual(["a", "a", "a", "b"]);
    // The pilot-shaped stats then count ships, not rows.
    expect(fleetStats(ships, { tank: "armor" }, []).logiRatio).toBe(3);
    expect(fleetCoverage(ships, { tank: "armor" }).logi.pilots).toBe(1);
  });

  it("turns counts into targets, capped like the form", () => {
    expect(targetsFromCounts({ dps: 120, tackle: 4, ewar: 0, logi: 3 })).toEqual({ dps: 99, tackle: 4, logi: 3 });
  });

  it("groups a sheet's pilots into rows, splitting big ones and saying what it dropped", () => {
    const pilots = [
      ...Array.from({ length: 3 }, () => ({ role: "dps", fit: thorax })),
      { role: "dps", shipName: "Vexor" },
      { role: "logi", fit: augoror },
      { role: "tackle" },
    ];
    let n = 0;
    const { lines, dropped } = linesFromSlots(pilots, () => (n++ + 1) / 1000);
    expect(dropped).toBe(0);
    expect(lines.map((l) => [l.role, l.count, l.ship.split("\n")[0]])).toEqual([
      ["dps", 3, "[Thorax, Armor Brawl]"], ["dps", 1, "Vexor"], ["tackle", 1, ""], ["logi", 1, "[Augoror, Logi]"],
    ]);
    expect(server.validateLines(lines).error).toBeUndefined();

    const big = linesFromSlots(Array.from({ length: 70 }, () => ({ role: "dps", shipName: "Rifter" })));
    expect(big.lines.map((l) => l.count)).toEqual([50, 20]);

    const many = linesFromSlots([
      ...Array.from({ length: 2 }, () => ({ role: "dps", shipName: "Thorax" })),
      ...Array.from({ length: MAX_LINES + 2 }, (_, i) => ({ role: "dps", shipName: `Hull ${i}` })),
    ]);
    expect(many.lines).toHaveLength(MAX_LINES);
    expect(many.dropped).toBe(3);
    expect(many.lines.some((l) => l.ship === "Thorax" && l.count === 2)).toBe(true);
  });

  it("guesses a role from what a fit carries", () => {
    expect(guessRole(augoror)).toBe("logi");
    expect(guessRole(thorax)).toBe("dps");
    expect(guessRole("[Atron, t]\nWarp Scrambler II\nStasis Webifier II\n" + "Light Neutron Blaster II\n".repeat(3))).toBe("tackle");
    expect(guessRole("[Malediction, i]\nWarp Disruptor II\n" + "Small Focused Pulse Laser II\n".repeat(3))).toBe("tackle");
    expect(guessRole("[Caracal, k]\n" + "Rapid Light Missile Launcher II\n".repeat(5))).toBe("dps");
    expect(guessRole("[Celestis, d]\nSensor Dampener II\nSensor Dampener II")).toBe("ewar");
    expect(guessRole(null)).toBe("dps");
  });

  it("prices each distinct fit once, and never claims a price it doesn't have", () => {
    const rows = rowSlots([
      { id: "a", role: "dps", count: 10, ship: thorax },
      { id: "b", role: "dps", count: 2, ship: thorax },
      { id: "c", role: "tackle", count: 3, ship: "Atron" },
      { id: "d", role: "ewar", count: 1, ship: "" },
      { id: "e", role: "logi", count: 2, ship: augoror },
    ], []);
    const req = costRequest(rows, parseEftFitting);
    expect(req.map((r) => r.key)).toEqual([costKey(rows[0]), "hull:atron", costKey(rows[4])]);
    expect(req[0].key.length).toBeLessThan(20);
    expect(req[1].items).toEqual([{ name: "Atron", qty: 1 }]);

    const prices = {
      [costKey(rows[0])]: { total: 100, missing: 0 },
      "hull:atron": { total: 10, missing: 0 },
      [costKey(rows[4])]: { total: 50, missing: 1 },
    };
    expect(compCost(rows, prices)).toEqual({ total: 1330, priced: 17, unpriced: 0, partial: 2, hullOnly: 3, noShip: 1 });
    expect(compCost(rows, {})).toMatchObject({ total: null, priced: 0, unpriced: 17 });
    expect(compCost([], {}).total).toBeNull();
  });

  it("prices a fitted module without the charge EFT writes on its line", () => {
    const [fit] = costRequest(rowSlots([{ id: "a", role: "dps", count: 1, ship: thorax }], []), parseEftFitting);
    const items = Object.fromEntries(fit.items.map((i) => [i.name, i.qty]));
    expect(items["Heavy Neutron Blaster II"]).toBe(5);
    expect(Object.keys(items).some((n) => n.includes(","))).toBe(false);
    expect(items.Thorax).toBe(1);
  });

  it("never prices a type that isn't a ship as one", () => {
    const saved = [{ id: "a", role: "dps", count: 12, shipName: "Tritanium", fit: null, shipTypeId: null, shipCheck: "not_ship" }];
    const rows = rowSlots([{ id: "a", role: "dps", count: 12, ship: "Tritanium" }], saved);
    expect(costRequest(rows, parseEftFitting)).toEqual([]);
    // Even with a price already on hand from before the verdict arrived.
    expect(compCost(rows, { "hull:tritanium": { total: 5, missing: 0 } })).toMatchObject({ total: null, unpriced: 12 });
  });

  it("hashes a text stably", () => {
    expect(textHash(thorax)).toBe(textHash(thorax));
    expect(textHash(thorax)).not.toBe(textHash(augoror));
    expect(textHash(null)).toBe(textHash(""));
  });
});

describe("fleetShareUrl", () => {
  const ID = "0b6f1a3e-2c1d-4c8e-9f00-000000000001";

  it("hands out the short /f/<code> link when the sheet has a code", () => {
    expect(fleetShareUrl("https://your-site.example", { id: ID, shortCode: "k7mx2qph" })).toBe("https://your-site.example/f/k7mx2qph");
  });

  it("falls back to the full link with no code, or one that isn't a code", () => {
    const full = `https://your-site.example/?tab=fleets&fleet=${ID}`;
    expect(fleetShareUrl("https://your-site.example", { id: ID, shortCode: null })).toBe(full);
    expect(fleetShareUrl("https://your-site.example", { id: ID })).toBe(full);
    expect(fleetShareUrl("https://your-site.example", { id: ID, shortCode: "../admin" })).toBe(full);
  });

  it("builds a link the Worker resolves to the same code (mirror of _shortlinks.js)", () => {
    expect(SHORT_CODE_RE.source).toBe(SERVER_SHORT_CODE_RE.source);
    const url = new URL(fleetShareUrl("https://your-site.example", { id: ID, shortCode: "k7mx2qph" }));
    expect(parseShortPath(url.pathname)).toEqual({ code: "k7mx2qph" });
  });

  it("is what Ping text carries", () => {
    const fleet = { id: ID, shortCode: "k7mx2qph", name: "Roam", tank: "armor", maxSize: "cruiser", style: "brawl", createdByName: "FC", targets: {} };
    const text = buildPingText(fleet, { total: 0 }, { url: fleetShareUrl("https://your-site.example", fleet) });
    expect(text.split("\n").at(-1)).toBe("https://your-site.example/f/k7mx2qph");
  });
});

describe("shortLinkNotice", () => {
  it("says a code matched nothing, with nothing to retry", () => {
    const n = shortLinkNotice("missing", null);
    expect(n.kind).toBe("missing");
    expect(n.text).toMatch(/doesn't match/);
    expect(n.retryHref).toBeNull();
  });

  it("says a failed lookup failed — not that the fleet is gone — and offers a retry", () => {
    const n = shortLinkNotice("failed", "k7mx2qph");
    expect(n.kind).toBe("failed");
    expect(n.text).toMatch(/still there/);
    expect(n.text).not.toMatch(/deleted/);
    expect(n.retryHref).toBe("/f/k7mx2qph");
  });

  it("never puts something that isn't a code into the retry link", () => {
    expect(shortLinkNotice("failed", "javascript:alert(1)")).toBeNull();
    expect(shortLinkNotice("failed", null)).toBeNull();
  });

  it("is null for no marker, or one it doesn't know", () => {
    expect(shortLinkNotice(null, null)).toBeNull();
    expect(shortLinkNotice("bogus", "k7mx2qph")).toBeNull();
  });

  it("reads the exact markers the Worker writes (mirror of shortLinkTarget)", async () => {
    const { shortLinkTarget } = await import("../../functions/_shortlinks.js");
    const read = (loc) => { const p = new URL(loc).searchParams; return shortLinkNotice(p.get("link"), p.get("linkCode")); };
    expect(read(shortLinkTarget("https://your-site.example", null)).kind).toBe("missing");
    expect(read(shortLinkTarget("https://your-site.example", null, { failedCode: "k7mx2qph" })).retryHref).toBe("/f/k7mx2qph");
  });
});

describe("sortPastFleets", () => {
  it("puts the most recently flown first, by form-up rather than posting time", () => {
    const fleets = [
      { id: "a", createdAt: "2026-10-01T10:00:00Z", formUpAt: "2026-10-03T19:00:00Z" },
      { id: "b", createdAt: "2026-09-20T10:00:00Z", formUpAt: "2026-10-10T19:00:00Z" }, // posted early, flown last
      { id: "c", createdAt: "2026-10-05T10:00:00Z", formUpAt: null }, // no form-up: counts from posting
    ];
    expect(sortPastFleets(fleets).map((f) => f.id)).toEqual(["b", "c", "a"]);
  });

  it("sinks a fleet with no usable time and leaves the input alone", () => {
    const fleets = [{ id: "x" }, { id: "y", createdAt: "2026-10-01T00:00:00Z" }];
    expect(sortPastFleets(fleets).map((f) => f.id)).toEqual(["y", "x"]);
    expect(fleets.map((f) => f.id)).toEqual(["x", "y"]);
    expect(sortPastFleets(null)).toEqual([]);
  });
});

describe("canEditSlotFit (0.125.0)", () => {
  const slot = { characterId: 5 };
  it("needs fit rights, and never offers it on your own characters", () => {
    expect(canEditSlotFit(slot, { meId: 1, canEditFits: true })).toBe(true);
    expect(canEditSlotFit(slot, { meId: 1, canEditFits: false })).toBe(false);
    expect(canEditSlotFit(slot, { meId: 5, canEditFits: true })).toBe(false);
    expect(canEditSlotFit(slot, { meId: 1, myIds: [5], canEditFits: true })).toBe(false);
    expect(canEditSlotFit(null, { meId: 1, canEditFits: true })).toBe(false);
  });
});
