import { describe, expect, it } from "vitest";
import {
  computeAnalysis,
  effectiveSettings,
  enrichFindingsWithFieldIds,
  runRulesEngine,
} from "./analyzer";
import { DEFAULT_SETTINGS } from "./settings";
import type { FieldData, Finding, SitecorePageData } from "./types";

function page(fields: FieldData[], overrides: Partial<SitecorePageData> = {}): SitecorePageData {
  return {
    pageId: "p1",
    pageName: "about",
    displayName: "About",
    pagePath: "/sitecore/content/Site/Home/About",
    pageRoute: "/about",
    language: "en",
    version: 1,
    revision: "",
    templateName: "Page",
    templateId: "",
    siteName: "Site",
    fields,
    ...overrides,
  };
}

const goodMeta = "A".repeat(120);
const goodTitle = "About our advisory services";
const longBody = Array.from({ length: 150 }, (_, i) => `word${i}`).join(" ");

const pf = (name: string, value: string): FieldData => ({ id: `id-${name}`, name, value });
const ds = (label: string, name: string, value: string): FieldData => ({
  id: `id-${label}-${name}`,
  name: `[${label}] ${name}`,
  baseName: name,
  value,
  sourceItemId: `ds-${label}`,
});

describe("runRulesEngine", () => {
  it("produces no findings for a healthy page", () => {
    const findings = runRulesEngine(
      page([
        pf("Title", goodTitle),
        pf("MetaDescription", goodMeta),
        pf("Content", `<p>${longBody}</p>`),
      ]),
      DEFAULT_SETTINGS,
    );
    expect(findings).toEqual([]);
  });

  it("measures title/meta length on plain text, not HTML", () => {
    const findings = runRulesEngine(
      page([
        pf("Title", `<span>${goodTitle}</span>`),
        pf("MetaDescription", `<p>${goodMeta}</p>`),
        pf("Content", longBody),
      ]),
      DEFAULT_SETTINGS,
    );
    expect(findings.filter((f) => f.category === "seo")).toEqual([]);
  });

  it("finds body copy in datasource fields and attributes it to the datasource item", () => {
    const findings = runRulesEngine(
      page([
        pf("Title", goodTitle),
        pf("MetaDescription", goodMeta),
        ds("Rich Text", "Text", "Too short."),
      ]),
      DEFAULT_SETTINGS,
    );
    const thin = findings.find((f) => f.title.startsWith("Body content is thin"));
    expect(thin?.fieldName).toBe("[Rich Text] Text");
    expect(thin?.sourceItemId).toBe("ds-Rich Text");
    expect(findings.some((f) => f.title === "No body content found")).toBe(false);
  });

  it("does not use datasource fields for page SEO metadata", () => {
    const findings = runRulesEngine(
      page([
        ds("Hero", "Title", goodTitle),
        pf("MetaDescription", goodMeta),
        pf("Content", longBody),
      ]),
      DEFAULT_SETTINGS,
    );
    expect(findings.some((f) => f.title === "Page title is missing")).toBe(true);
  });

  it("no longer flags empty meta keywords or Latin-script titles on non-English pages", () => {
    const findings = runRulesEngine(
      page(
        [
          pf("Title", "Notre entreprise de conseil"),
          pf("MetaDescription", goodMeta),
          pf("Content", longBody),
          pf("Keywords", ""),
        ],
        {
          language: "fr-FR",
        },
      ),
      DEFAULT_SETTINGS,
    );
    expect(findings).toEqual([]);
  });

  it("flags lorem ipsum and banned phrases in datasource fields", () => {
    const findings = runRulesEngine(
      page([
        pf("Title", goodTitle),
        pf("MetaDescription", goodMeta),
        pf("Content", longBody),
        ds("Promo", "Text", "<p>Lorem ipsum dolor. Click here for synergy.</p>"),
      ]),
      { ...DEFAULT_SETTINGS, bannedPhrases: ["synergy"] },
    );
    expect(findings.map((f) => f.category)).toEqual(["governance", "governance"]);
    expect(findings.every((f) => f.sourceItemId === "ds-Promo")).toBe(true);
  });

  it("ignores system fields", () => {
    const findings = runRulesEngine(
      page([
        pf("Title", goodTitle),
        pf("MetaDescription", goodMeta),
        pf("Content", longBody),
        pf("__Display name", "Lorem ipsum"),
      ]),
      DEFAULT_SETTINGS,
    );
    expect(findings).toEqual([]);
  });
});

describe("effectiveSettings", () => {
  it("applies page-type SEO overrides by template name", () => {
    const cfg = effectiveSettings(
      { templateName: "Article Page", language: "en" },
      {
        ...DEFAULT_SETTINGS,
        seoExpectationsByPageType: { "Article Page": { titleMin: 20, metaDescMax: 160 } },
      },
    );
    expect(cfg.titleMinChars).toBe(20);
    expect(cfg.metaDescMaxChars).toBe(160);
    expect(cfg.titleMaxChars).toBe(DEFAULT_SETTINGS.titleMaxChars);
  });

  it("applies localization overrides case-insensitively and ignores unknown keys", () => {
    const cfg = effectiveSettings(
      { templateName: "Page", language: "fr-FR" },
      {
        ...DEFAULT_SETTINGS,
        localizationRules: {
          "fr-fr": { bodyMinWords: 80, settingsItemId: "x", bannedPhrases: ["cliquez ici"] },
        },
      },
    );
    expect(cfg.bodyMinWords).toBe(80);
    expect(cfg.settingsItemId).toBe(DEFAULT_SETTINGS.settingsItemId);
    expect(cfg.bannedPhrases).toEqual(["cliquez ici"]);
  });
});

describe("enrichFindingsWithFieldIds", () => {
  const base: Finding = {
    id: "ai-1",
    category: "seo",
    severity: "warning",
    source: "ai",
    confidence: "high",
    title: "t",
    evidence: "",
    rationale: "",
    suggestedFix: "",
    applyValue: "new",
  };

  it("links AI findings to datasource fields", () => {
    const [f] = enrichFindingsWithFieldIds(
      [{ ...base, fieldName: "[hero] title" }],
      [ds("Hero", "Title", "old")],
    );
    expect(f?.fieldId).toBe("id-Hero-Title");
    expect(f?.sourceItemId).toBe("ds-Hero");
    expect(f?.currentValue).toBe("old");
  });

  it("drops applyValue when the AI names a field that does not exist", () => {
    const [f] = enrichFindingsWithFieldIds(
      [{ ...base, fieldName: "Invented" }],
      [pf("Title", "x")],
    );
    expect(f?.applyValue).toBeUndefined();
  });
});

describe("computeAnalysis", () => {
  it("weights category scores into the overall score", () => {
    const result = computeAnalysis(
      page([]),
      [
        {
          id: "1",
          category: "seo",
          severity: "critical",
          source: "rules",
          confidence: "high",
          title: "",
          evidence: "",
          rationale: "",
          suggestedFix: "",
        },
      ],
      DEFAULT_SETTINGS,
    );
    // SEO drops to 75 at weight 25 → 100 - 25*0.25
    expect(result.overallScore).toBe(94);
    expect(result.grade).toBe("A");
  });
});
