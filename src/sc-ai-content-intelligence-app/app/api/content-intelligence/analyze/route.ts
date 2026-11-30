import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import OpenAI from "openai";
import { zodResponseFormat } from "openai/helpers/zod";
import { NextResponse } from "next/server";
import type { AnalyzeRequest, AnalyzeResponse, Finding } from "@/lib/content-intelligence/types";
import { logEvent } from "@/lib/server/log";
import { cacheGet, cacheKey, cacheSet } from "@/lib/server/result-cache";
import {
  buildSystemPrompt,
  synthesisePageContent,
  toFindings,
  USER_PROMPT,
} from "@/lib/server/analysis-prompt";
import {
  AIFindingsResponseSchema,
  type AIFinding,
} from "@/lib/content-intelligence/finding-schema";
import {
  anthropicEffort,
  DEFAULT_MODELS,
  isAllowedModel,
  type AIVendor,
} from "@/lib/content-intelligence/models";
import {
  envModelOverride,
  envPreferredVendor,
  getEnvApiKey,
  sitecoreKeysAllowed,
} from "@/lib/server/env";
import { checkRateLimit, checkSameOrigin, readJsonBody } from "@/lib/server/request-guard";

// Allow up to 60 s — AI calls can take 20–40 s on large pages
export const maxDuration = 60;

// ─── Provider + credential resolution ─────────────────────────────────────────
//
// Keys come from the server environment (ANTHROPIC_API_KEY / OPENAI_API_KEY).
// A Sitecore-stored key is only accepted as a fallback when ALLOW_SITECORE_KEYS=true
// AND no env key exists for that vendor.
// Vendor priority: Sitecore-selected vendor → AI_PROVIDER env var → first vendor with a key.

interface ResolvedProvider {
  vendor: AIVendor;
  apiKey: string;
  model: string;
}

function resolveProvider(
  sitecoreVendor: AIVendor | null | undefined,
  sitecoreKey: string | undefined,
  requestedModel: string | undefined,
): ResolvedProvider | null {
  const keyFor = (vendor: AIVendor): string | undefined => {
    const envKey = getEnvApiKey(vendor);
    if (envKey) return envKey;
    // BYOK fallback — only for the vendor the Sitecore key belongs to
    if (
      sitecoreKeysAllowed() &&
      sitecoreKey?.trim() &&
      vendor === (sitecoreVendor ?? "anthropic")
    ) {
      return sitecoreKey.trim();
    }
    return undefined;
  };

  const preferred = sitecoreVendor ?? envPreferredVendor();
  const candidates: AIVendor[] = preferred ? [preferred] : ["anthropic", "openai"];

  for (const vendor of candidates) {
    const apiKey = keyFor(vendor);
    if (!apiKey) continue;
    const model = isAllowedModel(vendor, requestedModel)
      ? requestedModel
      : (envModelOverride(vendor) ?? DEFAULT_MODELS[vendor]);
    return { vendor, apiKey, model };
  }
  return null;
}

// Room for adaptive thinking on newer models plus up to 8 findings with full HTML applyValues.
const MAX_OUTPUT_TOKENS = 16_000;

// ─── Provider implementations (structured outputs) ────────────────────────────

class AIOutputError extends Error {}

interface ProviderResult {
  findings: AIFinding[];
  inputTokens?: number;
  outputTokens?: number;
}

async function callAnthropic(
  system: string,
  user: string,
  { apiKey, model }: ResolvedProvider,
): Promise<ProviderResult> {
  const anthropic = new Anthropic({ apiKey });
  const effort = anthropicEffort(model);
  const message = await anthropic.messages.parse({
    model,
    max_tokens: MAX_OUTPUT_TOKENS,
    system,
    messages: [{ role: "user", content: user }],
    output_config: {
      format: zodOutputFormat(AIFindingsResponseSchema),
      ...(effort ? { effort } : {}),
    },
  });
  if (message.stop_reason === "refusal") {
    throw new AIOutputError("The AI model declined to analyse this content.");
  }
  if (message.stop_reason === "max_tokens") {
    throw new AIOutputError("The AI response was cut off before it finished. Try again.");
  }
  if (!message.parsed_output) {
    throw new AIOutputError("The AI returned a response that did not match the findings schema.");
  }
  return {
    findings: message.parsed_output.findings,
    inputTokens: message.usage.input_tokens,
    outputTokens: message.usage.output_tokens,
  };
}

async function callOpenAI(
  system: string,
  user: string,
  { apiKey, model }: ResolvedProvider,
): Promise<ProviderResult> {
  const openai = new OpenAI({ apiKey });
  const completion = await openai.chat.completions.parse({
    model,
    max_completion_tokens: MAX_OUTPUT_TOKENS,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    response_format: zodResponseFormat(AIFindingsResponseSchema, "content_findings"),
  });
  const choice = completion.choices[0];
  if (choice?.message.refusal) {
    throw new AIOutputError("The AI model declined to analyse this content.");
  }
  if (choice?.finish_reason === "length") {
    throw new AIOutputError("The AI response was cut off before it finished. Try again.");
  }
  if (!choice?.message.parsed) {
    throw new AIOutputError("The AI returned a response that did not match the findings schema.");
  }
  return {
    findings: choice.message.parsed.findings,
    inputTokens: completion.usage?.prompt_tokens,
    outputTokens: completion.usage?.completion_tokens,
  };
}

// ─── Route handler ────────────────────────────────────────────────────────────

export async function POST(request: Request): Promise<NextResponse<AnalyzeResponse>> {
  const blocked = checkSameOrigin(request) ?? checkRateLimit(request, "analyze");
  if (blocked) return blocked as NextResponse<AnalyzeResponse>;

  const parsed = await readJsonBody<AnalyzeRequest>(request);
  if (!parsed.ok) return parsed.response as NextResponse<AnalyzeResponse>;

  const { pageData, settings, apiKey, model } = parsed.body;
  if (!pageData || !Array.isArray(pageData.fields)) {
    return NextResponse.json({ findings: [], error: "Missing pageData" }, { status: 400 });
  }

  const resolved = resolveProvider(settings?.aiVendor, apiKey, model);

  if (!resolved) {
    return NextResponse.json(
      {
        findings: [],
        error:
          "No AI provider configured. Set ANTHROPIC_API_KEY or OPENAI_API_KEY in the app's server environment.",
      },
      { status: 503 },
    );
  }

  const content = synthesisePageContent(pageData);
  const system = buildSystemPrompt(settings);
  const user = USER_PROMPT(content.text);
  const { vendor, model: resolvedModel } = resolved;
  const meta = { vendor, model: resolvedModel, fields: content.fieldNames.size };

  // Identical prompt + model → reuse the previous result instead of paying for it again.
  const key = cacheKey(vendor, resolvedModel, system, user);
  const hit = cacheGet<Finding[]>(key);
  if (hit) {
    logEvent("info", "analyze.cache_hit", { ...meta, findings: hit.length });
    return NextResponse.json({
      findings: hit,
      provider: vendor,
      model: resolvedModel,
      cached: true,
    });
  }

  const started = Date.now();
  try {
    const result =
      vendor === "openai"
        ? await callOpenAI(system, user, resolved)
        : await callAnthropic(system, user, resolved);

    const findings = toFindings(result.findings, content);
    cacheSet(key, findings);
    logEvent("info", "analyze.ok", {
      ...meta,
      findings: findings.length,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      ms: Date.now() - started,
    });
    return NextResponse.json({ findings, provider: vendor, model: resolvedModel, cached: false });
  } catch (err) {
    if (err instanceof AIOutputError) {
      logEvent("warn", "analyze.output_error", {
        ...meta,
        reason: err.message,
        ms: Date.now() - started,
      });
      return NextResponse.json({ findings: [], error: err.message }, { status: 502 });
    }
    // Log status + message only — never the page content or credentials.
    const status = (err as { status?: number })?.status;
    const msg = err instanceof Error ? err.message : String(err);
    logEvent("error", "analyze.provider_error", {
      ...meta,
      status: status ?? null,
      message: msg.slice(0, 300),
      ms: Date.now() - started,
    });
    const hint =
      status === 401 || status === 403
        ? "The configured API key was rejected."
        : status === 429
          ? "The AI provider rate limit was reached."
          : status === 400 || status === 404
            ? `The model "${resolved.model}" rejected the request — check the Model Name setting.`
            : "Check the server logs for details.";
    return NextResponse.json(
      { findings: [], error: `AI analysis failed (${resolved.vendor}). ${hint}` },
      { status: 502 },
    );
  }
}
