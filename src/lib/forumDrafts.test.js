import { describe, it, expect, beforeEach } from "vitest";
import { draftKey, loadDraft, saveDraft, clearDraft } from "./forumDrafts.js";

// Minimal in-memory localStorage stand-in (tests run in Node, no jsdom).
beforeEach(() => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
});

describe("forum draft storage", () => {
  it("scopes keys by kind + id so reply/topic drafts never collide", () => {
    expect(draftKey("reply", "t1")).toBe("conduit:forum:draft:reply:t1");
    expect(draftKey("topic", "c1")).toBe("conduit:forum:draft:topic:c1");
    expect(draftKey("reply", "t1")).not.toBe(draftKey("reply", "t2"));
  });

  it("falls back to a placeholder segment when id is missing", () => {
    expect(draftKey("topic", null)).toBe("conduit:forum:draft:topic:_");
    expect(draftKey("topic", undefined)).toBe("conduit:forum:draft:topic:_");
  });

  it("round-trips a saved draft", () => {
    saveDraft("reply", "t1", "hello world");
    expect(loadDraft("reply", "t1")).toBe("hello world");
  });

  it("returns an empty string when no draft is stored", () => {
    expect(loadDraft("reply", "nope")).toBe("");
  });

  it("removes the key when saving a blank/whitespace body", () => {
    saveDraft("reply", "t1", "draft");
    saveDraft("reply", "t1", "   ");
    expect(loadDraft("reply", "t1")).toBe("");
  });

  it("clears a draft explicitly", () => {
    saveDraft("topic", "c1", "in progress");
    clearDraft("topic", "c1");
    expect(loadDraft("topic", "c1")).toBe("");
  });

  it("never throws when localStorage is unavailable", () => {
    globalThis.localStorage = undefined;
    expect(() => saveDraft("reply", "t1", "x")).not.toThrow();
    expect(loadDraft("reply", "t1")).toBe("");
    expect(() => clearDraft("reply", "t1")).not.toThrow();
  });
});
