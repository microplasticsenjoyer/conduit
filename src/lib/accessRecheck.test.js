import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  recheckDue, msUntilExpiry, expiryTimerStep, timeLeftPhrase,
  GUEST_RECHECK_MS, ADMIN_RECHECK_MS, MAX_TIMER_MS, EXPIRY_SLACK_MS,
} from "./accessRecheck.js";

const now = 1_800_000_000_000;

describe("recheckDue", () => {
  it("is due when nothing was ever attempted", () => {
    for (const never of [0, undefined, null, NaN, -5]) {
      expect(recheckDue(never, now, GUEST_RECHECK_MS)).toBe(true);
    }
  });
  it("throttles to the interval", () => {
    expect(recheckDue(now - GUEST_RECHECK_MS + 1, now, GUEST_RECHECK_MS)).toBe(false);
    expect(recheckDue(now - GUEST_RECHECK_MS, now, GUEST_RECHECK_MS)).toBe(true);
  });
  it("ignores a stamp from the future", () => {
    expect(recheckDue(now + 1000, now, GUEST_RECHECK_MS)).toBe(true);
  });
  it("asks about admins far less often than about guests — every member pays that one", () => {
    expect(ADMIN_RECHECK_MS).toBeGreaterThan(GUEST_RECHECK_MS);
  });
});

describe("msUntilExpiry", () => {
  it("is null — unknown, not expired — without a usable expiry", () => {
    expect(msUntilExpiry(null, now)).toBeNull();
    expect(msUntilExpiry("", now)).toBeNull();
    expect(msUntilExpiry("not-a-date", now)).toBeNull();
  });
  it("counts down and clamps a past expiry at 0", () => {
    expect(msUntilExpiry(new Date(now + 5000).toISOString(), now)).toBe(5000);
    expect(msUntilExpiry(new Date(now - 5000).toISOString(), now)).toBe(0);
  });
});

describe("expiryTimerStep", () => {
  it("fires just after a near expiry", () => {
    expect(expiryTimerStep(60_000)).toEqual({ delay: 60_000 + EXPIRY_SLACK_MS, final: true });
  });
  it("re-arms rather than overflowing setTimeout on a long grant", () => {
    const step = expiryTimerStep(90 * 24 * 60 * 60 * 1000);
    expect(step).toEqual({ delay: MAX_TIMER_MS, final: false });
  });
});

// Source-level, like eveAuth.test.js: the claims are about what the hooks do
// on a failed read, and they are React hooks with no pure seam for that.
describe("access hooks", () => {
  const guest = readFileSync(new URL("./guestAccess.js", import.meta.url), "utf8");
  const admin = readFileSync(new URL("./admin.js", import.meta.url), "utf8");
  it("re-check on tab return, throttled", () => {
    for (const src of [guest, admin]) {
      expect(src).toMatch(/visibilitychange/);
      expect(src).toMatch(/recheckDue\(/);
    }
  });
  it("retry a first read the server never answered", () => {
    for (const src of [guest, admin]) expect(src).toMatch(/ACCESS_RETRY_MS/);
  });
  it("the guest hook arms a timer for the grant's expiry", () => {
    expect(guest).toMatch(/expiryTimerStep\(/);
  });
  it("keeps asking when the server says the grant is still live at its expiry", () => {
    // A browser clock ahead of the server's: an unchanged answer changes no
    // state, so without this nothing would ever re-arm the timer.
    expect(guest).toMatch(/if \(earlyFires < EXPIRY_RECHECK_TRIES\) \{\s+earlyFires \+= 1;\s+timer = setTimeout\(fire, EXPIRY_RECHECK_MS\);/);
  });
});

describe("timeLeftPhrase", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const at = (ms) => new Date(now + ms).toISOString();
  it("counts whole days, singular and plural", () => {
    expect(timeLeftPhrase(at(12 * DAY + 5000), now)).toBe("12 days left");
    expect(timeLeftPhrase(at(DAY + 5000), now)).toBe("1 day left");
  });
  it("does not round a partial last day up to a full one", () => {
    expect(timeLeftPhrase(at(DAY - 1), now)).toBe("less than a day left");
  });
  it("is null for an expired or unknown grant", () => {
    expect(timeLeftPhrase(at(-1), now)).toBeNull();
    expect(timeLeftPhrase(null, now)).toBeNull();
  });
});
