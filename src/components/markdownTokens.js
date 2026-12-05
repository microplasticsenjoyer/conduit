// Pure inline-token parser for forum Markdown, split out of MarkdownText.jsx so
// it can be unit-tested without pulling in React / react-markdown / CSS modules.
//
// On top of markdown we layer a few custom, safe bracket tokens. This module
// only tokenizes + builds the balanced node tree; MarkdownText.jsx renders the
// tree to React elements.
//
// IMPORTANT: tokenize() creates a *fresh* RegExp per call. A previous version
// shared a single module-level regex whose `lastIndex` got reset by recursive
// renders, which restarted the outer scan from 0 and hung the page on any
// colored/underlined/spoiler post (fixed in 1117d01). Keep it per-call.
//
// Tokens recognized:
//   @[Character Name] / @handle  → mention (leaf, no body)
//   [c=NAME] … [/c]              → color wrapper (NAME validated by the renderer)
//   [u] … [/u]                   → underline wrapper
//   [spoiler] … [/spoiler]       → spoiler wrapper
export const TOKEN_SRC =
  "@\\[([^\\]\\n]{1,100})\\]|@([\\p{L}\\p{N}_'-]{2,40})|\\[c=([a-z]+)\\]|\\[u\\]|\\[spoiler\\]|\\[\\/c\\]|\\[\\/u\\]|\\[\\/spoiler\\]";

// Wrapper kinds keyed by their literal close tags.
export const CLOSE_KIND = { "[/c]": "c", "[/u]": "u", "[/spoiler]": "spoiler" };

// Flatten a string into text / mention / open / close tokens.
export function tokenize(str) {
  const re = new RegExp(TOKEN_SRC, "gu");
  const toks = [];
  let last = 0;
  let m;
  while ((m = re.exec(str)) !== null) {
    if (m.index > last) toks.push({ t: "text", v: str.slice(last, m.index) });
    if (m[1] != null || m[2] != null) {
      toks.push({ t: "mention", name: m[1] ?? m[2] });
    } else if (m[3] != null) {
      toks.push({ t: "open", kind: "c", color: m[3], raw: m[0] });
    } else if (m[0] === "[u]") {
      toks.push({ t: "open", kind: "u", raw: m[0] });
    } else if (m[0] === "[spoiler]") {
      toks.push({ t: "open", kind: "spoiler", raw: m[0] });
    } else {
      toks.push({ t: "close", kind: CLOSE_KIND[m[0]], raw: m[0] });
    }
    last = m.index + m[0].length;
  }
  if (last < str.length) toks.push({ t: "text", v: str.slice(last) });
  return toks;
}

// Index of the close token that balances an opener of `kind` opened just before
// `start`, accounting for nested same-kind opens. Returns -1 if unbalanced.
export function findClose(toks, start, end, kind) {
  let depth = 0;
  for (let j = start; j < end; j++) {
    const tk = toks[j];
    if (tk.t === "open" && tk.kind === kind) depth++;
    else if (tk.t === "close" && tk.kind === kind) {
      if (depth === 0) return j;
      depth--;
    }
  }
  return -1;
}

// Build a node tree from the flat token list over [start, end). An opener with
// no balanced close (or a stray close) degrades to literal text.
export function buildTree(toks, start, end) {
  const nodes = [];
  let i = start;
  while (i < end) {
    const tk = toks[i];
    if (tk.t === "open") {
      const close = findClose(toks, i + 1, end, tk.kind);
      if (close !== -1) {
        nodes.push({ t: tk.kind, color: tk.color, children: buildTree(toks, i + 1, close) });
        i = close + 1;
        continue;
      }
      nodes.push({ t: "text", v: tk.raw });
    } else if (tk.t === "close") {
      nodes.push({ t: "text", v: tk.raw });
    } else {
      nodes.push(tk);
    }
    i++;
  }
  return nodes;
}

// Parse a string into the inline node tree. Returns null when the string has no
// custom tokens (the caller can keep it as a plain text node).
export function parseInline(str) {
  const toks = tokenize(str);
  if (toks.length === 0 || (toks.length === 1 && toks[0].t === "text")) return null;
  return buildTree(toks, 0, toks.length);
}
