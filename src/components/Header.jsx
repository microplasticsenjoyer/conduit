import React, { useEffect, useRef, useState } from "react";
import styles from "./Header.module.css";
import EveClock from "./EveClock";

// The character chip doubles as an account menu: clicking it opens a dropdown
// with Profile, Admin (leadership only), and Disconnect. Profile and Admin
// used to live on the main tab bar but they're account-shaped concerns and
// belong with the avatar — matches the convention from every other app and
// keeps the primary nav focused on the corp tools themselves.
//
// One row (0.163.0). On a desktop the menus sit in it (`nav`, from App) between
// the logo and the search, so the page starts ~56px down instead of ~215px; the
// corp quote moved to the footer. On a phone the row is the logo, the open
// page's name and its menu (`page`), search and your portrait — the menus are
// the bottom tab bar there (BottomNav). Signed out, it stays the big logo with
// the tagline: that screen is the welcome, not a working page.
export default function Header({ auth, isAdmin, onNavigate, onOpenPalette, onShare = null, nav = null, page = null }) {
  const { eveAuth, logout } = auth ?? {};
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    function onDocMouseDown(e) {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false);
    }
    function onKey(e) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDocMouseDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocMouseDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function go(tab) {
    setOpen(false);
    onNavigate?.(tab);
  }

  return (
    <header className={styles.header} data-bar={eveAuth ? "" : undefined}>
      <div className={styles.inner}>
        <div className={styles.brand}>
          {/* Still a real link (middle-click, copy address), but a plain click
              goes Home in place instead of reloading the whole app. */}
          <a
            href="/"
            className={styles.logo}
            aria-label="conduit — Home"
            onClick={(e) => {
              if (!onNavigate || !eveAuth || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
              e.preventDefault();
              onNavigate("home");
            }}
          >
            <img src="/logo-128.png" alt="" className={styles.logoImg} />
            <span className={styles.brandText}>
              <h1 className={styles.logoTitle}>
                <span className={styles.logoAccent}>con</span>
                <span className={styles.logoMain}>duit</span>
              </h1>
              {!eveAuth && <span className={styles.sub}>EVE corp tools</span>}
            </span>
          </a>
          {page ? (
            <span className={styles.pageName}>
              {/* The phone page's heading: PageHeader's own is hidden there. */}
              <h2 className={styles.pageTitle}>{page.label}</h2>
              {page.group ? <span className={styles.pageGroup}>{page.group}</span> : null}
            </span>
          ) : null}
        </div>
        {nav ? <div className={styles.navSlot}>{nav}</div> : null}
        {eveAuth && (
          <div className={styles.charRow} ref={rootRef}>
            {/* Phones (0.174.0): the page's Copy link, which PageHeader draws
                on wider screens, as an icon beside search. */}
            {onShare && (
              <button
                type="button"
                className={styles.paletteBtn}
                onClick={onShare}
                title="Copy a short link to this page"
                aria-label="Copy a short link to this page"
              >
                <span className={styles.shareGlyph} aria-hidden="true">🔗</span>
              </button>
            )}
            {onOpenPalette && (
              <button
                type="button"
                className={styles.paletteBtn}
                onClick={onOpenPalette}
                title="Jump anywhere (Ctrl/⌘ + K)"
                aria-label="Search pages (Ctrl/⌘ + K)"
              >
                <span aria-hidden="true">⌕</span>
                <span className={styles.paletteText}>Search</span>
                <kbd className={styles.paletteKey}>⌘K</kbd>
              </button>
            )}
            <span className={styles.clock}><EveClock /></span>
            <button
              type="button"
              className={styles.chip}
              aria-haspopup="menu"
              aria-expanded={open}
              aria-label={`${eveAuth.characterName} — account menu`}
              onClick={() => setOpen((o) => !o)}
            >
              <img
                className={styles.portrait}
                src={`https://images.evetech.net/characters/${eveAuth.characterId}/portrait?size=64`}
                alt=""
              />
              <span className={styles.charName}>{eveAuth.characterName}</span>
              <span className={styles.caret} aria-hidden="true">{open ? "▴" : "▾"}</span>
            </button>
            {open && (
              <div className={styles.menu} role="menu">
                <button
                  type="button"
                  role="menuitem"
                  className={styles.menuItem}
                  onClick={() => go("profile")}
                >
                  Profile
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    role="menuitem"
                    className={styles.menuItem}
                    onClick={() => go("admin")}
                  >
                    Admin
                  </button>
                )}
                <div className={styles.menuDivider} aria-hidden="true" />
                <button
                  type="button"
                  role="menuitem"
                  className={`${styles.menuItem} ${styles.menuItemDanger}`}
                  onClick={() => { setOpen(false); logout?.(); }}
                >
                  Disconnect
                </button>
              </div>
            )}
          </div>
        )}
      </div>
      <div className={styles.scanline} />
    </header>
  );
}
