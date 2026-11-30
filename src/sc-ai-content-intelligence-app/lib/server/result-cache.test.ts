import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cacheClear, cacheGet, cacheKey, cacheSet } from "./result-cache";

beforeEach(() => {
  cacheClear();
  delete process.env.ANALYSIS_CACHE_TTL_SECONDS;
});
afterEach(() => vi.useRealTimers());

describe("result cache", () => {
  it("keys are stable and sensitive to every part", () => {
    expect(cacheKey("a", "b")).toBe(cacheKey("a", "b"));
    expect(cacheKey("a", "b")).not.toBe(cacheKey("ab", ""));
    expect(cacheKey("a", "b")).not.toBe(cacheKey("a", "c"));
  });

  it("expires entries after the TTL", () => {
    vi.useFakeTimers();
    process.env.ANALYSIS_CACHE_TTL_SECONDS = "60";
    cacheSet("k", [1]);
    expect(cacheGet("k")).toEqual([1]);
    vi.advanceTimersByTime(61_000);
    expect(cacheGet("k")).toBeUndefined();
  });

  it("can be disabled with a TTL of 0", () => {
    process.env.ANALYSIS_CACHE_TTL_SECONDS = "0";
    cacheSet("k", [1]);
    expect(cacheGet("k")).toBeUndefined();
  });

  it("evicts the least recently used entry beyond capacity", () => {
    for (let i = 0; i < 200; i++) cacheSet(`k${i}`, i);
    cacheGet("k0"); // touch → most recent
    cacheSet("k200", 200);
    expect(cacheGet("k0")).toBe(0);
    expect(cacheGet("k1")).toBeUndefined();
  });
});
