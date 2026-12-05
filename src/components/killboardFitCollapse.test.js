import { describe, it, expect } from "vitest";
import { collapseFitItems } from "./killboardFit.js";

describe("collapseFitItems", () => {
  it("folds repeats of a type into one row, summing quantities and ISK", () => {
    const rows = collapseFitItems([
      { typeId: 1, name: "Gun", qtyDestroyed: 1, qtyDropped: 0, value: 100 },
      { typeId: 2, name: "Ammo", qtyDestroyed: 1, qtyDropped: 0, value: 5 },
      { typeId: 1, name: "Gun", qtyDestroyed: 0, qtyDropped: 1, value: 100 },
      { typeId: 1, name: "Gun", qtyDestroyed: 0, qtyDropped: 1, value: 100 },
    ]);
    expect(rows).toEqual([
      { typeId: 1, name: "Gun", qtyDestroyed: 1, qtyDropped: 2, value: 300 },
      { typeId: 2, name: "Ammo", qtyDestroyed: 1, qtyDropped: 0, value: 5 },
    ]);
  });

  it("keeps an unpriced item at 0 value rather than dropping it", () => {
    expect(collapseFitItems([{ typeId: 9, name: "Odd", qtyDestroyed: 2, qtyDropped: 0, value: 0 }]))
      .toEqual([{ typeId: 9, name: "Odd", qtyDestroyed: 2, qtyDropped: 0, value: 0 }]);
  });

  it("keeps an unknown value null and sorts it last", () => {
    const rows = collapseFitItems([
      { typeId: 7, name: "Unknown", qtyDestroyed: 1, qtyDropped: 0, value: null },
      { typeId: 7, name: "Unknown", qtyDestroyed: 1, qtyDropped: 0, value: null },
      { typeId: 8, name: "Cheap", qtyDestroyed: 1, qtyDropped: 0, value: 0 },
    ]);
    expect(rows.map((r) => [r.typeId, r.value, r.qtyDestroyed])).toEqual([[8, 0, 1], [7, null, 2]]);
  });

  it("handles a missing list", () => {
    expect(collapseFitItems(undefined)).toEqual([]);
  });
});
