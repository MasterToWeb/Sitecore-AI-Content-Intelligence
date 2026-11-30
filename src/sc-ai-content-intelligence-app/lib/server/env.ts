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
