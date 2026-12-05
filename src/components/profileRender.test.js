import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import { ProfileView } from "./Profile.jsx";
import { CharacterRow } from "./MyCharacters.jsx";

// First paint through react-dom/server (the industryRender.test.js pattern).
// Profile's default export fetches on mount, so under renderToString it only
// ever shows its skeleton — ProfileView (0.126.0) is the loaded page, exported
// so it can be mounted with data here. Strips React's <!-- --> separators so
// assertions read the text a member reads.

const render = (el) => renderToString(el).replace(/<!-- -->/g, "");
const auth = { getAccessToken: async () => "token", authorizeCharacterToken: () => {}, login: () => {}, scopeTier: "member" };

const DATA = {
  character: { id: 90000001, name: "Pilot One", inCorp: true, corporationName: "Example Corp", corporationTicker: "CORP", militiaName: null },
  titles: [{ title_id: 1, name: "FC" }],
  titlesError: null,
  discord: { linked: true, username: "pilot#1" },
  lastSyncedAt: new Date(Date.now() - 3600_000).toISOString(),
  roles: {
    memberFound: true, lookupFailed: false, inSync: false,
    roles: [
      { roleId: "base", label: "Member", kind: "base", desired: true, onDiscord: true },
      { roleId: "fc", label: "FC", kind: "title", desired: true, onDiscord: false },
    ],
    nickname: null,
    history: [],
  },
};

describe("ProfileView", () => {
  it("leads with the character and its status chips", () => {
    const html = render(React.createElement(ProfileView, { data: DATA, auth }));
    expect(html).toMatch(/<h1[^>]*>Pilot One<\/h1>/);
    expect(html).toContain("[CORP]");
    expect(html).toContain("✓ Verified corp member");
    // Discord chips only when there is something to do (0.156.0): out of sync here.
    expect(html).toContain("Roles out of sync");
    expect(html).not.toContain("Discord · pilot#1");
  });

  it("shows the signed-in character's titles in the header, not a card of their own", () => {
    const html = render(React.createElement(ProfileView, { data: DATA, auth }));
    expect(html).not.toContain("In-game Titles");
    const hero = html.slice(0, html.indexOf("</section>"));
    expect(hero).toMatch(/aria-label="In-game titles"[\s\S]*>FC</);
  });

  it("drops the Discord chips from the header when linked and in sync", () => {
    const data = { ...DATA, roles: { ...DATA.roles, inSync: true } };
    const hero = render(React.createElement(ProfileView, { data, auth })).split("</section>")[0];
    expect(hero).not.toContain("Discord");
    expect(hero).not.toContain("Roles in sync");
  });

  it("puts My Characters before the Discord card", () => {
    // Discord roles are unions over every character — the characters come first.
    const html = render(React.createElement(ProfileView, { data: DATA, auth }));
    const chars = html.indexOf("My Characters");
    expect(chars).toBeGreaterThan(-1);
    expect(chars).toBeLessThan(html.indexOf(">Discord<"));
  });

  it("shows in-sync roles as chips with the table folded, and a quiet Re-sync", () => {
    const data = { ...DATA, roles: { ...DATA.roles, inSync: true, roles: DATA.roles.roles.map((r) => ({ ...r, onDiscord: true })) } };
    const html = render(React.createElement(ProfileView, { data, auth }));
    expect(html).not.toContain("Should have");
    expect(html).toMatch(/roleChip[^>]*>[\s\S]*Member/);
    expect(html).toContain("Show the role table");
    expect(html).toMatch(/class="[^"]*btnQuiet[^"]*">Re-sync now/);
  });

  it("can fold the in-sync table again even when no roles are hidden", () => {
    const data = { ...DATA, roles: { ...DATA.roles, inSync: true, roles: [{ roleId: "base", label: "Member", kind: "base", desired: true, onDiscord: true }] } };
    const open = render(React.createElement(ProfileView, { data, auth, showAllRoles: true }));
    expect(open).toContain("Should have");
    expect(open).toContain("Hide the role table");
  });

  it("brings the table back when asked, or when out of sync", () => {
    const inSync = { ...DATA, roles: { ...DATA.roles, inSync: true } };
    expect(render(React.createElement(ProfileView, { data: inSync, auth, showAllRoles: true }))).toContain("Should have");
    const out = render(React.createElement(ProfileView, { data: DATA, auth }));
    expect(out).toContain("Should have");
    expect(out).not.toMatch(/btnQuiet/);
  });

  it("keeps Discord to one card: link, roles, re-sync and the folded history", () => {
    const html = render(React.createElement(ProfileView, { data: DATA, auth }));
    expect(html.match(/>Discord</g)).toHaveLength(1);
    expect(html).toContain("Linked to <strong>pilot#1</strong>");
    expect(html).toContain("⚠ Out of sync");
    expect(html).toContain("Re-sync now");
    expect(html).toMatch(/<details[^>]*>[\s\S]*Recent changes/);
    expect(html).toContain("No role changes in the last 90 days");
  });

  it("says Discord couldn't be reached rather than 'join the server'", () => {
    const data = { ...DATA, roles: { ...DATA.roles, lookupFailed: true, memberFound: null } };
    const html = render(React.createElement(ProfileView, { data, auth }));
    expect(html).toContain("reach Discord just now");
    expect(html).not.toContain("make sure you&#x27;ve joined");
    expect(html).not.toContain("Roles in sync");
    expect(html).not.toContain("Roles out of sync");
  });

  it("gives a guest with no Industry add-on no characters card and no titles", () => {
    const data = { ...DATA, character: { ...DATA.character, inCorp: false }, discord: { linked: false } };
    const html = render(React.createElement(ProfileView, { data, auth, guest: { guestAccess: true, accessUntil: "2099-01-01T00:00:00Z", features: [] } }));
    expect(html).not.toContain("My Characters");
    expect(html).not.toContain("In-game Titles");
    expect(html).toContain("Guest Access");
    expect(html).toContain("Discord not linked");
    expect(html).toContain("Link Discord");
  });
});

describe("CharacterRow", () => {
  const base = {
    characterId: 1, characterName: "Alt One", status: "tracked", capabilities: ["assets", "wallet", "blueprints", "jobs", "orders", "structures"],
    lastError: null, lastPolledAt: new Date().toISOString(), isMain: false, isSelf: false, inCorp: true, shareBlueprints: false,
  };
  const row = (props) => render(React.createElement("ul", null, React.createElement(CharacterRow, { c: base, ...props })));

  it("is one compact line, with the rest behind the ▾", () => {
    const html = row({});
    expect(html).toContain("Alt One");
    // The switch says "tracking"; the line says only how fresh the read is.
    expect(html).toContain("Read ");
    expect(html).not.toContain("✓ Tracked");
    expect(html).toMatch(/role="switch"/);
    expect(html).toMatch(/aria-expanded="false"/);
    expect(html).not.toContain("Share blueprints");
    expect(html).not.toContain("Remove");
  });

  it("opens to the sharing switch, Make main and Remove", () => {
    const html = row({ open: true, canMakeMain: true });
    expect(html).toMatch(/aria-expanded="true"/);
    expect(html).toContain("Share blueprints");
    expect(html).toContain("Make main");
    expect(html).toContain("Remove");
  });

  it("never hides a problem behind the ▾", () => {
    const html = row({ c: { ...base, capabilities: ["assets"] } });
    expect(html).toContain("Not granted:");
    expect(html).toContain("Re-authorize");
    expect(html).toMatch(/data-attention="true"/);
  });

  it("does not offer blueprint sharing to a guest, open or closed", () => {
    expect(row({ guest: true, open: true, c: { ...base, shareBlueprints: true } })).not.toMatch(/share/i);
  });

  it("tags the out-of-corp alt only on an explicit false", () => {
    expect(row({ c: { ...base, inCorp: null } })).not.toContain("out of corp");
    expect(row({ c: { ...base, inCorp: false } })).toContain("out of corp");
  });
});
