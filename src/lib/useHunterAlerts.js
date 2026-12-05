// The Hunter tab's opt-in alerts: a short sound and/or a desktop notification
// when a system within range — or, in the region view (0.116.0), anywhere in
// the region — becomes Rising as a new EVE hour lands. `area` is how the
// notification names it ("near you" / "in Fountain"), and each rising entry's
// `where` says where the system is ("3j" / its constellation). Browser
// only, while the tab is open — nothing is posted anywhere.
//
// The rule (planAlerts in hunterLogic.js): only for an hour NEWER than the one
// on screen when alerts were switched on, once per system per hour, and never
// because the reading is of somewhere else — a jump, a new radius or a new
// sensitivity (`context`) re-arms on the hour now on screen instead of ringing.
// The first ring is the first fresh hour.
//
// The page keeps refreshing in a background tab while alerts are on (see
// useHunterData's keepAliveHiddenRef), since a hidden tab is exactly when an
// alert is worth having.
//
// Sound is a WebAudio beep — no asset. Browsers refuse to start audio outside
// a user gesture, so the AudioContext is made inside the click that picks a
// sound mode — and, when that mode was restored from a previous visit, on the
// first click or key press anywhere on the page. Until then `soundBlocked`
// says so, rather than the select showing "Sound" over a beep that can't play.
//
// The same honesty for notifications: a desktop mode the browser won't allow
// (blocked, unsupported, or a permission the browser has since forgotten) is
// never kept — desktop falls back to off and "both" to sound — and `blocked`
// says why, so the page never shows "Desktop" over alerts that cannot fire, nor
// keeps a hidden tab polling for them (2026-10-27 review).


import { useCallback, useEffect, useRef, useState } from "react";
import { planAlerts, normalizeAlertMode, readPref, writePref, signed } from "../components/hunterLogic.js";

function beep(ctx) {
  try {
    if (ctx.state === "suspended") ctx.resume();
    const t = ctx.currentTime;
    for (const [i, f] of [[0, 880], [0.18, 1175]]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = f;
      gain.gain.setValueAtTime(0.0001, t + i);
      gain.gain.exponentialRampToValueAtTime(0.2, t + i + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + i + 0.16);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t + i);
      osc.stop(t + i + 0.17);
    }
  } catch { /* no audio — the notification (if any) still shows */ }
}

export function notificationsSupported() {
  return typeof window !== "undefined" && "Notification" in window;
}

const wantsSound = (m) => m === "sound" || m === "both";
const wantsDesktop = (m) => m === "desktop" || m === "both";
// What a mode becomes when notifications can't be shown.
const withoutDesktop = (m) => (m === "both" ? "sound" : m === "desktop" ? "off" : m);
const currentPermission = () => (notificationsSupported() ? Notification.permission : "unsupported");

// The restored mode, checked against what the browser allows now.
function restoredMode() {
  const saved = normalizeAlertMode(readPref("alerts", "off"));
  const p = currentPermission();
  if (!wantsDesktop(saved) || p === "granted") return { mode: saved, blocked: null };
  return { mode: withoutDesktop(saved), blocked: { mode: saved, reason: p === "default" ? "reverted" : p } };
}

function makeAudio() {
  if (typeof window === "undefined") return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  try { return new Ctx(); } catch { return null; }
}

// One alert, through whichever channels the mode has.
function ring(mode, audio, title, body, tag) {
  if (wantsSound(mode) && audio) beep(audio);
  if (wantsDesktop(mode) && notificationsSupported() && Notification.permission === "granted") {
    try {
      new Notification(title, { body, tag });
    } catch { /* some browsers only allow notifications from a service worker */ }
  }
}

export function useHunterAlerts({ hour, rising, context, area = "near you" }) {
  const [initial] = useState(restoredMode);
  const [mode, setModeState] = useState(initial.mode);
  const [blocked, setBlocked] = useState(initial.blocked);
  const [permission, setPermission] = useState(currentPermission);
  const [soundReady, setSoundReady] = useState(false);
  const audioRef = useRef(null);
  const stateRef = useRef(null);
  const alertedRef = useRef(new Set());

  // A sound mode restored from a previous visit: arm on the first gesture.
  useEffect(() => {
    if (!wantsSound(mode) || audioRef.current || typeof window === "undefined") return undefined;
    const arm = () => {
      if (!audioRef.current) audioRef.current = makeAudio();
      try { audioRef.current?.resume?.(); } catch { /* ignore */ }
      if (audioRef.current) setSoundReady(true);
      window.removeEventListener("pointerdown", arm, true);
      window.removeEventListener("keydown", arm, true);
    };
    window.addEventListener("pointerdown", arm, true);
    window.addEventListener("keydown", arm, true);
    return () => {
      window.removeEventListener("pointerdown", arm, true);
      window.removeEventListener("keydown", arm, true);
    };
  }, [mode]);

  // Choosing a mode is the user gesture both browser features need.
  const setMode = useCallback(async (next) => {
    const m = normalizeAlertMode(next);
    if (wantsSound(m) && !audioRef.current) {
      audioRef.current = makeAudio();
      if (audioRef.current) setSoundReady(true);
    }
    let effective = m;
    let why = null;
    if (wantsDesktop(m)) {
      let p = currentPermission();
      if (p === "default") p = await Notification.requestPermission().catch(() => "denied");
      setPermission(p);
      if (p !== "granted") {
        effective = withoutDesktop(m);
        why = { mode: m, reason: p === "unsupported" ? "unsupported" : "denied" };
      }
    }
    stateRef.current = null; // re-arm on the hour now on screen
    setBlocked(why);
    setModeState(effective);
    writePref("alerts", effective);
  }, []);

  useEffect(() => {
    if (mode === "off") return;
    const plan = planAlerts({
      hour, context, risingIds: (rising || []).map((r) => r.id),
      state: stateRef.current, alerted: alertedRef.current,
    });
    stateRef.current = plan.state;
    const ids = plan.ids;
    if (!ids.length) return;
    for (const id of ids) alertedRef.current.add(`${hour}|${id}`);
    const named = ids.map((id) => rising.find((r) => r.id === id)).filter(Boolean);
    const lines = named.slice(0, 3).map((r) => `${r.name} ${signed(r.delta)} (${r.where ?? `${r.jumps}j`})`);
    const more = named.length > 3 ? ` +${named.length - 3} more` : "";

    ring(mode, audioRef.current, `${named.length} system${named.length === 1 ? "" : "s"} rising ${area}`, `${lines.join(" · ")}${more}`, "conduit-hunter");
  }, [hour, rising, mode, context, area]);

  return { mode, setMode, permission, blocked, soundBlocked: wantsSound(mode) && !soundReady };
}
