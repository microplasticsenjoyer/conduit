// Where an InfoTip's popover goes. Pure, so the edge cases are tested in Node
// (infoTipLogic.test.js) rather than found on someone's phone.
//
// Inputs are in SCREEN pixels (getBoundingClientRect / innerWidth); the result
// is in the popover's own CSS pixels, which differ by `zoom` on desktop, where
// the page is painted at 1.25 (see --ui-zoom in index.css).

const GAP = 6; // between the button and the popover
const EDGE = 8; // kept clear of the viewport edge

/**
 * `{ left, top }` for a fixed-position popover.
 *
 * align "center" centers it under the anchor, "left" lines up left edges,
 * "right" lines up right edges; whichever is asked for, the result is clamped
 * so the popover stays on screen. It opens below the anchor, and flips above
 * when there is no room below and there is room above.
 */
export function placeTip({ anchor, tip, viewport, zoom = 1, align = "center" }) {
  const z = zoom > 0 && Number.isFinite(zoom) ? zoom : 1;
  // Work in the popover's own pixels throughout.
  const a = { left: anchor.left / z, right: anchor.right / z, top: anchor.top / z, bottom: anchor.bottom / z };
  const vw = viewport.width / z;
  const vh = viewport.height / z;

  let left;
  if (align === "left") left = a.left;
  else if (align === "right") left = a.right - tip.width;
  else left = (a.left + a.right) / 2 - tip.width / 2;
  const maxLeft = Math.max(EDGE, vw - tip.width - EDGE);
  left = Math.min(Math.max(left, EDGE), maxLeft);

  let top = a.bottom + GAP;
  const fitsBelow = top + tip.height <= vh - EDGE;
  const fitsAbove = a.top - GAP - tip.height >= EDGE;
  if (!fitsBelow && fitsAbove) top = a.top - GAP - tip.height;

  return { left: Math.round(left), top: Math.round(top) };
}
