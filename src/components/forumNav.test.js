import { describe, it, expect } from "vitest";
import { isNewForumView, renumberCategories, canAuthorDelete, groupBoards, moveBoardInSection, moveSection } from "./forumNav.js";
import { canAuthorDeleteTopic } from "../../functions/api/forum/_helpers.js";

describe("isNewForumView", () => {
  it("pushes when the view changes", () => {
    expect(isNewForumView("?tab=forum", "?tab=forum&cat=a")).toBe(true);
    expect(isNewForumView("?tab=forum&cat=a", "?tab=forum&topic=t")).toBe(true);
    expect(isNewForumView("?tab=forum&topic=t", "?tab=forum&topic=u")).toBe(true);
    expect(isNewForumView("?tab=forum&topic=t", "?tab=forum&q=fits")).toBe(true);
    expect(isNewForumView("?tab=forum&topic=t", "?tab=forum")).toBe(true);
    expect(isNewForumView("?tab=forum", "?tab=forum&view=latest")).toBe(true);
  });
  it("replaces when paging or focusing a post in the same topic", () => {
    expect(isNewForumView("?tab=forum&topic=t", "?tab=forum&topic=t&page=2")).toBe(false);
    expect(isNewForumView("?tab=forum&topic=t&page=2", "?tab=forum&topic=t&page=2&post=p")).toBe(false);
  });
  it("replaces when the forum was not the open tab (App pushed already)", () => {
    expect(isNewForumView("?tab=home", "?tab=forum&topic=t")).toBe(false);
  });
});

describe("renumberCategories", () => {
  const tied = ["a", "b", "c", "d", "e"].map((id) => ({ id, sortOrder: 0 }));
  it("makes a move stick even when every board is tied at 0", () => {
    expect(renumberCategories(tied, "c", -1)).toEqual([
      { id: "c", sortOrder: 1 }, { id: "b", sortOrder: 2 }, { id: "d", sortOrder: 3 }, { id: "e", sortOrder: 4 },
    ]);
  });
  it("writes only the two swapped boards once numbered", () => {
    const numbered = ["a", "b", "c"].map((id, i) => ({ id, sortOrder: i }));
    expect(renumberCategories(numbered, "a", 1)).toEqual([{ id: "b", sortOrder: 0 }, { id: "a", sortOrder: 1 }]);
  });
  it("does nothing off either end or for an unknown board", () => {
    expect(renumberCategories(tied, "a", -1)).toEqual([]);
    expect(renumberCategories(tied, "e", 1)).toEqual([]);
    expect(renumberCategories(tied, "zz", 1)).toEqual([]);
  });
});

describe("author topic delete (client mirrors server)", () => {
  it("allows it only while there are no replies", () => {
    for (const n of [0, 1, 5, undefined]) {
      expect(canAuthorDelete({ replyCount: n })).toBe(canAuthorDeleteTopic({ reply_count: n }));
    }
    expect(canAuthorDelete({ replyCount: 0 })).toBe(true);
    expect(canAuthorDelete({ replyCount: 1 })).toBe(false);
  });
});

describe("groupBoards", () => {
  it("groups boards by section in first-appearance order, ignoring case", () => {
    const cats = [
      { id: "a", section: "Corp" }, { id: "b", section: "Hangout" },
      { id: "c", section: "corp " }, { id: "d", section: null }, { id: "e", section: "" },
    ];
    const g = groupBoards(cats);
    expect(g.map((x) => x.section)).toEqual(["Corp", "Hangout", null]);
    expect(g[0].boards.map((b) => b.id)).toEqual(["a", "c"]);
    expect(g[2].boards.map((b) => b.id)).toEqual(["d", "e"]);
  });
  it("is one unnamed group when no board has a section (migration not applied)", () => {
    expect(groupBoards([{ id: "a" }, { id: "b" }])).toEqual([{ section: null, boards: [{ id: "a" }, { id: "b" }] }]);
    expect(groupBoards(undefined)).toEqual([]);
  });
});

describe("moveBoardInSection / moveSection", () => {
  // Display order differs from sort order: c (Corp, 2) shows before b (Hangout, 1).
  const cats = [
    { id: "a", section: "Corp", sortOrder: 0 }, { id: "b", section: "Hangout", sortOrder: 1 },
    { id: "c", section: "Corp", sortOrder: 2 }, { id: "d", section: "Hangout", sortOrder: 3 },
  ];
  const groups = groupBoards(cats);
  it("moves within a section and renumbers the whole display order", () => {
    expect(moveBoardInSection(groups, "c", -1)).toEqual([
      { id: "c", sortOrder: 0 }, { id: "a", sortOrder: 1 }, { id: "b", sortOrder: 2 },
    ]);
  });
  it("won't cross a section edge or move an unknown board", () => {
    expect(moveBoardInSection(groups, "a", -1)).toEqual([]);
    expect(moveBoardInSection(groups, "c", 1)).toEqual([]);
    expect(moveBoardInSection(groups, "zz", 1)).toEqual([]);
  });
  it("moves a whole section", () => {
    expect(moveSection(groups, 1, -1)).toEqual([
      { id: "b", sortOrder: 0 }, { id: "d", sortOrder: 1 }, { id: "a", sortOrder: 2 }, { id: "c", sortOrder: 3 },
    ]);
    expect(moveSection(groups, 0, -1)).toEqual([]);
    expect(moveSection(groups, 1, 1)).toEqual([]);
  });
});
