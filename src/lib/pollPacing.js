// Shared pacing for the tabs that poll while open (Fleet Comp's sheet today).
//
// The load-bearing idea is that "someone has this open" and "someone is using
// this" are different things, and only the second one is worth spending
// requests on. A poller drops to a slow DOZE_MS interval once nobody has
// interacted for DOZE_AFTER_MS, and stops entirely after DORMANT_AFTER_MS —
// a tab left open overnight is the biggest source of waste and the one nobody
// notices. Failures back off, capped at MAX_BACKOFF_MS.
//
// Deliberately NOT keyed on window focus: a sheet on a second monitor is
// unfocused and very much in use.
//
// These numbers came from the retired Chain tab's polling transport, which
// is where they were first measured against the free-plan request budget.

export const DOZE_MS = 60000;
export const MAX_BACKOFF_MS = 60000;

// No interaction for this long → drop to the dozing interval.
export const DOZE_AFTER_MS = 3 * 60 * 1000;
// …and this long → stop entirely until someone comes back.
export const DORMANT_AFTER_MS = 30 * 60 * 1000;

// What counts as "someone is using this". Deliberately excludes mousemove —
// a cursor crossing the window on the way somewhere else is not use, and
// listening to it would make the idle timer almost impossible to reach.
export const ACTIVITY_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart", "scroll"];
