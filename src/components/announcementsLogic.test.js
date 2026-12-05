import { describe, it, expect } from "vitest";
import {
  splitAnnouncements, seenUpTo, isLongBody, wasEdited, eveToday, fmtShowUntil, formToBody,
  ANNOUNCE_VISIBLE, COLLAPSE_CHARS, COLLAPSE_LINES,
} from "./announcementsLogic.js";

const a = (id, createdAt, extra = {}) => ({ id, createdAt, pinned: false, unread: false, ...extra });

describe("splitAnnouncements", () => {
  it("is null when the read didn't land, and empty when nothing is up", () => {
    expect(splitAnnouncements(undefined)).toBeNull();
    expect(splitAnnouncements({ error: "x" })).toBeNull();
    expect(splitAnnouncements({ announcements: [] })).toEqual({ shown: [], hidden: [], unread: 0 });
  });

  it("shows pinned first, then newest, and folds the rest", () => {
    const payload = {
      announcements: [
        a(1, "2026-11-01T00:00:00Z"),
        a(2, "2026-11-10T00:00:00Z", { unread: true }),
        a(3, "2026-10-01T00:00:00Z", { pinned: true }),
        a(4, "2026-11-05T00:00:00Z", { unread: true }),
        a(5, "2026-09-01T00:00:00Z"),
      ],
    };
    const s = splitAnnouncements(payload);
    expect(s.shown.map((x) => x.id)).toEqual([3, 2, 4]);
    expect(s.hidden.map((x) => x.id)).toEqual([1, 5]);
    expect(s.unread).toBe(2);
    expect(s.shown).toHaveLength(ANNOUNCE_VISIBLE);
    expect(splitAnnouncements(payload, Infinity).hidden).toEqual([]);
  });

  it("doesn't count an unknown unread (null) as new", () => {
    expect(splitAnnouncements({ announcements: [a(1, "2026-11-01T00:00:00Z", { unread: null })] }).unread).toBe(0);
  });
});

describe("seenUpTo", () => {
  it("is null when nothing on screen is new", () => {
    expect(seenUpTo([a(1, "2026-11-01T00:00:00Z")], [])).toBeNull();
    expect(seenUpTo([], [])).toBeNull();
    expect(seenUpTo([a(1, "2026-11-01T00:00:00Z", { unread: null })])).toBeNull();
  });

  it("moves to the newest unread post shown", () => {
    const shown = [a(1, "2026-11-01T00:00:00Z", { unread: true }), a(2, "2026-11-08T00:00:00Z", { unread: true })];
    expect(seenUpTo(shown, [])).toBe("2026-11-08T00:00:00.000Z");
  });

  it("stops short of an unread post still folded away", () => {
    // A pinned old post is shown; a newer unread one... and an unread one hidden
    // between them must not be swept up by the marker.
    const shown = [
      a(1, "2026-11-01T00:00:00Z", { unread: true, pinned: true }),
      a(2, "2026-11-10T00:00:00Z", { unread: true }),
    ];
    const hidden = [a(3, "2026-11-05T00:00:00Z", { unread: true })];
    expect(seenUpTo(shown, hidden)).toBe("2026-11-01T00:00:00.000Z");
    // Nothing shown is older than the hidden unread one: no write at all.
    expect(seenUpTo([shown[1]], hidden)).toBeNull();
  });

  it("ignores hidden posts that are already read", () => {
    const shown = [a(2, "2026-11-10T00:00:00Z", { unread: true })];
    expect(seenUpTo(shown, [a(3, "2026-11-05T00:00:00Z")])).toBe("2026-11-10T00:00:00.000Z");
  });
});

describe("isLongBody / wasEdited", () => {
  it("folds long or many-line bodies", () => {
    expect(isLongBody("short")).toBe(false);
    expect(isLongBody("x".repeat(COLLAPSE_CHARS + 1))).toBe(true);
    expect(isLongBody(Array(COLLAPSE_LINES + 1).fill("l").join("\n"))).toBe(true);
    expect(isLongBody(null)).toBe(false);
  });

  it("only calls it edited past the first minute", () => {
    expect(wasEdited({ createdAt: "2026-11-01T00:00:00Z", updatedAt: "2026-11-01T00:00:30Z" })).toBe(false);
    expect(wasEdited({ createdAt: "2026-11-01T00:00:00Z", updatedAt: "2026-11-01T00:05:00Z" })).toBe(true);
    expect(wasEdited({ createdAt: "2026-11-01T00:00:00Z" })).toBe(false);
  });
});

describe("dates", () => {
  it("uses EVE (UTC) time for today", () => {
    expect(eveToday(Date.parse("2026-11-14T23:30:00Z"))).toBe("2026-11-14");
    expect(eveToday(Date.parse("2026-11-15T00:30:00Z"))).toBe("2026-11-15");
  });

  it("formats a show-until date as the UTC day named", () => {
    expect(fmtShowUntil("2026-11-20")).toBe("Nov 20");
    expect(fmtShowUntil(null)).toBeNull();
    expect(fmtShowUntil("garbage")).toBeNull();
  });
});

describe("formToBody", () => {
  it("trims and turns an empty date into 'no end'", () => {
    expect(formToBody({ title: " T ", body: " B ", pinned: 1, showUntil: "" })).toEqual({ title: "T", body: "B", pinned: true, showUntil: null });
    expect(formToBody({ title: "T", body: "B", pinned: false, showUntil: "2026-11-20" }).showUntil).toBe("2026-11-20");
  });
});
