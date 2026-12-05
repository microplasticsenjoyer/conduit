import React, { useEffect, useRef, useState } from "react";
import styles from "./SetDestination.module.css";
import { setDestination, tokenHasScope, WAYPOINT_SCOPE } from "../lib/esiUi.js";
import { showToast } from "../lib/toast.js";

// "Set destination" for the maps. One call to ESI's autopilot endpoint with
// the member's own token drives THEIR running game client: the route shows
// up in the client the way Dotlan's / Pathfinder's buttons do. Nothing here is
// stored or shared — it's the member telling their own client where to go.
//
// Two shapes share this file (and its CSS module):
//   <SetDestination auth systemId name />   — the pair of buttons for a side panel
//   <MapContextMenu  auth systemId name x y onClose extra />
//                                           — the right-click menu the Warzone
//                                             and Universe maps open on a system
//
// A session issued before the waypoint scope was added (0.97.0) can't make the
// call. Rather than a request that can only 403, the button reads the token's
// scopes and offers a re-login; the toast's action button starts it.

// Exported (0.115.0) for one-button callers like the Hunter tab's table rows,
// which want the same toasts and re-login offer without the button pair.
//
// `relogin` says which sign-in the "Log in again" offer starts: `tier`
// ("member" by default; the Hunter passes "hunter" for a paid guest, who must
// be asked for the two scopes the page uses rather than all seven member ones)
// and `returnTab`, so the login lands back where it started.
export async function runSetDestination(auth, systemId, mode, name, relogin) {
  return run(auth, systemId, mode, name, relogin);
}

async function run(auth, systemId, mode, name, { tier = "member", returnTab } = {}) {
  try {
    const token = await auth.getAccessToken();
    await setDestination(token, systemId, mode);
    showToast(mode === "set" ? `Destination set: ${name}` : `Waypoint added: ${name}`);
  } catch (err) {
    if (err?.needsReauth) {
      showToast(err.message, {
        actionLabel: "Log in again",
        onAction: () => { auth.logout?.(); auth.login?.(tier, returnTab ? { returnTab } : undefined); },
        duration: 8000,
      });
    } else {
      showToast(err?.message || "Could not set destination.");
    }
  }
}

/** Does the current session carry the waypoint scope? null while unknown. */
function useHasWaypointScope(auth) {
  const [has, setHas] = useState(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const token = await auth.getAccessToken();
        if (!cancelled) setHas(tokenHasScope(token, WAYPOINT_SCOPE));
      } catch {
        if (!cancelled) setHas(false);
      }
    })();
    return () => { cancelled = true; };
  }, [auth]);
  return has;
}

export default function SetDestination({ auth, systemId, name, compact = false, relogin }) {
  const [busy, setBusy] = useState(null);
  const hasScope = useHasWaypointScope(auth);
  if (!auth || !systemId) return null;

  async function go(mode) {
    setBusy(mode);
    try { await run(auth, systemId, mode, name, relogin); } finally { setBusy(null); }
  }

  const title = hasScope === false
    ? "Your login predates the in-game waypoint permission — log out and back in to enable this"
    : "Sets the autopilot destination in your running EVE client";

  return (
    <span className={`${styles.group} ${compact ? styles.compact : ""}`}>
      <button
        type="button"
        className={`${styles.btn} ${hasScope === false ? styles.needsScope : ""}`}
        onClick={() => go("set")}
        disabled={busy != null}
        title={title}
      >
        {busy === "set" ? "…" : "⌖ Set destination"}
      </button>
      <button
        type="button"
        className={`${styles.btn} ${styles.secondary} ${hasScope === false ? styles.needsScope : ""}`}
        onClick={() => go("add")}
        disabled={busy != null}
        title={hasScope === false ? title : "Adds this system as a waypoint without clearing your current route"}
        aria-label={`Add ${name} as a waypoint`}
      >
        {busy === "add" ? "…" : "+ waypoint"}
      </button>
    </span>
  );
}

/**
 * Right-click menu for a map system. Positioned at the pointer (fixed), closes
 * on outside click / Escape / scroll. `extra` adds tab-specific rows (e.g.
 * "PvP scan here") as [{ label, onClick, href? }].
 */
export function MapContextMenu({ auth, systemId, name, x, y, onClose, extra = [] }) {
  const ref = useRef(null);
  const hasScope = useHasWaypointScope(auth);
  // Opened by a long press on touch: the finger lifting afterwards can still
  // produce a pointerup / compatibility mouse event at the map, which would
  // read as an "outside" press and close the menu the instant it appeared.
  // Ignore outside presses for a beat after opening.
  const openedAt = useRef(Date.now());

  useEffect(() => {
    function onDown(e) {
      if (Date.now() - openedAt.current < 400) return;
      if (ref.current && !ref.current.contains(e.target)) onClose?.();
    }
    function onKey(e) { if (e.key === "Escape") onClose?.(); }
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onClose, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onClose, true);
    };
  }, [onClose]);

  // Keep the menu on screen near the right/bottom edges.
  const style = {
    left: Math.min(x, (typeof window !== "undefined" ? window.innerWidth : 9999) - 230),
    top: Math.min(y, (typeof window !== "undefined" ? window.innerHeight : 9999) - 200),
  };

  async function pick(mode) {
    onClose?.();
    await run(auth, systemId, mode, name);
  }

  const scopeHint = hasScope === false ? " (needs re-login)" : "";

  return (
    <div ref={ref} className={styles.menu} style={style} role="menu" aria-label={`${name} actions`}>
      <div className={styles.menuTitle}>{name}</div>
      <button type="button" role="menuitem" className={styles.item} onClick={() => pick("set")}>
        ⌖ Set destination{scopeHint}
      </button>
      <button type="button" role="menuitem" className={styles.item} onClick={() => pick("add")}>
        + Add waypoint{scopeHint}
      </button>
      <button type="button" role="menuitem" className={styles.item} onClick={() => pick("first")}>
        ↑ Add as first waypoint{scopeHint}
      </button>
      {extra.length > 0 && <div className={styles.sep} />}
      {extra.map((row) => (
        row.href ? (
          <a key={row.label} role="menuitem" className={styles.item} href={row.href} target={row.external ? "_blank" : undefined} rel={row.external ? "noreferrer" : undefined} onClick={() => onClose?.()}>
            {row.label}
          </a>
        ) : (
          <button key={row.label} type="button" role="menuitem" className={styles.item} onClick={() => { onClose?.(); row.onClick?.(); }}>
            {row.label}
          </button>
        )
      ))}
    </div>
  );
}
