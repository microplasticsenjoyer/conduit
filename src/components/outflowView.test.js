import { describe, it, expect } from "vitest";
import {
  sortReasons, reasonTone, eventTitle, divisionLabel, filterTimeline,
  sortMembers, buildTimelineCsv, emptyStateFor, isBaseline,
} from "./outflowView.js";

describe("sortReasons", () => {
  it("puts the alarming reasons first", () => {
    const out = sortReasons(["top 20% outflow", "roles granted 6h earlier", "withdrawal"]);
    expect(out[0]).toMatch(/roles granted/);
    expect(out[1]).toBe("withdrawal");
  });
  it("keeps unknown reasons last without dropping them", () => {
    const out = sortReasons(["something new", "withdrawal"]);
    expect(out).toHaveLength(2);
    expect(out[1]).toBe("something new");
  });
  it("handles an empty list", () => {
    expect(sortReasons(undefined)).toEqual([]);
  });
});

describe("reasonTone", () => {
  it("marks the genuinely alarming ones bad", () => {
    expect(reasonTone("roles granted 6h earlier")).toBe("bad");
    expect(reasonTone("unexplained")).toBe("bad");
    expect(reasonTone("outside pilot")).toBe("bad");
    expect(reasonTone("blueprint original")).toBe("bad");
  });
  it("marks an explanation ok, not alarming", () => {
    expect(reasonTone("on a finished contract")).toBe("ok");
    expect(reasonTone("sold on the market")).toBe("ok");
  });
  it("marks attribution informational — knowing who is not itself suspicious", () => {
    expect(reasonTone("attributed")).toBe("info");
  });
});

describe("eventTitle", () => {
  const names = { 34: "Tritanium" };
  it("humanizes a journal ref_type", () => {
    expect(eventTitle({ type: "journal", title: "corporation_account_withdrawal" }))
      .toBe("corporation account withdrawal");
  });
  it("names the item and quantity for a removal", () => {
    expect(eventTitle({ type: "movement", title: "removed", typeId: 34, quantity: 5000 }, names))
      .toBe("Removed: 5,000 x Tritanium");
  });
  it("drops the count for a single item", () => {
    expect(eventTitle({ type: "movement", title: "removed", typeId: 34, quantity: 1 }, names))
      .toBe("Removed: Tritanium");
  });
  it("falls back to the type id when the name is unresolved", () => {
    expect(eventTitle({ type: "movement", title: "removed", typeId: 99, quantity: 1 }, names))
      .toBe("Removed: Type 99");
  });
  it("labels a role grant", () => {
    expect(eventTitle({ type: "roles" })).toBe("Role granted");
  });
});

describe("divisionLabel", () => {
  it("names the seven hangar divisions", () => {
    expect(divisionLabel("CorpSAG1")).toBe("Division 1");
    expect(divisionLabel("CorpSAG7")).toBe("Division 7");
  });
  it("names deliveries", () => {
    expect(divisionLabel("CorpDeliveries")).toBe("Deliveries");
  });
  it("passes anything else through", () => {
    expect(divisionLabel("Hangar")).toBe("Hangar");
    expect(divisionLabel(null)).toBe("");
  });
});

describe("filterTimeline", () => {
  const events = [
    { type: "journal", characterId: 1 },
    { type: "movement", characterId: 2 },
    { type: "roles", characterId: 1 },
  ];
  it("returns everything by default", () => {
    expect(filterTimeline(events)).toHaveLength(3);
  });
  it("filters by feed", () => {
    expect(filterTimeline(events, { type: "journal" })).toHaveLength(1);
  });
  it("filters by member", () => {
    expect(filterTimeline(events, { characterId: 1 })).toHaveLength(2);
  });
  it("combines both filters", () => {
    expect(filterTimeline(events, { type: "roles", characterId: 1 })).toHaveLength(1);
  });
});

describe("sortMembers", () => {
  const rows = [
    { characterId: 1, iskOut: 1e9, itemValueOut: 0, roleGrants: 0, events: 1 },
    { characterId: 2, iskOut: 0, itemValueOut: 5e9, roleGrants: 2, events: 3 },
  ];
  it("sorts by combined value by default", () => {
    expect(sortMembers(rows, "total")[0].characterId).toBe(2);
  });
  it("sorts by ISK alone", () => {
    expect(sortMembers(rows, "isk")[0].characterId).toBe(1);
  });
  it("respects the direction", () => {
    expect(sortMembers(rows, "isk", "asc")[0].characterId).toBe(2);
  });
  it("does not mutate the input", () => {
    const copy = [...rows];
    sortMembers(rows, "isk");
    expect(rows).toEqual(copy);
  });
});

describe("buildTimelineCsv", () => {
  it("emits a header and one row per event", () => {
    const csv = buildTimelineCsv(
      [{ at: "2026-09-20T12:00:00Z", characterId: 1, type: "journal",
         title: "corporation_account_withdrawal", amount: -5e9, detail: null,
         reasons: ["withdrawal"], rank: 4 }],
      { 1: "Bob" }
    );
    const lines = csv.split("\n");
    expect(lines[0]).toBe("when,who,feed,what,amount,detail,flags,rank");
    expect(lines[1]).toContain("Bob");
    expect(lines[1]).toContain("-5000000000");
  });

  it("quotes a field containing a comma", () => {
    const csv = buildTimelineCsv([{ type: "journal", title: "x", detail: "a, b", reasons: [], rank: 1 }]);
    expect(csv.split("\n")[1]).toContain('"a, b"');
  });

  it("escapes embedded quotes", () => {
    const csv = buildTimelineCsv([{ type: "journal", title: "x", detail: 'say "hi"', reasons: [], rank: 1 }]);
    expect(csv.split("\n")[1]).toContain('"say ""hi"""');
  });
});

describe("emptyStateFor", () => {
  it("distinguishes never-configured from nothing-found", () => {
    expect(emptyStateFor({ configured: false })).toMatch(/never been set up/);
  });

  it("distinguishes a grant that covers nothing", () => {
    expect(emptyStateFor({ configured: true, capabilities: [] })).toMatch(/covers none/);
  });

  it("says the ALSC caveat rather than implying the hangars are clean", () => {
    // An empty container-log table reads as "nothing was taken". It actually
    // means "we cannot see who takes anything". Those must never share copy.
    const msg = emptyStateFor({
      configured: true, capabilities: ["containers"],
      feeds: { containersPresent: false, journalAt: "2026-09-20T12:00:00Z" },
    });
    expect(msg).toMatch(/Audit Log Secure Container/);
    expect(msg).not.toMatch(/Nothing needs review/);
  });

  it("says it is still waiting before the first ingest", () => {
    expect(emptyStateFor({ configured: true, capabilities: ["wallet"], feeds: {} }))
      .toMatch(/first ingest/);
  });

  it("reports an actual all-clear once the feeds have run", () => {
    expect(emptyStateFor({
      configured: true, capabilities: ["wallet"],
      feeds: { journalAt: "2026-09-20T12:00:00Z", containersPresent: true },
    })).toMatch(/Nothing needs review/);
  });
});

describe("isBaseline", () => {
  it("is true right after the first snapshot, when there is nothing to diff", () => {
    expect(isBaseline({ assetsAt: "2026-09-20T12:00:00Z", assetItemCount: 0 })).toBe(true);
  });
  it("is false once a real snapshot exists", () => {
    expect(isBaseline({ assetsAt: "2026-09-20T12:00:00Z", assetItemCount: 5000 })).toBe(false);
  });
  it("is false before any snapshot at all", () => {
    expect(isBaseline({})).toBe(false);
  });
});
