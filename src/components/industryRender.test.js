import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import Industry, { CorpWallets, PlexVaults } from "./Industry.jsx";
import NetWorthChart from "./NetWorthChart.jsx";
import MyCharacters from "./MyCharacters.jsx";

// Render smoke tests in the style of fundRender / killboardRender: react-dom
// /server in plain Node, no jsdom. They catch what pure helper tests
// structurally cannot — a hook-ordering slip, an effect whose dependency array
// references a state variable declared further down, or a component that throws
// on first paint. The Killboard's Highlights showcase once shipped unable to
// render at all with every pure test green.
//
// NetWorthChart gets its own direct mount for exactly that reason: data arrives
// by effect, so under renderToString the tab only ever shows its skeleton, and
// a chart that threw on first paint would ship green.

const auth = { getAccessToken: async () => "token", authorizeCharacterToken: () => {} };

describe("Industry tab", () => {
  it("renders without throwing", () => {
    expect(() => renderToString(React.createElement(Industry, { auth }))).not.toThrow();
  });

  it("states who can see this ON FIRST PAINT, not after the data loads", () => {
    // The whole adoption argument rests on this arriving before the member is
    // asked for five new ESI permissions — so it must not be behind a loaded
    // payload, which is the state this render is.
    const html = renderToString(React.createElement(Industry, { auth }));
    expect(html).toMatch(/leadership cannot see/i);
  });

  it("offers every sub-tab from the first paint", () => {
    const html = renderToString(React.createElement(Industry, { auth }));
    for (const label of ["Net worth", "Assets", "Blueprints", "Jobs", "Shared pool"]) {
      expect(html).toContain(label);
    }
  });

  // ── 0.108.0: a paid guest with the Industry add-on ──────────────────────
  it("gives a guest their own sub-tabs but not the corp's shared pool", () => {
    const html = renderToString(React.createElement(Industry, { auth, corpMember: false }));
    for (const label of ["Net worth", "Assets", "Blueprints", "Jobs"]) {
      expect(html).toContain(label);
    }
    expect(html).not.toContain("Shared pool");
  });

  it("still tells a guest, on first paint, that leadership cannot see this", () => {
    const html = renderToString(React.createElement(Industry, { auth, corpMember: false }));
    expect(html).toMatch(/leadership cannot see/i);
    // …without pointing them at a pool they do not have.
    expect(html).not.toMatch(/shared blueprint pool/i);
  });
});

describe("NetWorthChart", () => {
  const series = [
    { date: "2026-09-01", total: 980e9, carried: false },
    { date: "2026-09-02", total: 995e9, carried: true },
    { date: "2026-09-03", total: 1010e9, carried: false },
  ];

  it("renders a series without throwing", () => {
    expect(() => renderToString(React.createElement(NetWorthChart, { series }))).not.toThrow();
  });

  it("says the axis is not zero-based when the floor is lifted", () => {
    // Load-bearing, not a footnote: a lifted axis makes a 2% wobble look like a
    // collapse, and the caption is the only thing that stops it misleading.
    const html = renderToString(React.createElement(NetWorthChart, { series }));
    expect(html).toMatch(/does not start at zero/i);
  });

  it("omits the caption when the axis really does start at zero", () => {
    const html = renderToString(React.createElement(NetWorthChart, {
      series: [
        { date: "2026-09-01", total: 0 },
        { date: "2026-09-02", total: 500 },
        { date: "2026-09-03", total: 1000 },
      ],
    }));
    expect(html).not.toMatch(/does not start at zero/i);
  });

  it("asks for more readings rather than drawing a one-point trend", () => {
    const html = renderToString(React.createElement(NetWorthChart, {
      series: [{ date: "2026-09-01", total: 100 }],
    }));
    expect(html).toMatch(/two days/i);
  });

  it("survives an empty or absent series", () => {
    expect(() => renderToString(React.createElement(NetWorthChart, { series: [] }))).not.toThrow();
    expect(() => renderToString(React.createElement(NetWorthChart, {}))).not.toThrow();
  });
});

describe("MyCharacters", () => {
  it("renders without throwing", () => {
    expect(() => renderToString(React.createElement(MyCharacters, { auth }))).not.toThrow();
  });

  it("puts the privacy answer BEFORE the add button", () => {
    // Ordering is the point, not a style choice — see the component header.
    const html = renderToString(React.createElement(MyCharacters, { auth }));
    const privacy = html.search(/only you can see/i);
    const button = html.indexOf("Add a character");
    expect(privacy).toBeGreaterThan(-1);
    expect(button).toBeGreaterThan(-1);
    expect(privacy).toBeLessThan(button);
  });

  it("names exactly what EVE will ask for", () => {
    // A member deciding whether to click should not have to reach the consent
    // screen to find out what is on it.
    const html = renderToString(React.createElement(MyCharacters, { auth }));
    for (const word of ["assets", "wallet", "blueprints", "industry jobs", "market orders"]) {
      expect(html.toLowerCase()).toContain(word);
    }
  });

  it("states the blueprint-sharing contract verbatim", () => {
    const html = renderToString(React.createElement(MyCharacters, { auth }));
    expect(html).toMatch(/assets, wallet and net worth are never shared/i);
  });

  it("says the authorization is still finishing when a grant is mid-return", () => {
    // App.jsx routes the member back here the moment the SSO callback is
    // recognised, which is two round trips before the character row can exist.
    // Without this line they arrive at the list they just tried to add to,
    // unchanged, under a button they just pressed — which reads as failure.
    const html = renderToString(React.createElement(MyCharacters, {
      auth: { ...auth, grantPending: "character" },
    }));
    expect(html).toMatch(/Finishing authorization/i);
    expect(html).toMatch(/disabled/);
  });

  it("does not claim a grant is in flight when none is", () => {
    const html = renderToString(React.createElement(MyCharacters, { auth }));
    expect(html).not.toMatch(/Finishing authorization/i);
  });

  it("says what tracking off does, and that it is not a Remove", () => {
    // The two switches act on different audiences — Tracking on what the SITE
    // reads, Share blueprints on what other MEMBERS see — and a member turning
    // reading off needs to know the filing survives it, since that filing is
    // the one thing leadership reads.
    const html = renderToString(React.createElement(MyCharacters, { auth }));
    expect(html).toMatch(/stays filed under your main/i);
    expect(html).toMatch(/switch it back on without approving again/i);
  });
});

describe("MyCharacters for a guest (0.108.0)", () => {
  const render = () => renderToString(React.createElement(MyCharacters, { auth, guest: true }));

  it("renders without throwing", () => {
    expect(render).not.toThrow();
  });

  it("keeps the privacy answer before the add button for guests too", () => {
    const html = render();
    const privacy = html.search(/only you can see/i);
    expect(privacy).toBeGreaterThan(-1);
    expect(privacy).toBeLessThan(html.indexOf("Add a character"));
  });

  it("does not offer or describe blueprint sharing", () => {
    // The pool is corp capability; a guest's opt-in could reach nobody.
    const html = render();
    expect(html).not.toMatch(/share blueprints/i);
    expect(html).not.toMatch(/visible to every corp member/i);
  });

  it("says reading depends on the guest grant, and what a lapse does", () => {
    const html = render();
    expect(html).toMatch(/while your guest access includes Industry/i);
    expect(html).toMatch(/renewing picks them back up/i);
  });

  it("does not talk about SRP claims to someone who has none", () => {
    expect(render()).not.toMatch(/SRP/);
  });
});

// ── PLEX vault + corp wallets (0.111.0) ─────────────────────────────────────
// Mounted directly: inside the Overview they render only after an effect has
// fetched, and renderToString never runs effects.

describe("CorpWallets", () => {
  const list = [{
    corporationId: 98000002, corporationName: "Alt Holdings", ticker: "ALTH",
    balance: 12_300_000_000, capturedOn: "2026-10-07", capturedAt: null, counted: true,
    characters: [{ characterId: 2, characterName: "Alt One", counting: true }],
  }];

  it("lists a readable corp with its balance and who reads it", () => {
    const html = renderToString(React.createElement(CorpWallets, { auth, list, onChanged: () => {} }));
    expect(html).toContain("Alt Holdings");
    expect(html).toContain("ALTH");
    expect(html).toContain("Alt One");
  });

  it("says the main corp's wallet is never counted, list or no list", () => {
    for (const l of [list, []]) {
      const html = renderToString(React.createElement(CorpWallets, { auth, list: l, onChanged: () => {} }));
      expect(html.replace(/&#x27;|&rsquo;|’/g, "'").toLowerCase()).toContain("main corporation's wallet is never");
    }
  });

  it("tells a member with none how to add one", () => {
    const html = renderToString(React.createElement(CorpWallets, { auth, list: [], onChanged: () => {} }));
    expect(html).toContain("Count its corp wallet");
    expect(html).toContain("Accountant");
  });
});

describe("PlexVaults", () => {
  const base = {
    plexVaults: [], plexEligible: [{ characterId: 1, characterName: "Main" }], breakdown: [],
  };

  it("renders an empty editor without throwing", () => {
    expect(() => renderToString(React.createElement(PlexVaults, { auth, data: base, onChanged: () => {} })))
      .not.toThrow();
  });

  it("says the vault is entered, and once per account — before anything to type in", () => {
    const html = renderToString(React.createElement(PlexVaults, { auth, data: base, onChanged: () => {} }));
    const once = html.indexOf("once per account");
    expect(once).toBeGreaterThan(-1);
    expect(once).toBeLessThan(html.indexOf("<select"));
  });

  it("marks a fresh entry as pending until a reading carries it", () => {
    const data = {
      ...base,
      plexVaults: [{ characterId: 1, characterName: "Main", quantity: 500, notRead: false }],
      breakdown: [{ characterId: 1, plexUnits: null, plexValue: null }],
    };
    const html = renderToString(React.createElement(PlexVaults, { auth, data, onChanged: () => {} }));
    expect(html).toContain("500 PLEX");
    expect(html).toContain("counted from the next reading");
  });

  it("shows the value once read, and 'unpriced' — never 0 — when it had no price", () => {
    const vaults = [{ characterId: 1, characterName: "Main", quantity: 500, notRead: false }];
    const priced = renderToString(React.createElement(PlexVaults, {
      auth, onChanged: () => {},
      data: { ...base, plexVaults: vaults, breakdown: [{ characterId: 1, plexUnits: 500, plexValue: 2.5e9 }] },
    }));
    expect(priced).toContain("2.5");
    const unpriced = renderToString(React.createElement(PlexVaults, {
      auth, onChanged: () => {},
      data: { ...base, plexVaults: vaults, breakdown: [{ characterId: 1, plexUnits: 500, plexValue: null }] },
    }));
    expect(unpriced).toContain("unpriced");
  });

  it("says a vault on a character that is not being read is not counted", () => {
    const data = {
      ...base,
      plexVaults: [{ characterId: 1, characterName: "Main", quantity: 500, notRead: true }],
    };
    const html = renderToString(React.createElement(PlexVaults, { auth, data, onChanged: () => {} }));
    expect(html).toContain("not counted while");
  });

  it("says a revoked character's vault still counts until it is re-authorized", () => {
    // Its last reading stays in the total, so "not counted" would be false.
    const data = {
      ...base,
      plexVaults: [{ characterId: 1, characterName: "Main", quantity: 500, notRead: false, revoked: true }],
      breakdown: [{ characterId: 1, plexUnits: 500, plexValue: 2.5e9 }],
    };
    const html = renderToString(React.createElement(PlexVaults, { auth, data, onChanged: () => {} }));
    expect(html).toContain("re-authorize");
    expect(html).toContain("still counts");
    expect(html).not.toContain("not counted while");
  });

  it("says a vault on a character with no reading in the total is not counted", () => {
    // A revoked character whose last reading fell out of the window is not in
    // the total, so "still counts" would contradict the number beside it.
    const data = {
      ...base,
      plexVaults: [{ characterId: 2, characterName: "Alt", quantity: 500, notRead: true, revoked: false }],
      breakdown: [],
    };
    const html = renderToString(React.createElement(PlexVaults, { auth, data, onChanged: () => {} }));
    expect(html).toContain("not counted while");
    expect(html).not.toContain("still counts");
  });

  it("points at Profile when there is no tracked character to enter it against", () => {
    const html = renderToString(React.createElement(PlexVaults, {
      auth, onChanged: () => {}, data: { plexVaults: [], plexEligible: [], breakdown: [] },
    }));
    expect(html).toContain("Track a character");
  });
});
