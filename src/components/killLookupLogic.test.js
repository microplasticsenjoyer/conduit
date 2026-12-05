import { describe, it, expect } from "vitest";
import {
  parseEnt, entParam, sameEnt, entityImage, entityName, cleanName, sampleLine, daysAgoText, gangText,
  mailUrl, outsideUrl, lookupNotice, spaceSplit, refreshWaitMs, waitText, LOOKUP_KINDS,
  trendSentence, recentAreaText, fitShare, rightNow, withUsLines, oursText, efficiencyText, efficiencyNote,
} from "./killLookupLogic.js";
import { mailUrl as serverMailUrl, LOOKUP_KINDS as SERVER_KINDS } from "../../functions/api/killboard/_sources.js";

describe("the &ent= param", () => {
  it("round-trips kind:id", () => {
    for (const kind of LOOKUP_KINDS) {
      expect(parseEnt(entParam({ kind, id: 99005338 }))).toEqual({ kind, id: 99005338 });
    }
  });
  it("is nothing for anything else", () => {
    for (const raw of [null, "", "character", "character:", "character:abc", "faction:5", "character:0", "character:5; drop", "5"]) {
      expect(parseEnt(raw)).toBeNull();
    }
    expect(entParam(null)).toBeNull();
    expect(entParam({ kind: "faction", id: 5 })).toBeNull();
    expect(entParam({ kind: "character", id: 0 })).toBeNull();
  });
  it("compares entities by kind and id", () => {
    expect(sameEnt({ kind: "character", id: 5 }, { kind: "character", id: "5" })).toBe(true);
    expect(sameEnt({ kind: "character", id: 5 }, { kind: "corporation", id: 5 })).toBe(false);
    expect(sameEnt(null, null)).toBe(true);
    expect(sameEnt(null, { kind: "character", id: 5 })).toBe(false);
  });
});

describe("mirrors of the server", () => {
  it("knows the same kinds", () => {
    expect(LOOKUP_KINDS).toEqual(SERVER_KINDS);
  });
  it("links a killmail to the same place", () => {
    for (const source of ["zkillboard", "evekill"]) expect(mailUrl(source, 123)).toBe(serverMailUrl(source, 123));
  });
});

describe("labels", () => {
  it("names an entity, or says what the bare id is", () => {
    expect(entityName({ id: 5, name: "Bob" }, "character")).toBe("Bob");
    expect(entityName({ id: 5, name: null }, "character")).toBe("Pilot 5");
    expect(entityName({ id: 7, kind: "alliance" })).toBe("Alliance 7");
  });
  it("picks a portrait for a pilot and a logo otherwise", () => {
    expect(entityImage("character", 5, 128)).toBe("https://images.evetech.net/characters/5/portrait?size=128");
    expect(entityImage("corporation", 5)).toBe("https://images.evetech.net/corporations/5/logo?size=64");
    expect(entityImage("alliance", 5)).toBe("https://images.evetech.net/alliances/5/logo?size=64");
  });
  it("links the entity's own page", () => {
    expect(outsideUrl("corporation", 5)).toBe("https://zkillboard.com/corporation/5/");
  });
  it("tidies a typed name", () => {
    expect(cleanName("  Some   Pilot ")).toBe("Some Pilot");
  });
});

describe("sampleLine", () => {
  it("says how many killmails and how far back", () => {
    expect(sampleLine({ count: 200, kills: 142, losses: 58, oldest: "2026-10-03T10:00:00Z" }))
      .toBe("Last 200 killmails (142 kills, 58 losses), back to 3 Oct 2026.");
  });
  it("handles singulars", () => {
    expect(sampleLine({ count: 1, kills: 0, losses: 1, oldest: "2026-10-03T10:00:00Z" }))
      .toBe("Last 1 killmail (0 kills, 1 loss), back to 3 Oct 2026.");
  });
  it("is null for an empty sample", () => {
    expect(sampleLine({ count: 0 })).toBeNull();
    expect(sampleLine(null)).toBeNull();
  });
});

describe("daysAgoText / gangText", () => {
  it("words a last-seen age, and keeps unknown as unknown", () => {
    expect(daysAgoText(0)).toBe("today");
    expect(daysAgoText(1)).toBe("yesterday");
    expect(daysAgoText(12)).toBe("12 days ago");
    expect(daysAgoText(90)).toBe("3 months ago");
    expect(daysAgoText(800)).toBe("2 years ago");
    expect(daysAgoText(null)).toBeNull();
  });
  it("prints a gang size, with a dash for none", () => {
    expect(gangText(4)).toBe("4");
    expect(gangText(4.5)).toBe("4.5");
    expect(gangText(null)).toBe("—");
  });
});

describe("lookupNotice", () => {
  it("shows the worst applicable notice, and none for a normal answer", () => {
    expect(lookupNotice({ sample: {} })).toBeNull();
    expect(lookupNotice(null)).toBeNull();
    expect(lookupNotice({ stale: true }).key).toBe("stale");
    expect(lookupNotice({ ownDataOnly: true, stale: true }).key).toBe("own");
    expect(lookupNotice({ degraded: true }).key).toBe("degraded");
  });
  it("never lets 'couldn't look' read as 'no kills'", () => {
    expect(lookupNotice({ degraded: true }).text).toMatch(/not the same as no kills/);
  });
});

describe("refreshWaitMs", () => {
  const now = Date.parse("2026-11-16T12:00:00Z");
  const due = (mins) => new Date(now + mins * 60000).toISOString();
  it("waits until the copy may be re-fetched", () => {
    expect(refreshWaitMs({ refreshAfter: due(42) }, now)).toBe(42 * 60000);
    expect(refreshWaitMs({ refreshAfter: due(-5) }, now)).toBe(0);
  });
  it("never holds back a retry when the sources failed", () => {
    for (const flag of ["stale", "ownDataOnly", "degraded"]) {
      expect(refreshWaitMs({ refreshAfter: due(42), [flag]: true }, now)).toBe(0);
    }
  });
  it("doesn't wait on a payload that carries no time", () => {
    expect(refreshWaitMs({}, now)).toBe(0);
    expect(refreshWaitMs(null, now)).toBe(0);
  });
  it("words the wait", () => {
    expect(waitText(42 * 60000)).toBe("42m");
    expect(waitText(41.2 * 60000)).toBe("42m");
    expect(waitText(30000)).toBe("under a minute");
  });
});

describe("spaceSplit", () => {
  it("shares out the killmails we could place, biggest first", () => {
    expect(spaceSplit({ high: 1, low: 3, null: 0, wh: 0, unknown: 6 })).toEqual([
      { key: "low", label: "Low-sec", count: 3, share: 0.75 },
      { key: "high", label: "High-sec", count: 1, share: 0.25 },
    ]);
  });
  it("is empty when nothing could be placed", () => {
    expect(spaceSplit({ high: 0, low: 0, null: 0, wh: 0, unknown: 4 })).toEqual([]);
    expect(spaceSplit(null)).toEqual([]);
  });
});

describe("trendSentence", () => {
  const w = (n) => ({ kills: n, losses: 0 });
  it("needs two full spans to compare", () => {
    expect(trendSentence([w(1), w(1), w(1)])).toBeNull();
  });
  it("reads busier, quieter and steady with the figures", () => {
    expect(trendSentence([w(5), w(5), w(5), w(5), w(1), w(1), w(1), w(1)])).toEqual({ tone: "up", text: "Busier: 20 killmails in the last 4 weeks, 4 in the 4 before" });
    expect(trendSentence([w(0), w(1), w(0), w(0), w(3), w(3), w(3), w(3)]).tone).toBe("down");
    expect(trendSentence([w(3), w(3), w(3), w(3), w(3), w(3), w(3), w(2)]).tone).toBe("flat");
    expect(trendSentence(Array(8).fill(w(0))).tone).toBe("quiet");
  });
});

describe("recentAreaText", () => {
  const usual = [{ name: "The Bleak Lands", count: 60 }];
  it("says moved only on enough mails in another region", () => {
    const r = recentAreaText({ days: 7, count: 12, regions: [{ name: "Heimatar", count: 10 }, { name: "Metropolis", count: 2 }] }, usual);
    expect(r).toEqual({ moved: true, text: "Last 7 days: Heimatar 10 · Metropolis 2", usual: "The Bleak Lands" });
    expect(recentAreaText({ days: 7, count: 2, regions: [{ name: "Heimatar", count: 2 }] }, usual).moved).toBe(false);
    expect(recentAreaText({ days: 7, count: 9, regions: [{ name: "The Bleak Lands", count: 9 }] }, usual).moved).toBe(false);
  });
  it("names the date on a stale copy instead of saying \"last\"", () => {
    expect(recentAreaText({ days: 7, count: 0, regions: [] }, usual, 3, "1 Nov 2026").text).toBe("Nothing in the 7 days before 1 Nov 2026.");
    expect(recentAreaText({ days: 7, count: 2, regions: [{ name: "Heimatar", count: 2 }] }, usual, 3, "1 Nov 2026").text).toBe("7 days before 1 Nov 2026: Heimatar 2");
  });
  it("says a quiet week in words", () => {
    expect(recentAreaText({ days: 7, count: 0, regions: [] }, usual).text).toBe("Nothing in the last 7 days.");
    expect(recentAreaText(undefined, usual)).toBeNull();
  });
});

describe("fitShare", () => {
  it("states the share of fits read and marks the common modules", () => {
    expect(fitShare({ fits: 3 }, 5)).toEqual({ text: "3/5", common: true });
    expect(fitShare({ fits: 1 }, 5)).toEqual({ text: "1/5", common: false });
  });
});

describe("rightNow — the newest killmail as one line", () => {
  const sys = { id: 1, name: "Amamake", region: "Heimatar", security: 0.4 };
  it("says what they flew and what they killed", () => {
    const r = rightNow([{ killmailId: 5, time: "2026-11-26T10:00:00Z", isLoss: false, flownName: "Federation Navy Comet", victim: { shipName: "Venture" }, system: sys, solo: true, attackerCount: 1 }]);
    expect(r).toMatchObject({ isLoss: false, text: "flying a Federation Navy Comet, killed a Venture", gang: "solo", system: sys, killmailId: 5 });
  });
  it("picks the right article and reads a loss as a loss", () => {
    expect(rightNow([{ isLoss: false, flownName: "Arazu", victim: { shipName: "Orca" }, attackerCount: 4 }]).text).toBe("flying an Arazu, killed an Orca");
    const loss = rightNow([{ isLoss: true, victim: { shipName: "Loki" }, attackerCount: 9 }]);
    expect(loss.text).toBe("lost a Loki");
    expect(loss.gang).toBeNull();
  });
  it("copes with what the mail doesn't say", () => {
    expect(rightNow([{ isLoss: false, victim: {} }]).text).toBe("on a kill");
    expect(rightNow([{ isLoss: false, victim: {}, system: { id: 9, name: null } }]).system).toBeNull();
  });
  it("is null with no killmail", () => {
    expect(rightNow([])).toBeNull();
    expect(rightNow(undefined)).toBeNull();
  });
});

describe("withUsLines — history with us", () => {
  const fmtIsk = (n) => `${n / 1e6}M`;
  const fmtDay = () => "20 Nov 2026";
  it("states both sides with ISK and the last date", () => {
    const l = withUsLines({ theyKilled: { count: 3, isk: 9e7, lastAt: "2026-11-20T00:00:00Z", lastKillmailId: 7 }, weKilled: { count: 1, isk: null, lastAt: "2026-11-01T00:00:00Z", lastKillmailId: 8 } }, { fmtIsk, fmtDay });
    expect(l.they).toMatchObject({ tone: "loss", text: "Killed 3 of ours", isk: "90M", last: "20 Nov 2026", lastKillmailId: 7 });
    expect(l.we).toMatchObject({ tone: "kill", text: "We killed them once", isk: null });
    expect(l.none).toBe(false);
  });
  it("a clean record is said as one", () => {
    const zero = { count: 0, isk: 0, lastAt: null, lastKillmailId: null };
    expect(withUsLines({ theyKilled: zero, weKilled: zero }).none).toBe(true);
  });
  it("a side we couldn't read is never a clean record", () => {
    const l = withUsLines({ theyKilled: null, weKilled: { count: 0 } });
    expect(l.they).toMatchObject({ tone: "unknown", count: null });
    expect(l.none).toBe(false);
  });
  it("is null when the payload carries none (our own corp)", () => {
    expect(withUsLines(undefined)).toBeNull();
  });
});

describe("efficiencyText", () => {
  it("rounds to a whole percent and keeps unknown as null", () => {
    expect(efficiencyText(77.6)).toBe("78%");
    expect(efficiencyText(0)).toBe("0%");
    expect(efficiencyText(null)).toBeNull();
  });
  it("never rounds away the other side", () => {
    expect(efficiencyText(99.7)).toBe(">99%");
    expect(efficiencyText(0.4)).toBe("<1%");
    expect(efficiencyText(100)).toBe("100%");
  });
  it("says why there is no figure", () => {
    expect(efficiencyNote({ efficiency: 50, iskDestroyed: 1, iskLost: 1 })).toBe("destroyed ÷ total");
    expect(efficiencyNote({ efficiency: null, iskDestroyed: null, iskLost: 5 })).toBe("not valued by this source");
    expect(efficiencyNote({ efficiency: null, iskDestroyed: 0, iskLost: 0 })).toBe("no ISK either way");
  });
});

describe("oursText — our own side", () => {
  it("names each relation the server sends", () => {
    expect(oursText("alliance")).toBe("This is our alliance.");
    expect(oursText("corporation")).toBe("This is our corporation.");
    expect(oursText("member")).toMatch(/our corporation/);
    expect(oursText("alliancePilot")).toMatch(/pilot in our alliance/);
    expect(oursText("allianceCorp")).toMatch(/corporation in our alliance/);
  });
  it("is null for anyone else or an unknown value", () => {
    expect(oursText(null)).toBeNull();
    expect(oursText(undefined)).toBeNull();
    expect(oursText("enemy")).toBeNull();
  });
});
