import React, { createContext, useContext } from "react";
import { createPortal } from "react-dom";
import { pageMeta, barValue, privatePageMeta, PRIVATE_PAGES } from "../lib/navMenus.js";
import { currentShareLink } from "../lib/shareLink.js";
import { showToast } from "../lib/toast.js";
import styles from "./PageHeader.module.css";

// The line that opens a page: its name, what it is for, and its page-level
// controls on the right.
//
// Since 0.161.0 App draws this for EVERY page but Home (which opens straight
// on its Announcements — leadership's call), so a page always opens the same
// way: title, description, then the page's inner tabs, then its content. It
// used to be drawn only for pages with no title of their own, and the rest
// each drew a title of their own in one of three layouts — inner tabs above
// the title on Hunt and Routes, a title inside a card on Fleet Comp — under
// names that drifted from the menu's ("Ship replacement", "Hunter's toolkit",
// "New Eden").
//
// The name and description are the menu's own (navMenus.js), so they are
// written once. A page inside a bar entry (Fights inside Hunt, Thera inside
// Routes) gets its parent's header: the inner tabs under it say which view
// is open.
//
// Page controls (SRP's New fleet, the Map's overlay picker, a Refresh) go in
// <PageActions>, which App's header hosts on the title line through a portal.
// With no host — a render test mounting a page on its own — it draws them
// inline instead, so a page never depends on App to show its buttons.

export const PageActionsContext = createContext(null);

/** Page-level controls, drawn on the page header's title line. */
export function PageActions({ children }) {
  const host = useContext(PageActionsContext);
  if (host) return createPortal(children, host);
  return <div className={styles.inline}>{children}</div>;
}

/** Pure. The header's `{ label, description }` for a `?tab=` value, or null. */
export function headerMeta(tab) {
  return pageMeta(barValue(tab)) ?? privatePageMeta(tab);
}

/** Pure. Does this page get the header's Copy link? Not a private page. */
export function hasShareLink(tab) {
  return !PRIVATE_PAGES.some((p) => p.value === tab);
}

// Copy link (0.174.0): the shortest link to what's open — /killboard?km=…
// rather than /?tab=killboard&km=…, and a planned route packed into a code
// (lib/shareLink.js). The address bar keeps the full, readable URL. On a
// phone (compact) the header bar draws it as an icon instead (Header.jsx).
export function copyShareLink() {
  const link = currentShareLink();
  if (!link) return;
  const done = () => showToast("Link copied — paste it into Discord.");
  const failed = () => showToast(`Couldn't copy — your browser blocked the clipboard. The link: ${link}`, { duration: 10000 });
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(link).then(done, failed);
  else failed();
}

export default function PageHeader({ tab, actionsRef, compact = false }) {
  const meta = headerMeta(tab);
  if (!meta) return null;
  const share = hasShareLink(tab);
  return (
    <div className={styles.head} data-compact={compact ? "" : undefined}>
      <div className={styles.text}>
        <h2 className={styles.title}>{meta.label}</h2>
        {meta.description ? <p className={styles.desc}>{meta.description}</p> : null}
      </div>
      <div className={styles.side}>
        <div className={styles.right} ref={actionsRef} />
        {share && !compact && (
          <button type="button" className={styles.share} onClick={copyShareLink} title="Copy a short link to this page, as you see it now">
            🔗 Copy link
          </button>
        )}
      </div>
    </div>
  );
}
