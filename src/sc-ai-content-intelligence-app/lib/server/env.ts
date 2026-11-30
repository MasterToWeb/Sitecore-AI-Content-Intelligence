import { z } from "zod";
import type { AIVendor, ServerAIConfig } from "@/lib/content-intelligence/models";

/** Returns true if the key is missing or still the placeholder from .env.local.example. */
function isPlaceholder(key: string | undefined): boolean {
  if (!key?.trim()) return true;
  return key.startsWith("sk-ant-...") || key.startsWith("sk-...") || key === "your-key-here";
}

export function getEnvApiKey(vendor: AIVendor): string | undefined {
  const key = vendor === "anthropic" ? process.env.ANTHROPIC_API_KEY : process.env.OPENAI_API_KEY;
  return isPlaceholder(key) ? undefined : key;
}

export function sitecoreKeysAllowed(): boolean {
  return process.env.ALLOW_SITECORE_KEYS?.toLowerCase().trim() === "true";
}

export function getServerAIConfig(): ServerAIConfig {
  return {
    envVendors: (["anthropic", "openai"] as const).filter((v) => !!getEnvApiKey(v)),
    allowSitecoreKeys: sitecoreKeysAllowed(),
  };
}

export function envModelOverride(vendor: AIVendor): string | undefined {
  const m = vendor === "anthropic" ? process.env.ANTHROPIC_MODEL : process.env.OPENAI_MODEL;
  return m?.trim() || undefined;
}

export function envPreferredVendor(): AIVendor | undefined {
  const v = process.env.AI_PROVIDER?.toLowerCase().trim();
  return v === "anthropic" || v === "openai" ? v : undefined;
}

// ─── Startup validation ───────────────────────────────────────────────────────

const optionalBool = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.enum(["true", "false"]))
  .optional();
const optionalNonNegativeInt = z
  .string()
  .trim()
  .regex(/^\d+$/, "must be a non-negative integer")
  .optional();

const EnvSchema = z.object({
  AI_PROVIDER: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.enum(["anthropic", "openai"]))
    .optional(),
  ALLOW_SITECORE_KEYS: optionalBool,
  RATE_LIMIT_PER_MINUTE: optionalNonNegativeInt,
  ANALYSIS_CACHE_TTL_SECONDS: optionalNonNegativeInt,
  ANTHROPIC_MODEL: z
    .string()
    .trim()
    .regex(/^claude-/, "must start with claude-")
    .optional(),
  OPENAI_MODEL: z.string().trim().optional(),
});

export interface EnvReport {
  errors: string[];
  warnings: string[];
}

/** Validates server configuration. Pure: pass `process.env` (or a test object). */
export function validateEnv(env: Record<string, string | undefined>): EnvReport {
  const errors: string[] = [];
  const warnings: string[] = [];

  // Treat empty strings as unset
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v?.trim()));
  const parsed = EnvSchema.safeParse(cleaned);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      errors.push(`${issue.path.join(".")}: ${issue.message}`);
    }
  }

  const hasAnthropic = !isPlaceholder(env.ANTHROPIC_API_KEY);
  const hasOpenAI = !isPlaceholder(env.OPENAI_API_KEY);
  const byok = env.ALLOW_SITECORE_KEYS?.trim().toLowerCase() === "true";

  if (!hasAnthropic && !hasOpenAI) {
    (byok ? warnings : errors).push(
      byok
        ? "No ANTHROPIC_API_KEY or OPENAI_API_KEY set; AI analysis will rely on keys stored in Sitecore."
        : "No ANTHROPIC_API_KEY or OPENAI_API_KEY set; AI analysis is unavailable (rules-only).",
    );
  }
  const provider = env.AI_PROVIDER?.trim().toLowerCase();
  if (provider === "anthropic" && !hasAnthropic && !byok) {
    errors.push("AI_PROVIDER=anthropic but ANTHROPIC_API_KEY is not set.");
  }
  if (provider === "openai" && !hasOpenAI && !byok) {
    errors.push("AI_PROVIDER=openai but OPENAI_API_KEY is not set.");
  }
  if (byok) {
    warnings.push(
      "ALLOW_SITECORE_KEYS=true: API keys stored in Sitecore (plain text) may be used as a fallback.",
    );
  }
  return { errors, warnings };
}
