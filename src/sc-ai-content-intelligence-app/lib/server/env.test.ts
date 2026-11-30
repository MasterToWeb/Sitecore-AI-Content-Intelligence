import { describe, expect, it } from "vitest";
import { validateEnv } from "./env";

describe("validateEnv", () => {
  it("accepts a minimal valid configuration", () => {
    expect(validateEnv({ ANTHROPIC_API_KEY: "sk-ant-real" })).toEqual({ errors: [], warnings: [] });
  });

  it("errors when no provider key is set (and treats placeholders as unset)", () => {
    const r = validateEnv({ ANTHROPIC_API_KEY: "sk-ant-..." });
    expect(r.errors[0]).toMatch(/No ANTHROPIC_API_KEY or OPENAI_API_KEY/);
  });

  it("downgrades a missing key to a warning when BYOK is enabled", () => {
    const r = validateEnv({ ALLOW_SITECORE_KEYS: "true" });
    expect(r.errors).toEqual([]);
    expect(r.warnings).toHaveLength(2);
  });

  it("flags invalid values and mismatched provider", () => {
    const r = validateEnv({
      OPENAI_API_KEY: "sk-real",
      AI_PROVIDER: "anthropic",
      RATE_LIMIT_PER_MINUTE: "lots",
      ALLOW_SITECORE_KEYS: "yes",
      ANTHROPIC_MODEL: "gpt-4o",
    });
    expect(r.errors.join("\n")).toMatch(/RATE_LIMIT_PER_MINUTE/);
    expect(r.errors.join("\n")).toMatch(/ALLOW_SITECORE_KEYS/);
    expect(r.errors.join("\n")).toMatch(/ANTHROPIC_MODEL/);
    expect(r.errors.join("\n")).toMatch(/AI_PROVIDER=anthropic but ANTHROPIC_API_KEY/);
  });

  it("ignores empty strings", () => {
    expect(
      validateEnv({ OPENAI_API_KEY: "sk-real", AI_PROVIDER: "", RATE_LIMIT_PER_MINUTE: " " })
        .errors,
    ).toEqual([]);
  });
});
