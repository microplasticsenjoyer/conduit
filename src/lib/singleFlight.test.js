import { describe, it, expect } from "vitest";
import { singleFlight } from "./singleFlight.js";

// A deferred promise, so a test can hold a "run" open while it fires more calls.
function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe("singleFlight", () => {
  it("runs the underlying function once for concurrent calls", async () => {
    const d = deferred();
    let calls = 0;
    const wrapped = singleFlight(() => { calls++; return d.promise; });

    const a = wrapped();
    const b = wrapped();
    const c = wrapped();
    d.resolve("token");

    expect(await Promise.all([a, b, c])).toEqual(["token", "token", "token"]);
    expect(calls).toBe(1);
  });

  it("hands every concurrent caller the same promise", () => {
    const d = deferred();
    const wrapped = singleFlight(() => d.promise);
    expect(wrapped()).toBe(wrapped());
    d.resolve(null);
  });

  it("starts a fresh run once the previous one resolved", async () => {
    let calls = 0;
    const wrapped = singleFlight(async () => ++calls);

    expect(await wrapped()).toBe(1);
    expect(await wrapped()).toBe(2);
    expect(calls).toBe(2);
  });

  it("rejects every concurrent caller when the run fails", async () => {
    const d = deferred();
    let calls = 0;
    const wrapped = singleFlight(() => { calls++; return d.promise; });

    const a = wrapped();
    const b = wrapped();
    d.reject(new Error("invalid_grant"));

    await expect(a).rejects.toThrow("invalid_grant");
    await expect(b).rejects.toThrow("invalid_grant");
    expect(calls).toBe(1);
  });

  it("clears the slot after a failure so the next call retries", async () => {
    let calls = 0;
    const wrapped = singleFlight(async () => {
      calls++;
      if (calls === 1) throw new Error("transient");
      return "recovered";
    });

    await expect(wrapped()).rejects.toThrow("transient");
    expect(await wrapped()).toBe("recovered");
    expect(calls).toBe(2);
  });

  it("clears the slot when the function throws synchronously", async () => {
    let calls = 0;
    const wrapped = singleFlight(() => {
      calls++;
      throw new Error("boom");
    });

    await expect(wrapped()).rejects.toThrow("boom");
    await expect(wrapped()).rejects.toThrow("boom");
    expect(calls).toBe(2);
  });

  it("passes through the arguments of the call that opened the slot", async () => {
    const seen = [];
    const d = deferred();
    const wrapped = singleFlight((...args) => { seen.push(args); return d.promise; });

    const a = wrapped("first");
    const b = wrapped("second");
    d.resolve(null);
    await Promise.all([a, b]);

    expect(seen).toEqual([["first"]]);
  });
});
