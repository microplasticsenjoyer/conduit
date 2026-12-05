import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import HomeAnnouncements, { AnnouncementItem, AnnouncementForm } from "./HomeAnnouncements.jsx";

// Render smoke test (see homeRender.test.js): first paint in plain Node. The
// panel fetches in an effect, which doesn't run here, so the panel itself is
// its loading state; the item and the composer are rendered directly.

const auth = { characterId: 1, characterName: "Test Pilot", getAccessToken: async () => null };
const item = {
  id: "a", title: "Fleet tonight", body: "Form up **19:00** in Tama.", pinned: true, showUntil: "2026-11-20",
  authorName: "Boss", createdAt: "2026-11-10T00:00:00Z", updatedAt: "2026-11-11T00:00:00Z", editedByName: "Other Boss", unread: true,
};
const noop = () => {};

describe("HomeAnnouncements renders", () => {
  it("mounts in its loading state without claiming there's nothing up", () => {
    const html = renderToString(React.createElement(HomeAnnouncements, { auth }));
    expect(html).toContain("Announcements");
    expect(html).not.toContain("No announcements right now");
    expect(html).not.toContain("New announcement");
  });

  it("renders an announcement with its title, author, flags and body", () => {
    const html = renderToString(React.createElement(AnnouncementItem, { a: item, canPost: false, busy: false, onEdit: noop, onDelete: noop }));
    for (const s of ["Fleet tonight", "Boss", "New", "Pinned", "Nov 20", "edited", "Form up"]) expect(html).toContain(s);
    expect(html).not.toContain(">Edit<");
    expect(html).not.toContain("Remove");
  });

  it("gives leaders Edit and Remove", () => {
    const html = renderToString(React.createElement(AnnouncementItem, { a: { ...item, unread: false }, canPost: true, busy: false, onEdit: noop, onDelete: noop }));
    expect(html).toContain(">Edit<");
    expect(html).toContain("Remove");
    expect(html).not.toContain(">New<");
  });

  it("renders the composer, empty and pre-filled", () => {
    const blank = renderToString(React.createElement(AnnouncementForm, { busy: false, onSubmit: noop, onCancel: noop }));
    expect(blank).toContain("Post announcement");
    expect(blank).toContain("Pin to the top");
    const filled = renderToString(React.createElement(AnnouncementForm, { initial: item, busy: false, onSubmit: noop, onCancel: noop }));
    expect(filled).toContain("Fleet tonight");
    expect(filled).toContain("2026-11-20");
    expect(filled).toContain(">Save<");
  });
});
