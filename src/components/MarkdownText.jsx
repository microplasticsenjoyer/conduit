import React from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import styles from "./MarkdownText.module.css";
import { buildTree, tokenize } from "./markdownTokens.js";

// Renders user-authored markdown (forum posts). react-markdown does NOT render
// raw HTML unless explicitly told to, so this is XSS-safe by default — we never
// add rehype-raw. GFM gives us tables, strikethrough, task lists and autolinks.
// External links are forced to open in a new tab with noopener.
//
// On top of markdown we layer a few custom, safe bracket tokens (raw HTML stays
// off, so these are how we get features markdown lacks):
//   @[Character Name] / @handle  → highlighted mention chip
//   [c=NAME]text[/c]             → colored text (NAME from COLOR_PALETTE only)
//   [u]text[/u]                  → underlined text
//   [spoiler]text[/spoiler]      → inline click-to-reveal text
//   [details=Title]…[/details]   → block-level collapsible (holds full markdown)
// The first four are inline tokens parsed on string leaves; the last is a
// block container handled by splitting the source before markdown parsing.
// Colors come from a fixed palette map and render via an inline style with a
// value we control, so there is no CSS-injection surface.

// Theme-friendly named colors shared with the composer's swatch picker.
export const COLOR_PALETTE = {
  red: "#ff5c5c",
  green: "#00e676",
  yellow: "#ffd54f",
  orange: "#ffa726",
  cyan: "#26c6da",
  blue: "#5c9dff",
  purple: "#b388ff",
  pink: "#ff8fc7",
  white: "#f5f5f5",
  gray: "#9e9e9e",
};

// The inline token scanner (tokenize / findClose / buildTree) lives in
// ./markdownTokens.js so it can be unit-tested without React. It tokenizes a
// string into a flat text/mention/open/close list, then builds a balanced tree
// — which correctly handles same-type nesting like [c=red]a [c=blue]b[/c] c[/c].

// Inline click-to-reveal text.
function Spoiler({ children }) {
  const [shown, setShown] = React.useState(false);
  return (
    <span
      className={shown ? `${styles.spoiler} ${styles.spoilerShown}` : styles.spoiler}
      onClick={() => setShown(true)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setShown(true); } }}
      title={shown ? undefined : "Click to reveal"}
    >
      {children}
    </span>
  );
}

// Image that degrades to a plain link when the URL fails to load (broken
// hotlink, blocked host, etc.) instead of showing a broken-image glyph.
function PostImage({ src, alt }) {
  const [failed, setFailed] = React.useState(false);
  if (!src) return null;
  if (failed) {
    return (
      <a className={styles.imgFallback} href={src} target="_blank" rel="noopener noreferrer">
        🖼 {alt || "image"} (unavailable — open link)
      </a>
    );
  }
  return (
    <a href={src} target="_blank" rel="noopener noreferrer">
      <img className={styles.img} src={src} alt={alt || ""} loading="lazy" onError={() => setFailed(true)} />
    </a>
  );
}

// Render one parsed node (or token) to a React child.
function renderNode(n, key, selfName) {
  if (n.t === "text") return n.v;
  if (n.t === "mention") {
    const isSelf = selfName && n.name.toLowerCase() === selfName.toLowerCase();
    return (
      <span key={key} className={isSelf ? `${styles.mention} ${styles.mentionSelf}` : styles.mention}>
        @{n.name}
      </span>
    );
  }
  if (n.t === "u") {
    return <span key={key} className={styles.underline}>{renderNodes(n.children, key, selfName)}</span>;
  }
  if (n.t === "spoiler") {
    return <Spoiler key={key}>{renderNodes(n.children, key, selfName)}</Spoiler>;
  }
  // color — only honor known palette names, else emit the tags literally while
  // still rendering the inner content (so nested mentions/wrappers survive).
  const color = COLOR_PALETTE[n.color];
  if (!color) {
    return (
      <React.Fragment key={key}>
        {`[c=${n.color}]`}{renderNodes(n.children, key, selfName)}{"[/c]"}
      </React.Fragment>
    );
  }
  return <span key={key} style={{ color }}>{renderNodes(n.children, key, selfName)}</span>;
}

function renderNodes(nodes, keyBase, selfName) {
  return nodes.map((n, idx) => renderNode(n, `${keyBase}-${idx}`, selfName));
}

// Split a string on inline tokens, returning a mix of strings + styled spans.
// Returns the original string when nothing matched (lets React keep it as a
// plain text node).
function renderInline(str, keyBase, selfName) {
  const toks = tokenize(str);
  if (toks.length === 0 || (toks.length === 1 && toks[0].t === "text")) return str;
  return renderNodes(buildTree(toks, 0, toks.length), keyBase, selfName);
}

// Walk a block's children, transforming string leaves. Descends into safe
// inline wrappers (bold/italic/strike) but never into links or code, where the
// custom tokens (@, brackets) are meant literally.
function transformChildren(children, keyBase, selfName) {
  return React.Children.map(children, (child, idx) => {
    if (typeof child === "string") return renderInline(child, `${keyBase}-${idx}`, selfName);
    if (React.isValidElement(child)) {
      const t = child.type;
      const safe = t === "strong" || t === "em" || t === "del";
      if (safe && child.props?.children != null) {
        return React.cloneElement(
          child,
          { key: child.key ?? `${keyBase}-${idx}` },
          transformChildren(child.props.children, `${keyBase}-${idx}`, selfName)
        );
      }
    }
    return child;
  });
}

const BLOCK_TAGS = ["p", "li", "td", "th", "h1", "h2", "h3", "h4", "h5", "h6"];

// Block-level [details=Title]…[/details] collapsibles. Split out before markdown
// parsing so the body can itself contain full markdown (rendered recursively).
const DETAILS_RE = /\[details(?:=([^\]\n]{0,80}))?\]([\s\S]*?)\[\/details\]/g;

function splitDetails(src) {
  const parts = [];
  let last = 0;
  let m;
  DETAILS_RE.lastIndex = 0;
  while ((m = DETAILS_RE.exec(src)) !== null) {
    if (m.index > last) parts.push({ type: "md", text: src.slice(last, m.index) });
    parts.push({ type: "details", title: (m[1] || "").trim() || "Details", body: m[2] });
    last = m.index + m[0].length;
  }
  if (parts.length === 0) return null;
  if (last < src.length) parts.push({ type: "md", text: src.slice(last) });
  return parts;
}

// Renders a single markdown string (no details splitting) — used for both the
// top-level segments and the inside of a collapsible.
function MarkdownBody({ children, highlightName }) {
  const components = React.useMemo(() => {
    const map = {
      a: ({ node, ...props }) => <a {...props} target="_blank" rel="noopener noreferrer" />,
      img: ({ src, alt }) => <PostImage src={src} alt={alt} />,
    };
    for (const Tag of BLOCK_TAGS) {
      map[Tag] = ({ node, children: kids, ...props }) => (
        <Tag {...props}>{transformChildren(kids, Tag, highlightName)}</Tag>
      );
    }
    return map;
  }, [highlightName]);

  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
      {children || ""}
    </ReactMarkdown>
  );
}

export default function MarkdownText({ children, highlightName }) {
  const src = children || "";
  const parts = React.useMemo(() => splitDetails(src), [src]);

  return (
    <div className={styles.md}>
      {parts == null ? (
        <MarkdownBody highlightName={highlightName}>{src}</MarkdownBody>
      ) : (
        parts.map((p, i) =>
          p.type === "md" ? (
            p.text.trim() ? <MarkdownBody key={i} highlightName={highlightName}>{p.text}</MarkdownBody> : null
          ) : (
            <details key={i} className={styles.details}>
              <summary className={styles.summary}>{p.title}</summary>
              <div className={styles.detailsBody}>
                <MarkdownBody highlightName={highlightName}>{p.body}</MarkdownBody>
              </div>
            </details>
          )
        )
      )}
    </div>
  );
}
