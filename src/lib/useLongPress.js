import { useCallback, useEffect, useRef } from "react";

// Long-press → the touch equivalent of right-click, for the map systems.
//
// Phones have no context menu gesture the app can rely on: Android fires
// `contextmenu` on a long press, iOS Safari never does. So the maps attach
// these handlers to each system node and open the same MapContextMenu after
// the finger has rested LONG_PRESS_MS without wandering more than
// LONG_PRESS_SLOP_PX. Mouse pointers are ignored — they have right-click, and
// a slow click must not open a menu.
//
// Two details are load-bearing:
//   - The move/up listeners go on `document`, not the node. usePanZoom takes
//     pointer capture once a drag passes 4px, and from then on the node never
//     hears another event for that pointer — a node-local listener would let
//     the timer fire at the end of a pan.
//   - `onPointerDown` does NOT stop propagation, so a drag that starts on a
//     system still pans the map.
//
// Usage: `const longPress = useLongPress((id, x, y) => …)` then
// `<g {...longPress(system.id)}>`. The callback gets the viewport coordinates
// the menu should open at.

export const LONG_PRESS_MS = 500;
export const LONG_PRESS_SLOP_PX = 10;

export function useLongPress(onLongPress, { ms = LONG_PRESS_MS, slop = LONG_PRESS_SLOP_PX } = {}) {
  const pending = useRef(null); // { id, x, y, pointerId, timer, cleanup }
  const cbRef = useRef(onLongPress);
  useEffect(() => { cbRef.current = onLongPress; }, [onLongPress]);

  const cancel = useCallback(() => {
    const p = pending.current;
    if (!p) return;
    clearTimeout(p.timer);
    p.cleanup();
    pending.current = null;
  }, []);

  useEffect(() => cancel, [cancel]); // unmount

  return useCallback((id) => ({
    onPointerDown: (e) => {
      if (e.pointerType === "mouse") return;
      cancel();
      const { clientX: x, clientY: y, pointerId } = e;
      const onMove = (ev) => {
        const p = pending.current;
        if (!p || ev.pointerId !== p.pointerId) return;
        if (Math.hypot(ev.clientX - p.x, ev.clientY - p.y) > slop) cancel();
      };
      const onEnd = (ev) => {
        const p = pending.current;
        if (p && ev.pointerId === p.pointerId) cancel();
      };
      document.addEventListener("pointermove", onMove, true);
      document.addEventListener("pointerup", onEnd, true);
      document.addEventListener("pointercancel", onEnd, true);
      const cleanup = () => {
        document.removeEventListener("pointermove", onMove, true);
        document.removeEventListener("pointerup", onEnd, true);
        document.removeEventListener("pointercancel", onEnd, true);
      };
      pending.current = {
        id, x, y, pointerId, cleanup,
        timer: setTimeout(() => {
          cleanup();
          pending.current = null;
          cbRef.current?.(id, x, y);
        }, ms),
      };
    },
  }), [cancel, ms, slop]);
}
