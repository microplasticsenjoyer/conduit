import { describe, it, expect } from "vitest";
import { placeTip } from "./infoTipLogic.js";

const viewport = { width: 1000, height: 800 };
const tip = { width: 200, height: 60 };

describe("placeTip", () => {
  it("centers under the anchor", () => {
    const p = placeTip({ anchor: { left: 490, right: 510, top: 100, bottom: 115 }, tip, viewport });
    expect(p).toEqual({ left: 400, top: 121 });
  });

  it("lines up an edge when asked", () => {
    const anchor = { left: 490, right: 510, top: 100, bottom: 115 };
    expect(placeTip({ anchor, tip, viewport, align: "left" }).left).toBe(490);
    expect(placeTip({ anchor, tip, viewport, align: "right" }).left).toBe(310);
  });

  it("never leaves the viewport sideways", () => {
    expect(placeTip({ anchor: { left: 2, right: 17, top: 100, bottom: 115 }, tip, viewport }).left).toBe(8);
    expect(placeTip({ anchor: { left: 980, right: 995, top: 100, bottom: 115 }, tip, viewport }).left).toBe(792);
    // A popover wider than the screen still starts at the margin.
    expect(placeTip({ anchor: { left: 50, right: 65, top: 10, bottom: 25 }, tip: { width: 400, height: 60 }, viewport: { width: 320, height: 600 } }).left).toBe(8);
  });

  it("flips above when there is no room below", () => {
    const p = placeTip({ anchor: { left: 490, right: 510, top: 760, bottom: 775 }, tip, viewport });
    expect(p.top).toBe(760 - 6 - 60);
  });

  it("stays below when there is no room above either", () => {
    const p = placeTip({ anchor: { left: 10, right: 25, top: 20, bottom: 35 }, tip: { width: 200, height: 900 }, viewport });
    expect(p.top).toBe(41);
  });

  it("converts screen pixels to the zoomed page's own pixels", () => {
    // At zoom 1.25 an anchor at screen x=500..525 is at 400..420 in page px.
    const p = placeTip({ anchor: { left: 500, right: 525, top: 125, bottom: 150 }, tip, viewport: { width: 1250, height: 1000 }, zoom: 1.25 });
    expect(p).toEqual({ left: 310, top: 126 });
  });
});
