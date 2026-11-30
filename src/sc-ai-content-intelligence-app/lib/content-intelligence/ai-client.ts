"use client";

import type {
  AnalyzeRequest,
  AnalyzeResponse,
  ContentIntelligenceSettings,
  Finding,
  SitecorePageData,
} from "./types";
import type { VendorConfig } from "./settings";

/** Calls the server-side AI analysis route. Never throws; failures come back as `error`. */
export async function fetchAIFindings(
  pageData: SitecorePageData,
  settings: ContentIntelligenceSettings,
  vendorConfig: VendorConfig | null,
): Promise<{ findings: Finding[]; error?: string }> {
  try {
    const payload: AnalyzeRequest = {
      pageData,
      settings,
      model: vendorConfig?.model,
      // Only present when the server allows the Sitecore-key fallback and lacks an env key.
      ...(vendorConfig?.apiKey ? { apiKey: vendorConfig.apiKey } : {}),
    };
    const res = await fetch("/api/content-intelligence/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const json = (await res.json().catch(() => ({}))) as Partial<AnalyzeResponse>;
    if (!res.ok || json.error) {
      return { findings: [], error: json.error ?? `AI analysis failed (HTTP ${res.status})` };
    }
    return { findings: json.findings ?? [] };
  } catch (err) {
    return {
      findings: [],
      error: `AI analysis request failed: ${err instanceof Error ? err.message : "network error"}`,
    };
  }
}
