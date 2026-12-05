import { describe, it, expect } from "vitest";
import { mergeHistory } from "./AppraisalHistory.jsx";

describe("mergeHistory", () => {
  it("keeps local titles and adds server-only rows", () => {
    const local = [{ slug: "aaa111", title: "Loot", itemCount: 3, totalSell: 10, totalBuy: 8, createdAt: "2026-09-01T00:00:00Z", viewedAt: "2026-09-02T00:00:00Z" }];
    const remote = [
      { slug: "aaa111", itemCount: 3, totalSell: 10, totalBuy: 8, createdAt: "2026-09-01T00:00:00Z", stationId: 60003760 },
      { slug: "bbb222", itemCount: 1, totalSell: 5, totalBuy: 4, createdAt: "2026-08-30T00:00:00Z", stationId: 60003760 },
    ];
    const merged = mergeHistory(local, remote);
    expect(merged.map((e) => e.slug)).toEqual(["aaa111", "bbb222"]);
    expect(merged[0].title).toBe("Loot");
    expect(merged[0].remote).toBe(true);
    expect(merged[1].title).toBeNull();
    expect(merged[1].local).toBe(false);
  });
  it("works with no server list at all", () => {
    const local = [{ slug: "x", createdAt: "2026-09-01T00:00:00Z" }];
    expect(mergeHistory(local, null)).toHaveLength(1);
    expect(mergeHistory([], undefined)).toEqual([]);
  });
});
