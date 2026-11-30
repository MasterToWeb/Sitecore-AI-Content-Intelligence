import { describe, expect, it } from "vitest";
import { anthropicEffort, DEFAULT_MODELS, isAllowedModel } from "./models";

describe("models", () => {
  it("defaults Anthropic to claude-sonnet-5-5", () => {
    expect(DEFAULT_MODELS.anthropic).toBe("claude-sonnet-5-5");
  });

  it("requests medium effort only from models that support the parameter", () => {
    for (const m of [
      "claude-sonnet-5-5",
      "claude-opus-5-5",
      "claude-haiku-5-5",
      "claude-sonnet-4-6",
    ]) {
      expect(anthropicEffort(m)).toBe("medium");
    }
    for (const m of ["claude-haiku-4-5", "claude-sonnet-4-5", "claude-3-5-sonnet-latest"]) {
      expect(anthropicEffort(m)).toBeUndefined();
    }
  });

  it("validates vendor model names", () => {
    expect(isAllowedModel("anthropic", "claude-sonnet-5-5")).toBe(true);
    expect(isAllowedModel("anthropic", "gpt-4o")).toBe(false);
    expect(isAllowedModel("openai", "gpt-4o")).toBe(true);
    expect(isAllowedModel("anthropic", "claude-x; drop")).toBe(false);
  });
});
