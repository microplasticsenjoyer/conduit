import React, { useEffect, useRef, useState } from "react";
import styles from "./Tabs.module.css";
import {
  menuTarget, readLastUsed, rememberLastUsed,
  nameAction, caretAction, HOVER_CLOSE_MS, HOVER_OPEN_MS,
} from "../lib/navMenus.js";

function activeChild(group, value) {
  return (group.children ?? []).find((c) => c.value === value) ?? null;
}

/**
 * One menu on the bar, as a split button (0.112.0).
 *
 * The list opens on HOVER with a mouse and on the FIRST TAP with a finger
 * (0.123.0 — tapping a menu used to go straight to a page, leaving the list
 * behind a second tap on the name). With a mouse the name is still the
 * one-click path to the page you last used there (or its first page). With a
 * finger the second tap is. The ▾ opens the list too, and the keyboard keeps
 * the old split button. The rules are `nameAction` / `caretAction` in
 * navMenus.js. Which list is open lives in `Tabs`, so only one ever is.
 */
function GroupDropdown({ group, value, onChange, align, open, setOpen, hover }) {
  const rootRef = useRef(null);
  const itemsRef = useRef([]);
  // The pointer behind the next click: set on pointerdown, cleared on click,
  // so a click with no pointerdown before it (Enter / Space) reads as "".
  const pointerRef = useRef("");
  const current = activeChild(group, value);

  // Remember the page you're on, per menu, so the next click on the menu's
  // name brings you back to it.
  useEffect(() => {
    if (current) rememberLastUsed(group.label, current.value);
  }, [current, group.label]);

  useEffect(() => {
    if (!open) return undefined;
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
  }, [open, setOpen]);

  function takePointer() {
    const pt = pointerRef.current;
    pointerRef.current = "";
    return pt;
  }

  function onNameClick() {
    const action = nameAction({ pointerType: takePointer(), open, inMenu: !!current });
    if (action === "open") setOpen(true);
    else if (action === "close") setOpen(false);
    else if (action === "toggle") setOpen(!open);
    else {
      const target = menuTarget(group, readLastUsed(group.label));
      setOpen(false);
      if (target) onChange(target);
    }
  }

  function onCaretClick() {
    const action = caretAction({ pointerType: takePointer() });
    setOpen(action === "open" ? true : !open);
  }

  const notePointer = (e) => { pointerRef.current = e.pointerType || ""; };

  // Up/Down walk the open list; Home/End jump. Focus, not selection — Enter
  // picks, as a menu should.
  function onMenuKeyDown(e) {
    const items = itemsRef.current.filter(Boolean);
    const at = items.indexOf(document.activeElement);
    let next = null;
    if (e.key === "ArrowDown") next = items[(at + 1) % items.length];
    else if (e.key === "ArrowUp") next = items[(at - 1 + items.length) % items.length];
    else if (e.key === "Home") next = items[0];
    else if (e.key === "End") next = items[items.length - 1];
    if (next) {
      e.preventDefault();
      e.stopPropagation();
      next.focus();
    }
  }

  return (
    <div
      className={styles.groupRoot}
      ref={rootRef}
      data-open={open || undefined}
      onPointerEnter={(e) => { if (e.pointerType === "mouse") hover.enter(); }}
      onPointerLeave={(e) => { if (e.pointerType === "mouse") hover.leave(); }}
    >
      <div className={`${styles.split} ${current ? styles.active : ""}`}>
        <button
          type="button"
          className={styles.groupName}
          data-navtop=""
          aria-current={current ? "page" : undefined}
          // The visible text is the menu's name plus, when you're in it, the
          // page — say both, and say what a click does.
          aria-label={current ? `${group.label}: ${current.label} — show the ${group.label} menu` : `${group.label} — open`}
          onPointerDown={notePointer}
          onClick={onNameClick}
        >
          {group.label}
          {current && <span className={styles.groupCurrent}> · {current.label}</span>}
        </button>
        <button
          type="button"
          className={styles.caretBtn}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={`Show the ${group.label} menu`}
          onPointerDown={notePointer}
          onClick={onCaretClick}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" && !open) {
              e.preventDefault();
              setOpen(true);
              requestAnimationFrame(() => itemsRef.current[0]?.focus());
            }
          }}
        >
          <span className={styles.caret} aria-hidden="true">{open ? "▴" : "▾"}</span>
        </button>
      </div>
      {open && (
        <div className={styles.dropdown} data-align={align} role="menu" aria-label={group.label} onKeyDown={onMenuKeyDown}>
          {(group.children ?? []).map((child, i) => (
            <button
              key={child.value}
              ref={(el) => { itemsRef.current[i] = el; }}
              type="button"
              role="menuitem"
              className={`${styles.dropdownItem} ${value === child.value ? styles.dropdownItemActive : ""}`}
              aria-current={value === child.value ? "page" : undefined}
              onClick={() => { setOpen(false); onChange(child.value); }}
            >
              <span className={styles.itemLabel}>{child.label}</span>
              {child.description && <span className={styles.itemDesc}>{child.description}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Tabs({ value, onChange, options, variant }) {
  const wrapClass = variant === "sub" ? `${styles.tabs} ${styles.tabsSub}`
    : variant === "classic" ? `${styles.tabs} ${styles.tabsClassic}`
    : variant === "bar" ? `${styles.tabs} ${styles.tabsBar}`
    : styles.tabs;
  const hasGroups = options.some((o) => o?.type === "group");
  const barRef = useRef(null);

  // Which menu's list is open (by its label), held here so opening one closes
  // any other — hovering from Trade to Fleet swaps the lists, never shows two.
  const [openGroup, setOpenGroup] = useState(null);
  const timerRef = useRef(null);
  const openRef = useRef(null);
  openRef.current = openGroup;
  useEffect(() => () => clearTimeout(timerRef.current), []);

  function setGroupOpen(label, open) {
    clearTimeout(timerRef.current);
    // Closing only closes this menu — a stale close from the menu you just
    // left must not shut the one you moved to.
    setOpenGroup((k) => (open ? label : k === label ? null : k));
  }

  // Mouse hover: open after a short rest (at once if another list is already
  // open, so sliding along the bar swaps lists), close shortly after leaving.
  function hoverFor(label) {
    return {
      enter() {
        clearTimeout(timerRef.current);
        if (openRef.current === label) return;
        if (openRef.current) setOpenGroup(label);
        else timerRef.current = setTimeout(() => setOpenGroup(label), HOVER_OPEN_MS);
      },
      leave() {
        clearTimeout(timerRef.current);
        timerRef.current = setTimeout(
          () => setOpenGroup((k) => (k === label ? null : k)),
          HOVER_CLOSE_MS,
        );
      },
    };
  }

  // Left/Right: on a bar of plain tabs (the sub-tab rows) they move the
  // selection, the ARIA tablist pattern. On a bar with menus — the five, or
  // the classic bar's tabs around its one Navigation menu — they move focus
  // between the top-level names; selecting would mean navigating on every
  // keypress.
  function onKeyDown(e) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const dir = e.key === "ArrowRight" ? 1 : -1;
    if (hasGroups) {
      const tops = [...(barRef.current?.querySelectorAll("[data-navtop]") ?? [])];
      const at = tops.indexOf(document.activeElement);
      if (at === -1 || tops.length < 2) return;
      e.preventDefault();
      tops[(at + dir + tops.length) % tops.length].focus();
      return;
    }
    const flat = options.filter((o) => o?.type !== "group");
    const idx = flat.findIndex((o) => o.value === value);
    if (idx === -1 || flat.length < 2) return;
    e.preventDefault();
    onChange(flat[(idx + dir + flat.length) % flat.length].value);
  }

  return (
    <div
      ref={barRef}
      className={wrapClass}
      role={hasGroups ? "navigation" : "tablist"}
      aria-label={hasGroups ? "Sections" : undefined}
      onKeyDown={onKeyDown}
    >
      {options.map((opt, i) => {
        if (opt?.type === "group") {
          // The outer menus open toward the middle of the screen, so the last
          // one doesn't run off the right edge of a phone.
          const align = i === 0 ? "left" : i === options.length - 1 ? "right" : "center";
          return (
            <GroupDropdown
              key={`group-${opt.label}-${i}`}
              group={opt}
              value={value}
              onChange={onChange}
              align={align}
              open={openGroup === opt.label}
              setOpen={(o) => setGroupOpen(opt.label, o)}
              hover={hoverFor(opt.label)}
            />
          );
        }
        // Beside a menu (the classic bar) a plain tab is a page link in a
        // navigation landmark, not a tab in a tablist — so it says "current
        // page" the way the menus do, rather than "selected".
        return (
          <button
            key={opt.value}
            type="button"
            role={hasGroups ? undefined : "tab"}
            data-navtop=""
            aria-selected={hasGroups ? undefined : value === opt.value}
            aria-current={hasGroups && value === opt.value ? "page" : undefined}
            className={`${styles.tab} ${value === opt.value ? styles.active : ""}`}
            onClick={() => onChange(opt.value)}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
