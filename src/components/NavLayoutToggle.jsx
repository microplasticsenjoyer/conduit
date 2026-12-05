import React from "react";
import styles from "./NavLayoutToggle.module.css";
import { NAV_LAYOUTS } from "../lib/navMenus.js";

/**
 * The footer switch between the five-menu bar and the classic tabs (0.112.0).
 * Out of the way on purpose: it is set once and forgotten, not a control
 * anyone needs mid-op. App hides it on phones (with its separator), where the
 * menus are the only layout.
 */
export default function NavLayoutToggle({ value, onChange }) {
  return (
    <span className={styles.toggle} role="radiogroup" aria-label="Tab bar layout">
      <span className={styles.label} aria-hidden="true">Tabs:</span>
      {NAV_LAYOUTS.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          data-on={value === o.value || undefined}
          className={styles.option}
          title={`${o.hint} — saved for this browser`}
          onClick={() => { if (value !== o.value) onChange(o.value); }}
        >
          {o.label}
        </button>
      ))}
    </span>
  );
}
