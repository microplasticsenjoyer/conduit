import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { placeTip } from "./infoTipLogic.js";
import styles from "./InfoTip.module.css";

// A small ⓘ that says what a figure means — on hover, on keyboard focus AND on
// tap.
//
// The app explains a lot in `title=` attributes ("after 4.5% sales tax + 2.5%
// broker fee"), which a mouse user finds by accident and a phone user never
// can. This is for the explanations a member actually needs in order to read
// the number next to it; a plain `title` is still fine for a nicety.
//
// It is a real button (focusable, Enter/Space toggles, Escape closes) and the
// popover is tied to it with aria-describedby, so a screen reader reads the
// explanation with the control. Inside a sortable header it stops the click
// from bubbling, so opening the tip never re-sorts the table.
//
// The popover is `position: fixed` and placed from the button's measured
// rectangle (placeTip), not absolutely inside its parent: most of these sit in
// a table header inside an `overflow-x: auto` wrapper, which would clip an
// absolutely-positioned popover — or grow a scrollbar for it.
export default function InfoTip({ children, label = "What is this?", align = "center" }) {
  const [pinned, setPinned] = useState(false);
  const [hover, setHover] = useState(false);
  const id = useId();
  const rootRef = useRef(null);
  const btnRef = useRef(null);
  const popRef = useRef(null);
  const [pos, setPos] = useState(null);
  const open = pinned || hover;

  useLayoutEffect(() => {
    if (!open) { setPos(null); return undefined; }
    function place() {
      const btn = btnRef.current;
      const pop = popRef.current;
      if (!btn || !pop) return;
      const r = btn.getBoundingClientRect();
      // Desktop paints the page at `zoom: 1.25`: rects come back in screen
      // pixels while `top`/`left` are in the zoomed element's own pixels.
      const zoom = btn.offsetWidth ? r.width / btn.offsetWidth : 1;
      setPos(placeTip({
        anchor: { left: r.left, right: r.right, top: r.top, bottom: r.bottom },
        tip: { width: pop.offsetWidth, height: pop.offsetHeight },
        viewport: { width: window.innerWidth, height: window.innerHeight },
        zoom,
        align,
      }));
    }
    place();
    // A fixed popover doesn't follow its anchor: re-place it when the page
    // moves under it.
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open, align]);

  useEffect(() => {
    if (!pinned) return undefined;
    function onDown(e) {
      if (rootRef.current && !rootRef.current.contains(e.target)) setPinned(false);
    }
    function onKey(e) {
      if (e.key === "Escape") setPinned(false);
    }
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [pinned]);

  return (
    <span
      className={styles.root}
      ref={rootRef}
      onPointerEnter={(e) => { if (e.pointerType === "mouse") setHover(true); }}
      onPointerLeave={() => setHover(false)}
    >
      <button
        type="button"
        ref={btnRef}
        className={styles.btn}
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onClick={(e) => {
          e.stopPropagation();
          // A second press closes it outright: focus alone would otherwise
          // keep it open (focus opens it too) until the button blurred.
          if (pinned) { setPinned(false); setHover(false); } else setPinned(true);
        }}
        onFocus={() => setHover(true)}
        onBlur={() => setHover(false)}
        onKeyDown={(e) => { if (e.key === "Escape") { setPinned(false); setHover(false); } }}
      >
        i
      </button>
      {open ? (
        <span
          role="tooltip"
          id={id}
          ref={popRef}
          className={styles.pop}
          style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: "hidden" }}
        >
          {children}
        </span>
      ) : null}
    </span>
  );
}
