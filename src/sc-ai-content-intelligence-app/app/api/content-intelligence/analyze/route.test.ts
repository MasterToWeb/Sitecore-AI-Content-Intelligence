import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ─── Provider SDK mocks ───────────────────────────────────────────────────────

const anthropicParse = vi.fn();
const openaiParse = vi.fn();

vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { parse: anthropicParse };
  },
}));
vi.mock("openai", () => ({
  default: class {
    chat = { completions: { parse: openaiParse } };
  },
}));

const { POST } = await import("./route");
const { cacheClear } = await import("@/lib/server/result-cache");

// ─── Helpers ──────────────────────────────────────────────────────────────────

const pageData = {
  pageId: "p",
  pageName: "home",
  displayName: "Home",
  pagePath: "/sitecore/content/Site/Home",
  pageRoute: "/",
  language: "en",
  version: 1,
  revision: "",
  templateName: "Page",
  templateId: "",
  siteName: "Site",
  fields: [{ id: "f1", name: "Title", value: "Hello world" }],
};

function post(body: unknown, headers: Record<string, string> = {}) {
  return POST(
    new Request("http://localhost/api/content-intelligence/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json", host: "localhost", ...headers },
      body: JSON.stringify(body),
    }),
  );
}

const aiFinding = {
  category: "seo",
  severity: "warning",
  confidence: "high",
  title: "Title is vague",
  fieldName: "Title",
  evidence: "Hello world",
  rationale: "r",
  suggestedFix: "s",
  applyValue: "A better title",
  standard: null,
};

const anthropicOk = (findings: unknown[]) => ({
  stop_reason: "end_turn",
  parsed_output: { findings },
  usage: { input_tokens: 100, output_tokens: 50 },
});

const ENV_KEYS = [
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "ALLOW_SITECORE_KEYS",
  "AI_PROVIDER",
  "RATE_LIMIT_PER_MINUTE",
];
const savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
  for (const k of ENV_KEYS) delete process.env[k];
  process.env.RATE_LIMIT_PER_MINUTE = "0";
  anthropicParse.mockReset();
  openaiParse.mockReset();
  cacheClear();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  vi.restoreAllMocks();
});

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("POST /api/content-intelligence/analyze", () => {
  it("returns sanitised findings with provider and model", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-real";
    anthropicParse.mockResolvedValue(
      anthropicOk([aiFinding, { ...aiFinding, fieldName: "Invented" }]),
    );

    const res = await post({ pageData });
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toMatchObject({
      provider: "anthropic",
      model: "claude-sonnet-5-5",
      cached: false,
    });
    expect(json.findings).toHaveLength(2);
    expect(json.findings[0].applyValue).toBe("A better title");
    expect(json.findings[1].applyValue).toBeUndefined(); // unknown field → not fixable

    const req = anthropicParse.mock.calls[0]![0];
    expect(req.output_config.format).toBeDefined();
    expect(req.output_config.effort).toBe("medium");
    expect(req.messages[0].content).toContain("<page_content>");
  });

  it("serves an identical request from the cache without calling the provider", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-real";
    anthropicParse.mockResolvedValue(anthropicOk([aiFinding]));

    await post({ pageData });
    const second = await (await post({ pageData })).json();

    expect(anthropicParse).toHaveBeenCalledTimes(1);
    expect(second.cached).toBe(true);
    expect(second.findings).toHaveLength(1);
  });

  it("ignores a Sitecore key unless ALLOW_SITECORE_KEYS=true", async () => {
    const res = await post({ pageData, apiKey: "sk-ant-from-sitecore" });
    expect(res.status).toBe(503);
    expect(anthropicParse).not.toHaveBeenCalled();
  });

  it("uses the selected vendor and falls back to the default model for invalid names", async () => {
    process.env.OPENAI_API_KEY = "sk-real";
    openaiParse.mockResolvedValue({
      choices: [{ finish_reason: "stop", message: { refusal: null, parsed: { findings: [] } } }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    });

    const res = await post({ pageData, settings: { aiVendor: "openai" }, model: "rm -rf /" });
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.model).toBe("gpt-4o");
    expect(openaiParse.mock.calls[0]![0].model).toBe("gpt-4o");
  });

  it("maps refusals and truncation to clear errors", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-real";
    anthropicParse.mockResolvedValueOnce({ ...anthropicOk([]), stop_reason: "refusal" });
    const refused = await (await post({ pageData })).json();
    expect(refused.error).toMatch(/declined/);

    anthropicParse.mockResolvedValueOnce({ ...anthropicOk([]), stop_reason: "max_tokens" });
    const cut = await post({ pageData: { ...pageData, displayName: "Other" } });
    expect(cut.status).toBe(502);
    expect((await cut.json()).error).toMatch(/cut off/);
  });

  it("returns a safe message on provider auth failure", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-bad";
    anthropicParse.mockRejectedValue(
      Object.assign(new Error("invalid x-api-key"), { status: 401 }),
    );

    const res = await post({ pageData });
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe(
      "AI analysis failed (anthropic). The configured API key was rejected.",
    );
  });

  it("rejects cross-site, malformed and oversized requests", async () => {
    expect((await post({ pageData }, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await post({ pageData }, { origin: "https://evil.example" })).status).toBe(403);
    expect((await post({})).status).toBe(400);
    const huge = {
      pageData: { ...pageData, fields: [{ id: "x", name: "Body", value: "a".repeat(250_000) }] },
    };
    expect((await post(huge)).status).toBe(413);
  });
});
