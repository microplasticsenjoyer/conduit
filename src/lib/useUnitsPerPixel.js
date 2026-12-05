import { useEffect, useState } from "react";

/**
 * Map units per CSS pixel for a viewBox rendered with the default
 * preserveAspectRatio ("meet"), so whichever axis is the constraint wins.
 *
 * This is what lets an SVG draw something at a *constant on-screen size* at any
 * zoom: a font-size or a stroke-width written in map units is 3px on a phone and
 * a slab on a desktop, because the viewBox does the scaling. Divide by this and
 * the thing holds its size.
 *
 * Returns null until the element has been measured — callers fall back to a
 * units-based size for that first paint rather than rendering nothing.
 *
 * Used by the Universe Map and the Jump Planner's route map (label sizing).
 */
export function useUnitsPerPixel(svgRef, vb) {
  const [size, setSize] = useState(null);
  useEffect(() => {
    const el = svgRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width, height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [svgRef]);
  if (!size?.width || !size?.height) return null;
  return 1 / Math.min(size.width / vb.w, size.height / vb.h);
}
