import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import KillLookup, { LookupPage, LookupSearch, RankList, systemRow, WeeklyTrend } from "./KillLookup.jsx";
import { EntityList } from "./CorpPvpStats.jsx";
import { summarizeEntity, namedSummary } from "../../functions/api/killboard/_lookup.js";
import { normalizeMail } from "../../functions/api/killboard/_sources.js";

// Render smoke tests (react-dom/server, no jsdom), in the style of
// killboardRender.test.js: does the Lookup page actually paint — for a normal
// answer, for a source with no ISK values, and for each "couldn't look" state.
// The payload is built by the REAL server summary, so a field the page reads
// and the server stopped sending fails here.

const NOW = Date.parse("2026-11-10T00:00:00Z");
const ME = 1;
let id = 1;
const mail = (time, { loss = false, value = 1e8, ship = 587, friends = [], items } = {}) => normalizeMail({
  killmail_id: id++,
  killmail_time: time,
  solar_system_id: 30002813,
  victim: loss ? { character_id: ME, corporation_id: 10, alliance_id: 100, ship_type_id: ship, items } : { character_id: 9, corporation_id: 90, alliance_id: 900, ship_type_id: 24690 },
  attackers: loss
    ? [{ character_id: 5, corporation_id: 50, alliance_id: 500, ship_type_id: 24690, final_blow: true }]
    : [{ character_id: ME, corporation_id: 10, alliance_id: 100, ship_type_id: ship, final_blow: true }, ...friends],
}, { value });

const friend = { character_id: 2, corporation_id: 20, alliance_id: 200, ship_type_id: 587 };
const NAMES = { 2: "Friendly Pilot", 9: "Some Victim", 90: "Victim Corp", 200: "Friendly Alliance", 500: "Hostile Alliance", 5: "Killer" };
const TYPES = { 587: "Rifter", 24690: "Hurricane", 11969: "Arazu", 448: "Warp Scrambler II" };

function payload({ value = 1e8, extra = {} } = {}) {
  const mails = [
    ...Array.from({ length: 6 }, (_, i) => mail(new Date(NOW - (i + 1) * 3600000).toISOString(), { value, friends: i < 2 ? [friend] : [] })),
    mail("2026-11-08T03:00:00Z", { value, ship: 11969 }),
    mail("2026-11-07T03:00:00Z", { loss: true, value, items: [{ item_type_id: 448, flag: 19, quantity_destroyed: 1 }] }),
  ];
  const s = namedSummary(summarizeEntity({ mails, kind: "character", id: ME, now: NOW }), NAMES, TYPES);
  return {
    kind: "character", id: ME, name: "Target Pilot", ticker: null, memberCount: null, securityStatus: -4.31,
    corporation: { id: 10, name: "Target Corp" }, alliance: { id: 100, name: "Target Alliance" },
    source: "zkillboard", sourceLabel: "zKillboard", fetchedAt: new Date(NOW).toISOString(),
    ...s, ...extra,
  };
}
const render = (el) => renderToString(el);

describe("LookupPage", () => {
  const html = render(React.createElement(LookupPage, { data: payload(), onEnt: () => {}, onRefresh: () => {} }));

  it("names the entity and who they belong to", () => {
    expect(html).toContain("Target Pilot");
    expect(html).toContain("Target Corp");
    expect(html).toContain("Target Alliance");
    expect(html).toContain("sec status");
  });

  it("states how much it is looking at and where it came from", () => {
    expect(html).toContain("Last 8 killmails (7 kills, 1 loss), back to 7 Nov 2026.");
    expect(html).toContain("zKillboard");
  });

  it("shows the tags with their evidence, not as hover-only text", () => {
    expect(html).toContain("Mostly solo");
    expect(html).toContain("5 of 7 kills");
    expect(html).toMatch(/data-tone="threat"[^>]*>.*?Cyno.*?Arazu/);
    // Each tag says which family it belongs to, so the families can be colored apart.
    expect(html).toContain('data-tone="style"');
    expect(html).toContain('data-tone="space"');
  });

  it("lists ships, friends, enemies and the recent killmails", () => {
    expect(html).toContain("Ships flown");
    expect(html).toContain("Rifter");
    expect(html).toContain("Friendly Pilot");
    expect(html).toContain("Friendly Alliance");
    expect(html).toContain("Hostile Alliance");
    expect(html).toContain("Recent killmails");
    expect(html).toContain("https://zkillboard.com/kill/");
    expect(html.match(/>KILL</g)).toHaveLength(7);
    expect(html.match(/>LOSS</g)).toHaveLength(1);
  });

  it("draws the weekday × hour grid", () => {
    expect(html).toContain("When they fight");
  });

  it("holds the Refresh button until the hour is up, and says why", () => {
    const soon = new Date(Date.now() + 42 * 60000).toISOString();
    const waiting = render(React.createElement(LookupPage, { data: payload({ extra: { refreshAfter: soon } }), onRefresh: () => {} }));
    expect(waiting).toMatch(/<button[^>]*disabled[^>]*>↻ Refresh in 4[12]m/);
    const ready = render(React.createElement(LookupPage, { data: payload({ extra: { refreshAfter: new Date(Date.now() - 1000).toISOString() } }), onRefresh: () => {} }));
    expect(ready).toMatch(/<button[^>]*>↻ Refresh</);
    expect(ready).not.toMatch(/<button[^>]*disabled[^>]*>↻ Refresh/);
    // A stale copy can always be retried.
    const stale = render(React.createElement(LookupPage, { data: payload({ extra: { refreshAfter: soon, stale: true } }), onRefresh: () => {} }));
    expect(stale).not.toMatch(/<button[^>]*disabled[^>]*>↻ Refresh/);
  });

  it("shows a dash — never 0 ISK — when the source carries no values", () => {
    const noIsk = render(React.createElement(LookupPage, { data: payload({ value: null, extra: { source: "evekill", sourceLabel: "EVE-Kill" } }) }));
    expect(noIsk).toContain("not valued by this source");
    expect(noIsk).toContain("EVE-Kill");
    expect(noIsk).toContain("https://eve-kill.com/killmail/");
    expect(noIsk).not.toContain("0 ISK");
  });

  it("says a stale copy is stale", () => {
    const stale = render(React.createElement(LookupPage, { data: payload({ extra: { stale: true, cachedAt: "2026-11-09T00:00:00Z" } }) }));
    expect(stale).toContain("may be out of date");
  });

  it("says when it is only our own killboard, and links no outside mail", () => {
    const own = render(React.createElement(LookupPage, { data: payload({ extra: { ownDataOnly: true, source: "own", sourceLabel: "our own killboard" } }) }));
    expect(own).toContain("only what our own killboard holds");
    expect(own).not.toContain("https://zkillboard.com/kill/");
  });

  it("renders the degraded state as a notice, not an empty page of zeros", () => {
    const deg = render(React.createElement(LookupPage, { data: { kind: "alliance", id: 7, name: "Some Alliance", degraded: true }, onRefresh: () => {} }));
    expect(deg).toContain("Some Alliance");
    expect(deg).toContain("not the same as no kills");
    expect(deg).toContain("Try again");
    expect(deg).not.toContain("Kills");
  });

  it("says nothing is on record for an entity with no killmails", () => {
    const empty = namedSummary(summarizeEntity({ mails: [], kind: "corporation", id: 10, now: NOW }), {}, {});
    const out = render(React.createElement(LookupPage, { data: { kind: "corporation", id: 10, name: "Quiet Corp", ticker: "QUIET", memberCount: 3, source: "zkillboard", sourceLabel: "zKillboard", fetchedAt: new Date(NOW).toISOString(), ...empty } }));
    expect(out).toContain("No killmails on record");
    expect(out).toContain("[QUIET]");
    expect(out).toContain("3 members");
    expect(out).not.toContain("Recent killmails");
  });

  it("lists a group's most active pilots instead of a pilot's wingmen", () => {
    const mails = [normalizeMail({
      killmail_id: 999, killmail_time: "2026-11-08T03:00:00Z", solar_system_id: 30002813,
      victim: { character_id: 9, corporation_id: 90, ship_type_id: 587 },
      attackers: [{ character_id: 2, corporation_id: 20, alliance_id: 200, ship_type_id: 587, final_blow: true }],
    }, { value: 5 })];
    const s = namedSummary(summarizeEntity({ mails, kind: "alliance", id: 200, now: NOW }), NAMES, TYPES);
    const out = render(React.createElement(LookupPage, { data: { kind: "alliance", id: 200, name: "Friendly Alliance", source: "zkillboard", sourceLabel: "zKillboard", ...s } }));
    expect(out).toContain("Most active pilots");
    expect(out).toContain("Friendly Pilot");
    expect(out).not.toContain(">Flies with<");
  });
});

describe("KillLookup shell", () => {
  it("opens on the search box with instructions", () => {
    const html = render(React.createElement(KillLookup, { api: async () => ({}), ent: null, onEnt: () => {} }));
    expect(html).toContain("role=\"search\"");
    expect(html).toContain("exactly as it is spelled in game");
  });
  it("keeps the Look up button off until the name is long enough to exist", () => {
    expect(render(React.createElement(LookupSearch, { api: async () => ({}), onPick: () => {} }))).toMatch(/<button[^>]*disabled/);
    expect(render(React.createElement(LookupSearch, { api: async () => ({}), onPick: () => {}, initial: "Some Pilot" }))).not.toMatch(/<button[^>]*disabled/);
  });
});

describe("RankList", () => {
  it("makes a row a button only when it leads somewhere", () => {
    const rows = [{ key: 1, name: "Clickable", count: 3, onClick: () => {} }, { key: 2, name: "Plain", count: 1 }];
    const html = render(React.createElement(RankList, { title: "T", rows }));
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toContain("Plain");
  });
  it("says so when there is nothing to rank", () => {
    expect(render(React.createElement(RankList, { title: "T", rows: [], empty: "Nobody." }))).toContain("Nobody.");
  });
});

describe("Lookup additions (fits, gang, area, trend)", () => {
  const html = render(React.createElement(LookupPage, { data: payload(), onEnt: () => {} }));
  it("shows how they fit their most-lost hull, from the loss mail", () => {
    expect(html).toContain("How they fit it");
    expect(html).toContain("Warp Scrambler II");
    expect(html).toContain("1/1");
  });
  it("shows the hulls their gang flies", () => {
    expect(html).toContain("Flown alongside them");
  });
  it("says where they have been this week", () => {
    expect(html).toContain("Last 7 days:");
  });
  it("draws the weekly strip with a label per week, and leaves out a one-week sample", () => {
    const weeks = Array.from({ length: 8 }, (_, i) => ({ start: new Date(NOW - (i + 1) * 7 * 86400000).toISOString(), kills: i < 4 ? 5 : 1, losses: 1 }));
    const strip = render(React.createElement(WeeklyTrend, { weekly: { weeks } }));
    expect(strip).toContain("Per week");
    expect(strip).toMatch(/Week of [^<]*: 5 kills, 1 loss/);
    expect(strip).toContain("Busier:");
    expect(html).not.toContain("Per week"); // the payload's sample is one week long
  });
  it("says a source without fits has none, rather than drawing empty racks", () => {
    const p = payload();
    const noFits = { ...p, fits: p.fits.map((f) => ({ ...f, fitsRead: 0, racks: [] })) };
    expect(render(React.createElement(LookupPage, { data: noFits, onEnt: () => {} }))).toContain("doesn&#x27;t include the fits");
  });
});

describe("Where they fight rows", () => {
  it("wears each system's security color on its badge and bar, as PvP Discovery does", () => {
    const low = systemRow({ id: 1, name: "Kourmonen", region: "The Bleak Lands", security: 0.4, count: 40 });
    expect(low.badge.text).toBe("0.4");
    expect(low.color).toBe("#d77700");
    expect(low.tag).toBe("The Bleak Lands");
    expect(systemRow({ id: 2, name: "Jita", security: 0.946, count: 1 }).color).toBe("#48f0c0");
    expect(systemRow({ id: 3, name: "E-VKJV", security: -0.5, count: 1 }).color).toBe("#f00000");
    expect(systemRow({ id: 4, name: "Eszur", security: 0.2, count: 1 }).color).toBe("#f04800");
  });
  it("leaves an unknown security neutral rather than guessing a color", () => {
    const r = systemRow({ id: 5, name: null, security: null, count: 2 });
    expect(r.color).toBeNull();
    expect(r.badge.text).toBe("?");
    expect(r.name).toBe("System 5");
  });
  it("paints the security color into the rendered list", () => {
    const html = render(React.createElement(RankList, { title: "Where they fight", tone: "place", rows: [systemRow({ id: 1, name: "Auga", region: "Heimatar", security: 0.4, count: 3 })] }));
    expect(html).toContain("#d77700");
    expect(html).toContain("security 0.4");
    expect(html).toContain('data-tone="place"');
  });
});

describe("Matchups rows", () => {
  const rows = [{ kind: "alliance", id: 500, name: "Hostile Alliance", count: 4 }];
  it("open the Lookup when the Killboard passes a handler", () => {
    const html = render(React.createElement(EntityList, { title: "Kill us most", tone: "loss", rows, onLookup: () => {} }));
    expect(html).toContain("<button");
    expect(html).not.toContain("zkillboard.com");
  });
  it("still link out when there is none", () => {
    expect(render(React.createElement(EntityList, { title: "Kill us most", tone: "loss", rows }))).toContain("https://zkillboard.com/alliance/500/");
  });
});

describe("LookupPage — eyes-on additions", () => {
  it("puts the newest killmail under the name, with its system", () => {
    const html = render(React.createElement(LookupPage, { data: payload(), onEnt: () => {} }));
    expect(html).toContain("Last seen");
    expect(html).toMatch(/flying a Rifter, killed a Hurricane/);
    expect(html).toContain("ISK efficiency");
  });
  it("shows history with us, with a way into our own killmail", () => {
    const withUs = { theyKilled: { count: 2, isk: 3e8, lastAt: "2026-11-09T00:00:00Z", lastKillmailId: 42 }, weKilled: { count: 0, isk: 0, lastAt: null, lastKillmailId: null } };
    const html = render(React.createElement(LookupPage, { data: payload({ extra: { withUs } }), onEnt: () => {}, onKill: () => {} }));
    expect(html).toContain("History with us");
    expect(html).toContain("Killed 2 of ours");
    expect(html).toContain("never killed them");
    expect(html).toContain("open it");
  });
  it("says a side couldn't be checked instead of showing a clean record", () => {
    const html = render(React.createElement(LookupPage, { data: payload({ extra: { withUs: { theyKilled: null, weKilled: null } } }), onEnt: () => {} }));
    expect(html).toContain("Couldn&#x27;t check our killboard");
  });
  it("says our own side is ours instead of history with us", () => {
    const html = render(React.createElement(LookupPage, { data: payload({ extra: { us: "alliance" } }), onEnt: () => {} }));
    expect(html).toContain("This is our alliance.");
    expect(html).toContain(">Us<");
    expect(html).not.toContain("History with us");
  });
  it("leaves the panel off when the payload has none", () => {
    expect(render(React.createElement(LookupPage, { data: payload(), onEnt: () => {} }))).not.toContain("History with us");
  });
});
