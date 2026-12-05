import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import HunterToolkit, {
  StatusBar, HourNotice, TrackConsent, Situation, TargetsTable, Radar, TargetPanel,
  HostileActivity, Welcome, PvpIcon,
  RegionMap, RegionSelect, RegionWelcome, ViewSwitch,
} from "./HunterToolkit.jsx";

// First-paint mounts through react-dom/server (plain Node, no jsdom), the
// killboardRender.test.js pattern: a component that throws on first paint, or
// a section that silently renders nothing, ships green from helper tests
// alone. Each section is exported precisely so it can be mounted here with
// data — the page itself has none on first paint (it arrives by effect).

const auth = {
  isCorpMember: true,
  scopeTier: "member",
  eveAuth: { characterId: 1 },
  getAccessToken: async () => null,
  login: () => {},
};

const day = (last, prev, base = 40) => [...Array.from({ length: 22 }, () => base), prev, last];
const S = (o) => ({
  region: "Fountain", ship: 0, pod: 0, traffic: 10, trafficPrev: 12, sov: null, fw: null,
  ...o, npc: o.npc ?? day(o.last, o.prev),
});

// Real numbers from the D-Q04X radius, 26 Oct 2026, 20:00 → 21:00 EVE.
const SYSTEMS = [
  S({ id: 1, name: "D-Q04X", sec: -0.5, jumps: 0, parent: null, last: 32, prev: 71 }),
  S({ id: 2, name: "YZ-LQL", sec: -0.1, jumps: 1, parent: 1, last: 0, prev: 37, ship: 2, pod: 1 }),
  S({ id: 3, name: "I-CUVX", sec: -0.1, jumps: 2, parent: 2, last: 76, prev: 2 }),
  S({ id: 4, name: "J-RQMF", sec: -0.2, jumps: 3, parent: 3, last: 73, prev: 149, ship: 2, pod: 2 }),
  S({ id: 5, name: "TEG-SD", sec: -0.3, jumps: 4, parent: 4, last: 1200, prev: 908, sov: "The Initiative." }),
  S({ id: 6, name: "F-88PJ", sec: -0.9, jumps: 3, parent: 3, last: 2600, prev: 2560, sov: "The Initiative." }),
  S({ id: 7, name: "C-FER9", sec: -0.6, jumps: 2, parent: 1, last: 0, prev: 442 }),
  S({ id: 8, name: "LJ-TZW", sec: -0.2, jumps: 4, parent: 4, last: 148, prev: null, npc: [...Array(22).fill(30), null, 148] }),
];

const HOURS = {
  last: "2026-10-26T21:00:00.000Z",
  prev: "2026-10-26T20:00:00.000Z",
  missingPrev: false,
  waitingOnKills: false,
  newestTraffic: "2026-10-26T21:00:00.000Z",
  killsFetchedAt: "2026-10-26T21:14:00.000Z",
  trafficFetchedAt: "2026-10-26T21:13:00.000Z",
  nextExpected: "2026-10-26T22:09:07.000Z",
};

const DATA = {
  home: { id: 1, name: "D-Q04X", security: -0.5, region: "Fountain" },
  radius: 5,
  truncated: false,
  maxSystems: 400,
  hours: HOURS,
  systems: SYSTEMS,
  sovRefreshedAt: "2026-10-26T21:00:00.000Z",
  thera: { exits: [{ hub: "Thera", systemId: 99, systemName: "OX-RGN", region: "Outer Ring", jumps: 17 }] },
};
// Guests get the same payload as members (leadership's call, 2026-10-27).
const NO_HOURS = { ...DATA, hours: { ...HOURS, last: null, prev: null }, systems: SYSTEMS.map((s) => ({ ...s, ship: null, pod: null, npc: [], last: null, prev: null })) };

const tracking = { enabled: true, setEnabled: () => {}, systemId: 1, needsScope: false, lastSeenAt: null, failing: false };
// React separates adjacent text nodes with empty comments; strip them so
// assertions can read the text a pilot reads.
// No-break spaces (which keep "5 jumps" on one line) read as plain spaces.
const render = (el) => renderToString(el).replace(/<!-- -->/g, "").replace(/\u00a0/g, " ");
const noop = () => {};

// The page reads its view from the URL or this browser's last choice; with no
// window in Node, the remembered choice is the one to fake.
function withPrefs(prefs, fn) {
  const store = new Map(Object.entries(prefs).map(([k, v]) => [`conduit:hunter:${k}`, JSON.stringify(v)]));
  const prev = globalThis.localStorage;
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  try { return fn(); } finally { globalThis.localStorage = prev; }
}

describe("the page", () => {
  it("opens on the region view by default, offering Near me", () => {
    const html = render(React.createElement(HunterToolkit, { auth, onNavigate: noop }));
    expect(html).toContain("Hunter");
    expect(html).toContain("Which region?");
    expect(html).toContain("Near me");
    expect(html).not.toContain("Where are you?");
    // Whole region is listed first and is the one checked.
    expect(html).toMatch(/aria-checked="true"[^>]*>▦ Whole region[\s\S]*📍 Near me/);
  });

  it("mounts Near me with nothing chosen yet and says how to start, when that was used last", () => {
    const html = withPrefs({ view: "near" }, () => render(React.createElement(HunterToolkit, { auth, onNavigate: noop })));
    expect(html).toContain("Track me");
    expect(html).toContain("Where are you?");
  });

  it("mounts for a guest too", () => {
    const guest = { ...auth, isCorpMember: false, scopeTier: "guest" };
    expect(render(React.createElement(HunterToolkit, { auth: guest, onNavigate: noop }))).toContain("Which region?");
    const html = withPrefs({ view: "near" }, () => render(React.createElement(HunterToolkit, { auth: guest, onNavigate: noop })));
    expect(html).toContain("two permissions");
  });

  it("renders the crossed swords", () => {
    expect(render(React.createElement(PvpIcon, { title: "PvP" }))).toContain("aria-label=\"PvP\"");
  });
});

describe("status bar", () => {
  it("shows the hour, when it was read and when the next is due", () => {
    const html = render(React.createElement(StatusBar, {
      tracking, following: true, pinned: false, home: DATA.home, typed: "D-Q04X", onTyped: noop,
      onSubmitSystem: noop, suggestions: [], radius: 5, onRadius: noop, minNpc: 50, onMinNpc: noop,
      sens: "normal", onSens: noop, risingOnly: false, onRisingOnly: noop, hidePvp: false, onHidePvp: noop,
      alertMode: "off", onAlertMode: noop, hours: HOURS, nowMs: Date.parse("2026-10-26T21:40:00Z"),
    }));
    expect(html).toContain("Tracking");
    expect(html).toContain("21:00");
    expect(html).toContain("read 21:14");
    expect(html).toContain("next ~22:09");
    expect(html).toContain("aria-checked=\"true\"");
  });
});

describe("notices", () => {
  it("says nothing when there is nothing to say", () => {
    expect(render(React.createElement(HourNotice, { data: DATA, tracking, following: true, nowMs: Date.parse("2026-10-26T21:40:00Z") }))).toBe("");
  });

  it("explains the half-landed hour, the missing hour, J-space and the cap", () => {
    const html = render(React.createElement(HourNotice, {
      data: { ...DATA, truncated: true, hours: { ...HOURS, waitingOnKills: true, newestTraffic: "2026-10-26T22:00:00.000Z", missingPrev: true } },
      tracking: { ...tracking, failing: true, lastSeenAt: Date.parse("2026-10-26T21:40:00Z") },
      following: true,
      nowMs: Date.parse("2026-10-26T22:20:00Z"),
    }));
    expect(html).toContain("half in");
    expect(html).toContain("no reading for");
    expect(html).toContain("Location not updated");
    expect(html).toContain("nearest <b>400</b>");
    const wh = render(React.createElement(HourNotice, { data: { home: { name: "J151900" }, reason: "wormhole", systems: [], hours: null }, tracking }));
    expect(wh).toContain("wormhole space");
  });

  it("says why desktop alerts are off, never promising a sound that won't play", () => {
    const at = { data: DATA, tracking, following: true, nowMs: Date.parse("2026-10-26T21:40:00Z") };
    const desk = render(React.createElement(HourNotice, { ...at, alertBlocked: { mode: "desktop", reason: "denied" } }));
    expect(desk).toContain("blocked for this site");
    expect(desk).toContain("alerts are off");
    expect(desk).not.toContain("sound");
    const both = render(React.createElement(HourNotice, { ...at, alertBlocked: { mode: "both", reason: "reverted" } }));
    expect(both).toContain("only make a sound");
    expect(both).toContain("Pick Desktop again");
  });

  it("turns a 503 into the deploy message rather than an error", () => {
    const html = render(React.createElement(HourNotice, { error: "waiting on a database update", status: 503, tracking }));
    expect(html).toContain("waiting on a database update");
  });
});

describe("track consent", () => {
  it("names exactly the two scopes for a guest", () => {
    const html = render(React.createElement(TrackConsent, { guest: true, onContinue: noop, onCancel: noop }));
    expect(html).toContain("exactly two");
    expect(html).toContain("esi-location.read_location.v1");
    expect(html).toContain("esi-ui.write_waypoint.v1");
    expect(html).toContain("not your wallet");
  });

  it("tells a member on the guest door they'll sign in as a member", () => {
    const html = render(React.createElement(TrackConsent, { guest: false, scopeTier: "guest", onContinue: noop, onCancel: noop }));
    expect(html).toContain("sign in again as a member");
  });
});

describe("01 quick look", () => {
  it("counts over every system and names the top riser and the nearest Thera hole", () => {
    const html = render(React.createElement(Situation, { data: DATA, sens: "normal", narrow: false }));
    expect(html).toContain("Rising nearby");
    expect(html).toContain("TEG-SD");
    expect(html).toContain("F-88PJ");
    expect(html).toContain("Nearest Thera");
    expect(html).toContain("OX-RGN");
    expect(html).not.toContain("MEMBERS");
  });

  it("says nothing died only once a kills hour has been read", () => {
    const html = render(React.createElement(Situation, { data: NO_HOURS, sens: "normal", narrow: false }));
    expect(html).toContain("no reading yet");
    expect(html).not.toContain("0 ships");
  });

  it("shows the rising-by-distance strip on a phone", () => {
    const html = render(React.createElement(Situation, { data: DATA, sens: "normal", narrow: true }));
    expect(html).toContain("Rising by distance");
    expect(html).not.toContain("Nearest Thera");
  });

  // A tile's markup, and whether it is lit: tiles hold only spans, so the
  // nearest <div> before a label is its tile, and the next <div> ends it.
  const tileOf = (html, label) => {
    const start = html.lastIndexOf("<div", html.indexOf(label));
    const end = html.indexOf("<div", start + 1);
    return html.slice(start, end < 0 ? undefined : end);
  };
  const keyOf = (html, label) => /^<div[^>]*data-tile="(\w+)"/.exec(tileOf(html, label))?.[1] ?? null;
  const liveOf = (html, label) => /^<div[^>]*data-live="true"/.test(tileOf(html, label));

  it("gives every tile its own colour key", () => {
    const html = render(React.createElement(Situation, { data: DATA, sens: "normal", narrow: false }));
    const keys = ["Rising nearby", "Top riser", "Busiest", "PvP this hour", "Nearest Thera"].map((l) => keyOf(html, l));
    expect(keys).toEqual(["rising", "top", "busiest", "pvp", "thera"]);
    expect(new Set(keys).size).toBe(5);
  });

  it("lights a tile only while it has something to report", () => {
    const html = render(React.createElement(Situation, { data: DATA, sens: "normal", narrow: false }));
    for (const l of ["Rising nearby", "Top riser", "Busiest", "PvP this hour", "Nearest Thera"]) expect(liveOf(html, l)).toBe(true);
    expect(tileOf(html, "Top riser")).toContain("▲ +292");
    expect(tileOf(html, "Busiest")).toContain("steady");
  });

  it("reads quiet, not alarming, when nothing is rising and nothing died", () => {
    const calm = { ...DATA, systems: SYSTEMS.map((s) => ({ ...s, ship: 0, pod: 0, last: 40, prev: 40, npc: day(40, 40) })) };
    const html = render(React.createElement(Situation, { data: calm, sens: "normal", narrow: false }));
    expect(liveOf(html, "Rising nearby")).toBe(false);
    expect(liveOf(html, "Top riser")).toBe(false);
    expect(liveOf(html, "PvP this hour")).toBe(false);
    expect(liveOf(html, "Busiest")).toBe(true); // something busy at 40/h
  });

  it("names no busiest system when nothing in range has NPC kills", () => {
    const dead = { ...DATA, systems: SYSTEMS.map((s) => ({ ...s, ship: 0, pod: 0, last: 0, prev: 0, npc: day(0, 0) })) };
    const html = render(React.createElement(Situation, { data: dead, sens: "normal", narrow: false }));
    expect(liveOf(html, "Busiest")).toBe(false);
    expect(tileOf(html, "Busiest")).toContain("no NPC kills in range this hour");
  });

  it("says no comparison, never 'nothing rising', when the hour before is missing", () => {
    const gap = { ...DATA, hours: { ...HOURS, missingPrev: true }, systems: SYSTEMS.map((s) => ({ ...s, prev: null })) };
    const html = render(React.createElement(Situation, { data: gap, sens: "normal", narrow: false }));
    expect(html).not.toContain("nothing rising");
    expect(html).not.toContain(" vs ");
    expect(tileOf(html, "Rising nearby")).toContain("no comparison this hour");
    expect(tileOf(html, "Top riser")).toContain("no comparison this hour");
    expect(liveOf(html, "Rising nearby")).toBe(false);
    const phone = render(React.createElement(Situation, { data: gap, sens: "normal", narrow: true }));
    expect(phone).not.toContain("Rising by distance");
  });

  it("never lights PvP before a kills hour has been read", () => {
    const html = render(React.createElement(Situation, { data: NO_HOURS, sens: "normal", narrow: false }));
    expect(liveOf(html, "PvP this hour")).toBe(false);
  });

  it("flags a top riser that is already losing ships", () => {
    const hot = { ...DATA, systems: SYSTEMS.map((s) => (s.id === 5 ? { ...s, ship: 2, pod: 1 } : s)) };
    const html = render(React.createElement(Situation, { data: hot, sens: "normal", narrow: false }));
    expect(tileOf(html, "Top riser")).toContain("3 died here");
    const plain = render(React.createElement(Situation, { data: DATA, sens: "normal", narrow: false }));
    expect(tileOf(plain, "Top riser")).not.toContain("died");
  });
});

describe("02 hunting grounds", () => {
  const props = { data: DATA, auth, sens: "normal", minNpc: 50, risingOnly: false, hidePvp: false, selectedId: 5, onSelect: noop };

  it("groups the list and keeps Falling collapsed", () => {
    const html = render(React.createElement(TargetsTable, { ...props, narrow: false }));
    expect(html).toContain("Change vs 20:00");
    expect(html).toMatch(/Rising[\s\S]*TEG-SD[\s\S]*Steady[\s\S]*F-88PJ[\s\S]*Falling/);
    expect(html).toContain("▸ show");
    expect(html).toContain("C-FER9 −442");
    expect(html).toContain("No comparison");
    expect(html).toContain("was 2"); // I-CUVX, not "+3700%"
  });

  it("renders cards on a phone", () => {
    const html = render(React.createElement(TargetsTable, { ...props, narrow: true }));
    expect(html).toContain("NPC/h");
    expect(html).toContain("TEG-SD");
  });

  it("says so when nothing is rising", () => {
    const html = render(React.createElement(TargetsTable, { ...props, sens: "low", risingOnly: true, narrow: false }));
    expect(html).toContain("Nothing rising");
  });

  it("lists everything under No comparison when the hour before is missing", () => {
    const gap = { ...DATA, hours: { ...HOURS, missingPrev: true }, systems: SYSTEMS.map((s) => ({ ...s, prev: null })) };
    for (const narrow of [false, true]) {
      const html = render(React.createElement(TargetsTable, { ...props, data: gap, narrow }));
      expect(html).not.toContain("Nothing rising");
      expect(html).not.toContain("Change vs");
      expect(html).toContain("No comparison");
    }
  });
});

describe("03 radar", () => {
  it("draws home, rings and the rising systems' names", () => {
    const html = render(React.createElement(Radar, { data: DATA, sens: "normal", minNpc: 50, selectedId: 5, onSelect: noop }));
    expect(html).toContain("<svg");
    expect(html).toContain("YOU");
    expect(html).toContain("TEG-SD");
    expect(html).toContain("5j");
  });
});

describe("04 closer look", () => {
  it("explains a rising system and shows the route", () => {
    const html = render(React.createElement(TargetPanel, { data: DATA, auth, sens: "normal", selectedId: 5, onNavigate: noop }));
    expect(html).toContain("Rising");
    expect(html).toContain("NPC kills up 292");
    expect(html).toMatch(/D-Q04X[\s\S]*YZ-LQL[\s\S]*I-CUVX[\s\S]*J-RQMF[\s\S]*TEG-SD/);
    expect(html).toContain("died in <b>YZ-LQL</b>");
    expect(html).toContain("Set destination");
    expect(html).toContain("Nearest Thera hole");
  });

  it("labels the average by the hours it actually covers", () => {
    const short = { ...DATA, systems: SYSTEMS.map((s) => (s.id === 5 ? { ...s, npc: [...Array(21).fill(null), 800, 908, 1200] } : s)) };
    const html = render(React.createElement(TargetPanel, { data: short, auth, sens: "normal", selectedId: 5, onNavigate: noop }));
    expect(html).toContain("3 h average");
    expect(html).not.toContain("24 h average");
  });

  it("works nothing out across a missing hour", () => {
    const html = render(React.createElement(TargetPanel, { data: DATA, auth, sens: "normal", selectedId: 8, onNavigate: noop }));
    expect(html).toContain("no change can be worked out");
    expect(html).toContain("no reading");
  });

  it("asks for a pick when nothing is selected", () => {
    const html = render(React.createElement(TargetPanel, { data: DATA, auth, sens: "normal", selectedId: 999 }));
    expect(html).toContain("Pick a system");
  });
});

describe("05 fights nearby", () => {
  it("lists where ships died and marks the route", () => {
    const html = render(React.createElement(HostileActivity, { data: DATA, selectedId: 5, onSelect: noop }));
    expect(html).toContain("YZ-LQL");
    expect(html).toContain("on your route to TEG-SD");
  });

  it("doesn't say nobody died before a kills hour has been read", () => {
    const html = render(React.createElement(HostileActivity, { data: NO_HOURS, selectedId: 5, onSelect: noop }));
    expect(html).toContain("No reading");
    expect(html).not.toContain("No ships or pods died");
  });

  it("says so when nothing died", () => {
    const quiet = { ...DATA, systems: SYSTEMS.map((s) => ({ ...s, ship: 0, pod: 0 })) };
    expect(render(React.createElement(HostileActivity, { data: quiet, selectedId: 5, onSelect: noop }))).toContain("No ships or pods died");
  });
});

describe("section names", () => {
  // "Situation" read as too serious, and "Targets" beside "Target" was easy to
  // mix up, so the members picked these (2026-10-27).
  it("titles the five sections the way the members picked", () => {
    const titles = [
      render(React.createElement(Situation, { data: DATA, sens: "normal", narrow: false })),
      render(React.createElement(TargetsTable, { data: DATA, auth, sens: "normal", minNpc: 50, risingOnly: false, hidePvp: false, selectedId: 5, onSelect: noop, narrow: false })),
      render(React.createElement(Radar, { data: DATA, sens: "normal", minNpc: 50, selectedId: 5, onSelect: noop })),
      render(React.createElement(TargetPanel, { data: DATA, auth, sens: "normal", selectedId: 5, onNavigate: noop })),
      render(React.createElement(HostileActivity, { data: DATA, selectedId: 5, onSelect: noop })),
    ].map((html) => /<h2[^>]*>([^<]*)<\/h2>/.exec(html)?.[1]);
    expect(titles).toEqual(["Quick look", "Hunting grounds", "Radar", "Closer look", "Fights nearby"]);
  });

  it("titles the empty detail section the same way", () => {
    const html = render(React.createElement(TargetPanel, { data: DATA, auth, sens: "normal", selectedId: null, onNavigate: noop }));
    expect(html).toContain("Closer look");
    expect(html).not.toMatch(/>Target</);
  });
});

describe("welcome", () => {
  it("renders", () => {
    expect(render(React.createElement(Welcome, { onTrack: noop, guest: false }))).toContain("Track me");
  });
});

// ── Region view (0.116.0) ───────────────────────────────────────────────────
// The same rows as a region payload: no home, no jumps, a constellation and
// a map position each (Fountain-ish coordinates).
const XY = { 1: [376, 599], 2: [400, 560], 3: [430, 520], 4: [470, 480], 5: [520, 440], 6: [500, 400], 7: [340, 640], 8: [560, 420] };
const CONST = { 1: "Phoenix", 2: "Phoenix", 3: "Pegasus", 4: "Pegasus", 5: "Sagittarius", 6: "Pegasus", 7: "Phoenix", 8: "Sagittarius" };
const REGION_DATA = {
  scope: "region",
  region: { id: 10000058, name: "Fountain", space: "null", systems: SYSTEMS.length },
  focusSystemId: null,
  truncated: false,
  hours: HOURS,
  sovRefreshedAt: DATA.sovRefreshedAt,
  systems: SYSTEMS.map((s) => ({ ...s, jumps: null, parent: null, constellation: CONST[s.id], x: XY[s.id][0], y: XY[s.id][1] })),
  edges: [[1, 2], [2, 3], [3, 4], [4, 5], [3, 6], [1, 7], [4, 8]],
  thera: { holes: [{ hub: "Thera", systemId: 5, systemName: "TEG-SD", shipSize: "large", expiresAt: null }], fetchedAt: null },
};
const REGIONS = [
  { id: 10000058, name: "Fountain", space: "null" }, { id: 10000060, name: "Delve", space: "null" },
  { id: 10000002, name: "The Forge", space: "empire" },
];

describe("region view", () => {
  it("offers both views at the top of the page", () => {
    const html = render(React.createElement(ViewSwitch, { view: "region", onView: noop }));
    expect(html).toContain("Near me");
    expect(html).toContain("Whole region");
    expect(html).toMatch(/aria-checked="true"[^>]*>▦ Whole region/);
  });

  it("swaps You + Radius for Region + Systems in the status bar", () => {
    const html = render(React.createElement(StatusBar, {
      tracking, following: false, pinned: false, home: null, typed: "", onTyped: noop, onSubmitSystem: noop, suggestions: [],
      radius: 5, onRadius: noop, minNpc: 50, onMinNpc: noop, sens: "normal", onSens: noop, risingOnly: false, onRisingOnly: noop,
      hidePvp: false, onHidePvp: noop, alertMode: "off", onAlertMode: noop, hours: HOURS, nowMs: Date.parse("2026-10-26T21:40:00Z"),
      view: "region", regionName: "Fountain", regions: REGIONS, onRegion: noop, regionInfo: REGION_DATA.region,
    }));
    expect(html).toContain(">Region<");
    expect(html).toContain("Systems");
    expect(html).toContain("null-sec");
    expect(html).not.toContain("Track me");
    expect(html).not.toContain("Radius in jumps");
    expect(html).toMatch(/<optgroup label="Null-sec">[\s\S]*Fountain[\s\S]*<optgroup label="High &amp; low-sec">[\s\S]*The Forge/);
    expect(html).toContain("in this region");
  });

  it("keeps the chosen region in the picker before the list has loaded", () => {
    const html = render(React.createElement(RegionSelect, { value: "Fountain", regions: null, onChange: noop }));
    expect(html).toMatch(/<option value="Fountain"[^>]*>Fountain<\/option>/);
    expect(render(React.createElement(RegionSelect, { value: "", regions: REGIONS, onChange: noop }))).toContain("Pick a region");
    expect(render(React.createElement(RegionWelcome, { regions: REGIONS, onRegion: noop }))).toContain("no jump limit");
  });

  it("counts over the whole region and names places by constellation, not distance", () => {
    const html = render(React.createElement(Situation, { data: REGION_DATA, sens: "normal", narrow: false }));
    expect(html).toContain("8 systems in Fountain");
    expect(html).toContain("Rising in region");
    expect(html).not.toContain("Rising nearby");
    expect(html).toContain("Sagittarius constellation");
    expect(html).not.toContain("from you");
    expect(html).toContain("Thera in region");
    const phone = render(React.createElement(Situation, { data: REGION_DATA, sens: "normal", narrow: true }));
    expect(phone).not.toContain("Rising by distance");
  });

  it("lists by constellation instead of jumps", () => {
    const props = { data: REGION_DATA, auth, sens: "normal", minNpc: 50, risingOnly: false, hidePvp: false, selectedId: 5, onSelect: noop };
    const html = render(React.createElement(TargetsTable, { ...props, narrow: false }));
    expect(html).toContain("Constellation");
    expect(html).not.toContain(">Jumps<");
    expect(html).not.toContain("YOU");
    const cards = render(React.createElement(TargetsTable, { ...props, narrow: true }));
    expect(cards).toContain("Sagittarius");
    const none = render(React.createElement(TargetsTable, { ...props, sens: "low", risingOnly: true, narrow: false }));
    expect(none).toContain("Nothing rising in Fountain this hour.");
  });

  it("draws the region map with its gates, and no YOU or rings", () => {
    const html = render(React.createElement(RegionMap, { data: REGION_DATA, sens: "normal", minNpc: 50, selectedId: 5, onSelect: noop }));
    expect(html).toContain("Region map");
    expect(html).toContain("TEG-SD");
    expect((html.match(/<line /g) || []).length).toBe(REGION_DATA.edges.length);
    expect(html).not.toContain("YOU");
    expect(html).not.toContain(">1j<");
  });

  it("explains a system with no route, a waypoint button and the way to hunt from it", () => {
    const html = render(React.createElement(TargetPanel, { data: REGION_DATA, auth, sens: "normal", selectedId: 5, onNavigate: noop, onView: noop }));
    expect(html).toContain("Sagittarius constellation · Fountain");
    expect(html).not.toContain("Route &amp; risk");
    expect(html).toContain("Set destination");
    expect(html).toContain("Hunt around TEG-SD");
    expect(html).toContain("Thera hole in <b>TEG-SD</b> — this system");
    const near = render(React.createElement(TargetPanel, { data: DATA, auth, sens: "normal", selectedId: 5, onNavigate: noop, onView: noop }));
    expect(near).toContain("All of Fountain");
  });

  it("puts the most deaths first in Fights, without a route column", () => {
    const html = render(React.createElement(HostileActivity, { data: REGION_DATA, selectedId: 5, onSelect: noop }));
    expect(html).toContain("died in Fountain this hour");
    expect(html).toMatch(/J-RQMF[\s\S]*YZ-LQL/); // 4 deaths before 3
    expect(html).not.toContain("not on route");
    expect(html).toContain("kills on the Map");
  });

  it("titles the region map section like the others", () => {
    const html = render(React.createElement(RegionMap, { data: REGION_DATA, sens: "normal", minNpc: 50, selectedId: null, onSelect: noop }));
    expect(/<h2[^>]*>([^<]*)<\/h2>/.exec(html)?.[1]).toBe("Region map");
  });
});

describe("the page, region view", () => {
  it("opens on the region picker when the region view was used last", () => {
    const html = withPrefs({ view: "region" }, () => render(React.createElement(HunterToolkit, { auth, onNavigate: noop })));
    expect(html).toContain("Which region?");
    expect(html).toContain("across a region");
    expect(html).not.toContain("Where are you?");
  });

  it("skips the picker when Near me has hunted somewhere before — that system's region opens", () => {
    const html = withPrefs({ home: "D-Q04X" }, () => render(React.createElement(HunterToolkit, { auth, onNavigate: noop })));
    expect(html).not.toContain("Which region?");
    // The read (an effect) asks for D-Q04X; the endpoint answers with its region.
    expect(html).toMatch(/aria-label="Region"><option value="D-Q04X" selected="">/);
  });
});

describe("review fixes (0.116.0)", () => {
  const tileText = (html, label) => {
    const start = html.lastIndexOf("<div", html.indexOf(label));
    const end = html.indexOf("<div", start + 1);
    return html.slice(start, end < 0 ? undefined : end);
  };

  it("shows Thera as unknown, never 'no hole', when EVE-Scout couldn't be read — in both views", () => {
    const near = render(React.createElement(Situation, { data: { ...DATA, thera: null }, sens: "normal", narrow: false }));
    expect(tileText(near, "Nearest Thera")).toContain("no EVE-Scout reading");
    expect(tileText(near, "Nearest Thera")).not.toContain("no hole");
    const region = render(React.createElement(Situation, { data: { ...REGION_DATA, thera: null }, sens: "normal", narrow: false }));
    expect(tileText(region, "Thera in region")).toContain("no EVE-Scout reading");
    expect(tileText(region, "Thera in region")).not.toContain(">None<");
    expect(tileText(region, "Thera in region")).toContain(">—<");
    // A real empty answer still says so.
    const none = render(React.createElement(Situation, { data: { ...REGION_DATA, thera: { holes: [], total: 0 } }, sens: "normal", narrow: false }));
    expect(tileText(none, "Thera in region")).toContain("no Thera or Turnur hole here");
  });

  it("counts the holes the region has, not just the ones listed", () => {
    const data = { ...REGION_DATA, thera: { ...REGION_DATA.thera, total: 12 } };
    expect(tileText(render(React.createElement(Situation, { data, sens: "normal", narrow: false })), "Thera in region")).toContain("11 more");
  });

  it("never tells a screen reader '0 rising' when no change can be worked out", () => {
    const gap = (d) => ({ ...d, hours: { ...HOURS, missingPrev: true }, systems: d.systems.map((x) => ({ ...x, prev: null })) });
    const map = render(React.createElement(RegionMap, { data: gap(REGION_DATA), sens: "normal", minNpc: 50, selectedId: null, onSelect: noop }));
    expect(map).toContain("no comparison this hour");
    expect(map).not.toMatch(/aria-label="0 rising/);
    const radar = render(React.createElement(Radar, { data: gap(DATA), sens: "normal", minNpc: 50, selectedId: null, onSelect: noop }));
    expect(radar).toContain("no comparison this hour");
  });

  it("says when the region list couldn't be loaded, and offers to try again", () => {
    const html = render(React.createElement(RegionWelcome, { regions: null, onRegion: noop, error: "request failed, 502", onRetry: noop }));
    expect(html).toContain("load the list of regions (request failed, 502)");
    expect(html).toContain("Try again");
    expect(render(React.createElement(RegionWelcome, { regions: REGIONS, onRegion: noop, error: null }))).not.toContain("load the list of regions");
  });
});
