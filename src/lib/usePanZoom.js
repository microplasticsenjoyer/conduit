import { useState, useEffect, useCallback, useRef } from "react";

// Pan/zoom for an SVG map: wheel zoom about the cursor, drag to pan, two-finger
// pinch about the gesture midpoint, plus programmatic zoom/reset/focus.
//
// Extracted from Warzone.jsx so the Universe Map tab can reuse it rather than
// re-derive the two non-obvious workarounds baked in below (the non-passive
// wheel listener and the deferred pointer capture) — both are load-bearing and
// were found the hard way.
//
// `world` is the map's coordinate space: { w, h } for a box anchored at 0,0, or
// { x, y, w, h } to anchor elsewhere (a region's content bounds, say). Reset
// and the zoom clamp are both derived from it, so a caller that swaps in a
// different world gets a fresh, correctly-framed viewport.
//
// Returns { vb, svgRef, handlers, zoomBy, reset, focusOn, setVb, toWorld,
// deltaToWorld } — spread `handlers` onto the <svg>, bind `svgRef`, and render
// viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}.
//
// Note for callers that make map contents draggable: calling
// stopPropagation() in a child's own onPointerDown is enough to disable
// panning for that gesture. onPointerMove below early-returns for a pointer it
// never saw go down, so the pan never engages — there is no need for an
// "enabled" flag, and adding one would duplicate bookkeeping that already works.

// How far in and out of the world box zooming may go.
const MAX_ZOOM_IN = 14;   // narrowest viewport = world width / 14
const MAX_ZOOM_OUT = 1.4; // widest viewport = world width * 1.4
// Movement (px) before a pointer-down becomes a drag rather than a click.
const DRAG_SLOP = 4;

export function usePanZoom(world) {
  const { x: wx = 0, y: wy = 0, w, h } = world || {};
  const [vb, setVb] = useState({ x: wx, y: wy, w, h });
  const svgRef = useRef(null);
  const dragRef = useRef(null);
  const pointersRef = useRef(new Map());
  const pinchRef = useRef(null);

  // Mirror of `vb` for callbacks that must read the *current* viewport without
  // being re-created on every pan frame — the node-drag handler in particular,
  // which converts pointer deltas to world units many times a second.
  const vbRef = useRef(vb);
  vbRef.current = vb;

  const reset = useCallback(() => setVb({ x: wx, y: wy, w, h }), [wx, wy, w, h]);
  // Re-frame whenever the world changes (new region, new warzone). Identity of
  // `reset` only changes with the world's numbers, so ordinary re-renders and
  // background refreshes never yank the viewport.
  useEffect(() => { reset(); }, [reset]);

  const clampW = useCallback(
    (next) => Math.max(w / MAX_ZOOM_IN, Math.min(w * MAX_ZOOM_OUT, next)),
    [w]
  );

  // Zoom about an arbitrary point in world coordinates.
  const zoomAbout = useCallback((mx, my, factor) => {
    setVb((cur) => {
      const newW = clampW(cur.w * factor);
      const scale = newW / cur.w;
      return {
        x: mx - (mx - cur.x) * scale,
        y: my - (my - cur.y) * scale,
        w: newW,
        h: cur.h * scale,
      };
    });
  }, [clampW]);

  // Zoom about the viewport centre (the +/- buttons).
  const zoomBy = useCallback((factor) => {
    setVb((cur) => {
      const newW = clampW(cur.w * factor);
      const scale = newW / cur.w;
      const cx = cur.x + cur.w / 2;
      const cy = cur.y + cur.h / 2;
      return {
        x: cx - (cx - cur.x) * scale,
        y: cy - (cy - cur.y) * scale,
        w: newW,
        h: cur.h * scale,
      };
    });
  }, [clampW]);

  // Centre on a point at `zoom`x the world width, keeping the world's aspect
  // so nothing squishes. Used by jump-to-system / deep links.
  const focusOn = useCallback((x, y, zoom = 6) => {
    const tw = w / zoom;
    const th = h / zoom;
    setVb({ x: x - tw / 2, y: y - th / 2, w: tw, h: th });
  }, [w, h]);

  // Screen → world conversions, for callers that drag things *on* the map
  // rather than dragging the map itself. Both read the live
  // viewport from the ref, so the returned callbacks are stable across pans.
  const toWorld = useCallback((clientX, clientY) => {
    const svg = svgRef.current;
    const cur = vbRef.current;
    if (!svg) return { x: cur.x, y: cur.y };
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x: cur.x, y: cur.y };
    return {
      x: cur.x + ((clientX - rect.left) / rect.width) * cur.w,
      y: cur.y + ((clientY - rect.top) / rect.height) * cur.h,
    };
  }, []);

  // A pixel delta in world units. Not derivable by subtracting two toWorld
  // calls in a zoomed viewport without also carrying the origin, so it gets its
  // own helper.
  const deltaToWorld = useCallback((dxPx, dyPx) => {
    const svg = svgRef.current;
    const cur = vbRef.current;
    if (!svg) return { dx: 0, dy: 0 };
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return { dx: 0, dy: 0 };
    return { dx: (dxPx / rect.width) * cur.w, dy: (dyPx / rect.height) * cur.h };
  }, []);

  // Wheel zoom about the cursor. Native listener with { passive: false }:
  // React's synthetic onWheel is registered passive, so preventDefault (to stop
  // the page scrolling under the map) would be ignored there.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e) => {
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
      setVb((cur) => {
        const mx = cur.x + ((e.clientX - rect.left) / rect.width) * cur.w;
        const my = cur.y + ((e.clientY - rect.top) / rect.height) * cur.h;
        const newW = clampW(cur.w * Math.pow(1.0015, e.deltaY));
        const scale = newW / cur.w;
        return {
          x: mx - (mx - cur.x) * scale,
          y: my - (my - cur.y) * scale,
          w: newW,
          h: cur.h * scale,
        };
      });
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [clampW]);

  const onPointerDown = useCallback((e) => {
    // Ignore secondary mouse buttons; touch/pen always report button 0.
    if (e.pointerType === "mouse" && e.button !== 0) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointersRef.current.size >= 2) {
      // Second finger down → start a pinch, abandon any single-finger pan.
      const pts = [...pointersRef.current.values()];
      pinchRef.current = { dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) };
      dragRef.current = null;
    } else {
      // First pointer down. Do NOT capture yet — capturing here makes Firefox
      // dispatch the subsequent click to the <svg> instead of the node, which
      // silently breaks selection. We capture on first real movement.
      dragRef.current = { px: e.clientX, py: e.clientY, id: e.pointerId, captured: false };
    }
  }, []);

  const onPointerMove = useCallback((e) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();

    // Two pointers → pinch-zoom about the gesture midpoint.
    if (pointersRef.current.size >= 2 && pinchRef.current) {
      const pts = [...pointersRef.current.values()];
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const prev = pinchRef.current.dist || dist;
      pinchRef.current.dist = dist;
      if (!dist) return;
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      setVb((cur) => {
        const mx = cur.x + ((midX - rect.left) / rect.width) * cur.w;
        const my = cur.y + ((midY - rect.top) / rect.height) * cur.h;
        // fingers spreading (dist↑) → factor < 1 → zoom in
        const newW = clampW(cur.w * (prev / dist));
        const scale = newW / cur.w;
        return {
          x: mx - (mx - cur.x) * scale,
          y: my - (my - cur.y) * scale,
          w: newW,
          h: cur.h * scale,
        };
      });
      return;
    }

    // Single pointer → pan.
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return;
    if (!d.captured) {
      // Only treat it as a drag (and capture) once the pointer actually moves,
      // so a plain tap/click still reaches the node's onClick.
      if (Math.abs(e.clientX - d.px) < DRAG_SLOP && Math.abs(e.clientY - d.py) < DRAG_SLOP) return;
      try { e.currentTarget.setPointerCapture(d.id); } catch { /* not supported */ }
      d.captured = true;
    }
    const px = d.px;
    const py = d.py;
    d.px = e.clientX;
    d.py = e.clientY;
    setVb((cur) => ({
      ...cur,
      x: cur.x - ((e.clientX - px) / rect.width) * cur.w,
      y: cur.y - ((e.clientY - py) / rect.height) * cur.h,
    }));
  }, [clampW]);

  const onPointerUp = useCallback((e) => {
    pointersRef.current.delete(e.pointerId);
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* not captured */ }
    if (pointersRef.current.size < 2) pinchRef.current = null;
    if (pointersRef.current.size === 1) {
      // Lifting one finger of a pinch → resume panning with the one that's left.
      const [id, p] = [...pointersRef.current.entries()][0];
      dragRef.current = { px: p.x, py: p.y, id, captured: false };
    } else if (pointersRef.current.size === 0) {
      dragRef.current = null;
    }
  }, []);

  return {
    vb,
    setVb,
    svgRef,
    zoomBy,
    zoomAbout,
    reset,
    focusOn,
    toWorld,
    deltaToWorld,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel: onPointerUp,
    },
  };
}
