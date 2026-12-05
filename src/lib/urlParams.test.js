import { describe, it, expect, beforeEach, vi } from "vitest";
import { readUrlParam, writeUrlParams } from "./urlParams.js";

// Tests run in Node with no jsdom, so stand up the two bits of `window` these
// helpers touch. Keeping the stub this small is the point: if the helpers ever
// need more of the DOM, that's a signal they've stopped being pure enough to
// share between tabs.
function setUrl(search, pathname = "/") {
  globalThis.window = {
    location: { search, pathname },
    history: {
      replaceState: vi.fn((_state, _title, url) => {
        const q = String(url).indexOf("?");
        globalThis.window.location.search = q === -1 ? "" : String(url).slice(q);
        globalThis.window.location.pathname = q === -1 ? String(url) : pathname;
      }),
    },
  };
}

beforeEach(() => { delete globalThis.window; });

describe("readUrlParam", () => {
  it("reads a param from the current query string", () => {
    setUrl("?tab=inventory&sub=status&fit=abc");
    expect(readUrlParam("fit")).toBe("abc");
    expect(readUrlParam("sub")).toBe("status");
  });

  it("returns null for an absent param", () => {
    setUrl("?tab=inventory");
    expect(readUrlParam("fit")).toBeNull();
  });

  it("decodes percent-encoded values", () => {
    setUrl("?q=Coercer%20Navy%20Issue");
    expect(readUrlParam("q")).toBe("Coercer Navy Issue");
  });

  it("returns null when there is no window (SSR / prerender)", () => {
    expect(readUrlParam("fit")).toBeNull();
  });
});

describe("writeUrlParams", () => {
  it("leaves : and , readable in the address bar (0.174.0)", () => {
    setUrl("?tab=jump");
    writeUrlParams({ avoid: "Ahbazon:Uedama", ids: "1,2" });
    expect(window.location.search).toBe("?tab=jump&avoid=Ahbazon:Uedama&ids=1,2");
    expect(new URLSearchParams(window.location.search).get("avoid")).toBe("Ahbazon:Uedama");
  });

  it("merges into the existing query string rather than replacing it", () => {
    setUrl("?tab=inventory&sub=status");
    writeUrlParams({ fit: "abc" });
    expect(window.location.search).toBe("?tab=inventory&sub=status&fit=abc");
  });

  it("preserves params owned by other writers — the whole point of merging", () => {
    setUrl("?tab=inventory&sub=doctrines");
    writeUrlParams({ doc: "WOLFPACK", q: "coercer" });
    const p = new URLSearchParams(window.location.search);
    expect(p.get("tab")).toBe("inventory");
    expect(p.get("sub")).toBe("doctrines");
    expect(p.get("doc")).toBe("WOLFPACK");
  });

  it("overwrites a param it already set", () => {
    setUrl("?tab=inventory&doc=ALPHA");
    writeUrlParams({ doc: "BRAVO" });
    expect(new URLSearchParams(window.location.search).get("doc")).toBe("BRAVO");
  });

  it("deletes on null, undefined and empty string — defaults stay out of the URL", () => {
    setUrl("?tab=inventory&doc=A&q=b&fit=c");
    writeUrlParams({ doc: null, q: undefined, fit: "" });
    expect(window.location.search).toBe("?tab=inventory");
  });

  it("keeps a literal zero, which is a value and not a default", () => {
    setUrl("?tab=inventory");
    writeUrlParams({ months: 0 });
    expect(new URLSearchParams(window.location.search).get("months")).toBe("0");
  });

  it("falls back to the bare pathname when nothing is left", () => {
    setUrl("?doc=A", "/");
    writeUrlParams({ doc: null });
    expect(window.history.replaceState).toHaveBeenCalledWith({}, "", "/");
  });

  it("uses replaceState, never pushState — in-tab nav must not stack history", () => {
    setUrl("?tab=inventory");
    writeUrlParams({ fit: "abc" });
    expect(window.history.replaceState).toHaveBeenCalledTimes(1);
    expect(window.history.pushState).toBeUndefined();
  });

  it("encodes values that need it", () => {
    setUrl("?tab=inventory");
    writeUrlParams({ q: "Coercer Navy Issue" });
    expect(window.location.search).toContain("q=Coercer+Navy+Issue");
    expect(readUrlParam("q")).toBe("Coercer Navy Issue");
  });

  it("is a no-op without a window instead of throwing", () => {
    expect(() => writeUrlParams({ fit: "abc" })).not.toThrow();
  });
});
