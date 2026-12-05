import { describe, it, expect } from "vitest";
import { tokenize, buildTree, findClose, parseInline } from "./markdownTokens.js";

// Render the node tree back to a flat string of its text/wrapper content so we
// can assert on structure without React. Wrappers contribute their children.
function flatten(nodes) {
  return nodes
    .map((n) => {
      if (n.t === "text") return n.v;
      if (n.t === "mention") return `@${n.name}`;
      return flatten(n.children);
    })
    .join("");
}

describe("markdown inline token parser", () => {
  // Regression for 1117d01: a shared module-level regex hung the page on any
  // colored/underlined/spoiler post. These cases must *return* — if tokenize
  // ever loops forever again, Vitest's per-test timeout fails them.
  it("does not hang on colored text", () => {
    const tree = parseInline("[c=red]hello[/c]");
    expect(tree).not.toBeNull();
    expect(flatten(tree)).toBe("hello");
  });

  it("handles same-type nesting without mis-closing at the first tag", () => {
    // The non-greedy-regex bug closed at the first [/c]; the tree must keep
    // "a b c" all inside the outer red wrapper.
    const tree = parseInline("[c=red]a [c=blue]b[/c] c[/c]");
    expect(tree).toHaveLength(1);
    expect(tree[0].t).toBe("c");
    expect(tree[0].color).toBe("red");
    expect(flatten(tree)).toBe("a b c");
  });

  it("parses nested underline and spoiler wrappers", () => {
    const tree = parseInline("[u]under [spoiler]secret[/spoiler][/u]");
    expect(tree[0].t).toBe("u");
    expect(flatten(tree)).toBe("under secret");
  });

  it("degrades an unbalanced opener to literal text", () => {
    const tree = parseInline("[c=red]no close here");
    expect(flatten(tree)).toBe("[c=red]no close here");
  });

  it("degrades a stray close tag to literal text", () => {
    const tree = parseInline("text [/c] more");
    expect(flatten(tree)).toBe("text [/c] more");
  });

  it("returns null for plain text with no custom tokens", () => {
    expect(parseInline("just regular words")).toBeNull();
  });

  it("recognizes mentions in both forms", () => {
    const bracket = parseInline("hi @[Some Pilot]!");
    expect(bracket.some((n) => n.t === "mention" && n.name === "Some Pilot")).toBe(true);
    const handle = parseInline("hi @pilot");
    expect(handle.some((n) => n.t === "mention" && n.name === "pilot")).toBe(true);
  });

  it("tokenize creates an independent regex each call (no shared lastIndex)", () => {
    const a = tokenize("[c=red]a[/c]");
    const b = tokenize("[c=red]a[/c]");
    expect(a).toEqual(b);
  });

  it("findClose accounts for nested same-kind depth", () => {
    const toks = tokenize("[c=red]a[c=blue]b[/c]c[/c]");
    // opener at index 0 -> its balancing close is the last token, not the inner.
    const close = findClose(toks, 1, toks.length, "c");
    expect(toks[close].t).toBe("close");
    expect(close).toBe(toks.length - 1);
  });

  it("buildTree handles a flat plain-text token list", () => {
    const toks = tokenize("plain");
    expect(buildTree(toks, 0, toks.length)).toEqual([{ t: "text", v: "plain" }]);
  });
});
