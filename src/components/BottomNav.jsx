import React, { useEffect, useMemo, useState } from "react";
import styles from "./BottomNav.module.css";
import { bottomNavLayout, activeSlot } from "../lib/bottomNav.js";
import { barValue, rememberLastUsed } from "../lib/navMenus.js";

// The phone's navigation (0.163.0): a tab bar along the bottom, in thumb
// reach, that always says which menu you're in. Home goes straight there; a
// menu opens a sheet listing its pages with their one-line descriptions; More
// lists the menus that don't fit plus the account pages. App draws it only on
// a phone (useNavLayout's `narrow`), in place of the menus under the header.
export default function BottomNav({ options, value, onChange, home = true, admin = false }) {
  const layout = useMemo(() => bottomNavLayout(options, { home, admin }), [options, home, admin]);
  const [sheet, setSheet] = useState(null); // a slot key, or null
  const active = activeSlot(layout, value);
  const here = barValue(value); // an inner page (Fights, Thera) lights its parent

  useEffect(() => {
    if (!sheet) return undefined;
    const onKey = (e) => { if (e.key === "Escape") setSheet(null); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [sheet]);

  // A page change (from anywhere) closes an open sheet.
  useEffect(() => { setSheet(null); }, [value]);

  const open = layout.slots.find((s) => s.key === sheet) ?? null;
  const sections = open?.more ? layout.more : open?.group ? [open.group] : [];

  function tap(slot) {
    if (slot.value) { setSheet(null); onChange(slot.value); return; }
    setSheet((k) => (k === slot.key ? null : slot.key));
  }

  return (
    <>
      {open && (
        <div className={styles.backdrop} onClick={() => setSheet(null)} aria-hidden="true" />
      )}
      {open && (
        <div className={styles.sheet} role="dialog" aria-modal="true" aria-label={open.label}>
          {sections.map((g) => (
            <section key={g.label} className={styles.section}>
              {sections.length > 1 || open.more ? <h3 className={styles.sectionTitle}>{g.label}</h3> : null}
              {g.children.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  className={styles.item}
                  data-on={c.value === here || undefined}
                  aria-current={c.value === here ? "page" : undefined}
                  onClick={() => {
                    // Keep the desktop menus' "last page you used here" in step.
                    if (g.label !== "You") rememberLastUsed(g.label, c.value);
                    setSheet(null);
                    onChange(c.value);
                  }}
                >
                  <span className={styles.itemLabel}>{c.label}</span>
                  {c.description ? <span className={styles.itemDesc}>{c.description}</span> : null}
                </button>
              ))}
            </section>
          ))}
        </div>
      )}
      <nav className={styles.bar} aria-label="Sections">
        {layout.slots.map((s) => {
          const on = sheet ? sheet === s.key : active === s.key;
          return (
            <button
              key={s.key}
              type="button"
              className={styles.slot}
              data-on={on || undefined}
              aria-current={active === s.key ? "page" : undefined}
              aria-expanded={s.value ? undefined : sheet === s.key}
              aria-haspopup={s.value ? undefined : "dialog"}
              onClick={() => tap(s)}
            >
              <span className={styles.icon} aria-hidden="true">{s.icon}</span>
              <span className={styles.label}>{s.label}</span>
            </button>
          );
        })}
      </nav>
    </>
  );
}
