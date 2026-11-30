// Shared (client + server) AI vendor/model constants. No secrets here.

export type AIVendor = "anthropic" | "openai";

export const DEFAULT_MODELS: Record<AIVendor, string> = {
  anthropic: "claude-sonnet-5-5",
  openai: "gpt-4o",
};

/**
 * Model names arrive from Sitecore content (editable by authors), so only accept
 * identifiers that look like a model ID for the given vendor.
 */
export function isAllowedModel(vendor: AIVendor, model: string | undefined): model is string {
  if (!model || model.length > 100) return false;
  if (!/^[a-z0-9][a-z0-9.\-_:]*$/i.test(model)) return false;
  return vendor === "anthropic" ? /^claude-/i.test(model) : /^(gpt-|o\d|chatgpt-)/i.test(model);
}

/**
 * Effort level to request from Anthropic models that support `output_config.effort`.
 * Newer models think adaptively and default to a higher effort, which can push a large
 * page past the route timeout; "medium" keeps latency in check for this analysis task.
 * Returns undefined for models that reject the parameter (e.g. Haiku 4.5, Sonnet 4.5).
 */
export function anthropicEffort(model: string): "medium" | undefined {
  return /^claude-(sonnet-5|opus-5|haiku-5|fable|mythos|opus-4-[5-8]|sonnet-4-6)/i.test(model)
    ? "medium"
    : undefined;
}

/** Public, non-secret server capabilities returned by /api/content-intelligence/config. */
export interface ServerAIConfig {
  /** Vendors that have an API key configured in the server environment. */
  envVendors: AIVendor[];
  /** When true, a Sitecore-stored vendor API key may be used as a fallback. */
  allowSitecoreKeys: boolean;
}
