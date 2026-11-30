import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import OpenAI from "openai";
import { zodResponseFormat } from "openai/helpers/zod";
import { NextResponse } from "next/server";
import type { AnalyzeRequest, AnalyzeResponse, ContentIntelligenceSettings } from "@/lib/content-intelligence/types";
import {
  buildSystemPrompt,
  synthesisePageContent,
  toFindings,
  USER_PROMPT,
} from "@/lib/server/analysis-prompt";
import { AIFindingsResponseSchema, type AIFinding } from "@/lib/content-intelligence/finding-schema";
import { DEFAULT_MODELS, isAllowedModel, type AIVendor } from "@/lib/content-intelligence/models";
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

async function callAnthropic(
  pageContent: string,
  settings: ContentIntelligenceSettings | undefined,
  { apiKey, model }: ResolvedProvider,
): Promise<AIFinding[]> {
  const anthropic = new Anthropic({ apiKey });
  const message = await anthropic.messages.parse({
    model,
    max_tokens: MAX_OUTPUT_TOKENS,
    system: buildSystemPrompt(settings),
    messages: [{ role: "user", content: USER_PROMPT(pageContent) }],
    output_config: { format: zodOutputFormat(AIFindingsResponseSchema) },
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
  return message.parsed_output.findings;
}

async function callOpenAI(
  pageContent: string,
  settings: ContentIntelligenceSettings | undefined,
  { apiKey, model }: ResolvedProvider,
): Promise<AIFinding[]> {
  const openai = new OpenAI({ apiKey });
  const completion = await openai.chat.completions.parse({
    model,
    max_completion_tokens: MAX_OUTPUT_TOKENS,
    messages: [
      { role: "system", content: buildSystemPrompt(settings) },
      { role: "user", content: USER_PROMPT(pageContent) },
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
  return choice.message.parsed.findings;
}

// ─── Route handler ────────────────────────────────────────────────────────────

export async function POST(
  request: Request,
): Promise<NextResponse<AnalyzeResponse & { provider?: string }>> {
  const blocked = checkSameOrigin(request) ?? checkRateLimit(request, "analyze");
  if (blocked) return blocked as NextResponse<AnalyzeResponse>;

  const parsed = await readJsonBody<AnalyzeRequest>(request);
  if (!parsed.ok) return parsed.response as NextResponse<AnalyzeResponse>;

  const { pageData, settings, apiKey, model } = parsed.body;
  if (!pageData || !Array.isArray(pageData.fields)) {
    return NextResponse.json(
      { findings: [], error: "Missing pageData" },
      { status: 400 },
    );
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
  const started = Date.now();

  try {
    const aiFindings =
      resolved.vendor === "openai"
        ? await callOpenAI(content.text, settings, resolved)
        : await callAnthropic(content.text, settings, resolved);

    const findings = toFindings(aiFindings, content);
    console.info(
      `[content-intelligence] analyze ok vendor=${resolved.vendor} model=${resolved.model} findings=${findings.length} ms=${Date.now() - started}`,
    );
    return NextResponse.json({ findings, provider: resolved.vendor });
  } catch (err) {
    if (err instanceof AIOutputError) {
      console.warn(`[content-intelligence] ${resolved.vendor} output error: ${err.message}`);
      return NextResponse.json({ findings: [], error: err.message }, { status: 502 });
    }
    // Log status + message only — never the page content or credentials.
    const status = (err as { status?: number })?.status;
    const msg = err instanceof Error ? err.message : String(err);
    console.error(
      `[content-intelligence] ${resolved.vendor} API error status=${status ?? "n/a"} model=${resolved.model}: ${msg}`,
    );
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
