import type {
  Category,
  CategoryScore,
  ContentAnalysis,
  ContentIntelligenceSettings,
  FieldData,
  Finding,
  Grade,
  SitecorePageData,
} from "./types";
import { DEFAULT_SETTINGS } from "./settings";

// ─── Field helpers ────────────────────────────────────────────────────────────

/** The real Sitecore field name (datasource fields are labelled "[Component] Name"). */
function baseName(f: FieldData): string {
  return (f.baseName ?? f.name).toLowerCase();
}

function isSystemField(f: FieldData): boolean {
  return baseName(f).startsWith("__");
}

function isPageField(f: FieldData): boolean {
  return !f.sourceItemId;
}

/**
 * Finds the first field matching one of the candidate names (case-insensitive),
 * trying candidates in priority order. `scope` limits the search to page fields
 * (SEO metadata lives on the page) or also allows datasource fields.
 */
function findField(
  fields: FieldData[],
  scope: "page" | "any",
  ...candidates: string[]
): FieldData | undefined {
  const pool = scope === "page" ? fields.filter(isPageField) : fields;
  for (const name of candidates) {
    const lower = name.toLowerCase();
    const f =
      pool.find((f) => baseName(f) === lower && hasValue(f)) ??
      pool.find((f) => baseName(f) === lower);
    if (f) return f;
  }
  return undefined;
}

function findAllFields(fields: FieldData[], ...candidates: string[]): FieldData[] {
  const names = new Set(candidates.map((c) => c.toLowerCase()));
  return fields.filter((f) => names.has(baseName(f)));
}

/** Returns true if a field exists and has a non-empty trimmed value. */
function hasValue(field: FieldData | undefined): boolean {
  return !!field?.value?.trim();
}

/** HTML-stripped, entity-decoded, whitespace-collapsed text. */
function plainText(value: string): string {
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function wordCount(text: string): number {
  const t = plainText(text);
  return t ? t.split(" ").length : 0;
}

const LOREM_PATTERN = /\blorem\s+ipsum\b/i;

/** Returns % of sentences that are likely passive voice (simple heuristic). */
function passiveVoicePercent(text: string): number {
  const sentences = plainText(text)
    .split(/[.!?]+/)
    .filter((s) => s.trim().length > 5);
  if (sentences.length === 0) return 0;
  const passivePattern = /\b(is|are|was|were|be|been|being)\s+\w+ed\b/i;
  const passive = sentences.filter((s) => passivePattern.test(s)).length;
  return Math.round((passive / sentences.length) * 100);
}

// ─── Effective settings (page-type + language overrides) ──────────────────────

const OVERRIDABLE_NUMBERS = [
  "metaDescMinChars",
  "metaDescMaxChars",
  "titleMinChars",
  "titleMaxChars",
  "bodyMinWords",
  "passiveVoiceThreshold",
] as const;

/**
 * Applies `SEOExpectationsByPageType[templateName]` and `LocalizationRules[language]`
 * on top of the global settings. Only known numeric thresholds are overridable.
 */
export function effectiveSettings(
  data: Pick<SitecorePageData, "templateName" | "language">,
  settings?: ContentIntelligenceSettings,
): ContentIntelligenceSettings {
  const cfg: ContentIntelligenceSettings = { ...DEFAULT_SETTINGS, ...settings };

  const pageType = cfg.seoExpectationsByPageType?.[data.templateName];
  if (pageType) {
    const map: Record<string, (typeof OVERRIDABLE_NUMBERS)[number]> = {
      titleMin: "titleMinChars",
      titleMax: "titleMaxChars",
      metaDescMin: "metaDescMinChars",
      metaDescMax: "metaDescMaxChars",
    };
    for (const [k, target] of Object.entries(map)) {
      const v = (pageType as Record<string, unknown>)[k];
      if (typeof v === "number" && Number.isFinite(v)) cfg[target] = v;
    }
  }

  const rules = cfg.localizationRules ?? {};
  const langKey = Object.keys(rules).find(
    (k) => k.toLowerCase() === (data.language ?? "").toLowerCase(),
  );
  const lang = langKey ? (rules[langKey] as Record<string, unknown> | undefined) : undefined;
  if (lang && typeof lang === "object") {
    for (const key of OVERRIDABLE_NUMBERS) {
      const v = lang[key];
      if (typeof v === "number" && Number.isFinite(v)) cfg[key] = v;
    }
    if (Array.isArray(lang.bannedPhrases)) {
      cfg.bannedPhrases = [
        ...cfg.bannedPhrases,
        ...lang.bannedPhrases.filter((p): p is string => typeof p === "string"),
      ];
    }
  }

  return cfg;
}

// ─── Rules engine ─────────────────────────────────────────────────────────────

const META_DESC_NAMES = [
  "MetaDescription",
  "Meta Description",
  "OgDescription",
  "OG Description",
  "Description",
];
const TITLE_NAMES = [
  "Title",
  "Browser Title",
  "MetaTitle",
  "Meta Title",
  "OgTitle",
  "OG Title",
  "NavigationTitle",
  "Navigation Title",
];
const BODY_NAMES = ["Text", "Body", "Content", "RichText", "Rich Text", "Body Copy", "BodyCopy"];
const SUMMARY_NAMES = [
  "Summary",
  "Short Description",
  "ShortDescription",
  "Abstract",
  "Teaser",
  "Excerpt",
  "Intro",
  "Introduction",
];

export function runRulesEngine(
  data: SitecorePageData,
  settings?: ContentIntelligenceSettings,
): Finding[] {
  const cfg = effectiveSettings(data, settings);
  const fields = data.fields.filter((f) => !isSystemField(f));
  const findings: Finding[] = [];
  let seq = 0;
  const id = (prefix: string) => `${prefix}-${++seq}`;

  // ── SEO (page-level metadata only) ─────────────────────────────────────────

  const metaDesc = findField(fields, "page", ...META_DESC_NAMES);
  const metaText = metaDesc ? plainText(metaDesc.value) : "";
  if (!metaText) {
    findings.push({
      id: id("seo"),
      category: "seo",
      severity: "critical",
      source: "rules",
      confidence: "high",
      title: "Meta description is missing",
      evidence: `Field "${metaDesc?.name ?? "MetaDescription"}" is empty or not present`,
      rationale:
        "Search engines display meta descriptions in results pages. A missing description forces auto-generated snippets that reduce click-through rate.",
      suggestedFix: `Add a ${cfg.metaDescMinChars}–${cfg.metaDescMaxChars} character meta description that clearly states the page benefit and includes the primary keyword.`,
      standard: "Google Search Central — Snippet best practices",
      fieldName: metaDesc?.name ?? "MetaDescription",
      fieldId: metaDesc?.id,
      currentValue: metaDesc?.value ?? "",
    });
  } else if (metaText.length < cfg.metaDescMinChars || metaText.length > cfg.metaDescMaxChars) {
    const tooShort = metaText.length < cfg.metaDescMinChars;
    findings.push({
      id: id("seo"),
      category: "seo",
      severity: "warning",
      source: "rules",
      confidence: "high",
      title: `Meta description is ${tooShort ? "too short" : "too long"} (${metaText.length} chars)`,
      evidence: `Current meta description: "${metaText.length > 80 ? `${metaText.substring(0, 80)}…` : metaText}"`,
      rationale: tooShort
        ? "Short descriptions leave unused space in search snippets and give searchers little reason to click."
        : "Long descriptions are truncated in search results, often cutting off the most important part.",
      suggestedFix: `Rewrite the meta description to be ${cfg.metaDescMinChars}–${cfg.metaDescMaxChars} characters — specific, benefit-led, and keyword-rich.`,
      standard: "Google Search Central — Snippet best practices",
      fieldName: metaDesc!.name,
      fieldId: metaDesc!.id,
      currentValue: metaDesc!.value,
    });
  }

  const title = findField(fields, "page", ...TITLE_NAMES);
  const titleText = title ? plainText(title.value) : "";
  if (!titleText) {
    findings.push({
      id: id("seo"),
      category: "seo",
      severity: "critical",
      source: "rules",
      confidence: "high",
      title: "Page title is missing",
      evidence: "No Title field found with a value",
      rationale:
        "The page title is the most important on-page SEO signal and is shown in search engine results and browser tabs.",
      suggestedFix: `Add a clear, descriptive title (${cfg.titleMinChars}–${cfg.titleMaxChars} characters) that includes the primary keyword.`,
      standard: "Google Search Central — Title best practices",
      fieldName: title?.name ?? "Title",
      fieldId: title?.id,
      currentValue: title?.value ?? "",
    });
  } else if (titleText.length < cfg.titleMinChars || titleText.length > cfg.titleMaxChars) {
    findings.push({
      id: id("seo"),
      category: "seo",
      severity: "warning",
      source: "rules",
      confidence: "high",
      title: `Page title is ${titleText.length < cfg.titleMinChars ? "too short" : "too long"} (${titleText.length} chars)`,
      evidence: `Current title: "${titleText}"`,
      rationale:
        "Short titles under-utilise ranking space; long ones are truncated in search results.",
      suggestedFix: `Rewrite the title to be ${cfg.titleMinChars}–${cfg.titleMaxChars} characters.`,
      standard: "Google Search Central — Title best practices",
      fieldName: title!.name,
      fieldId: title!.id,
      currentValue: title!.value,
    });
  }

  // ── ACCESSIBILITY ──────────────────────────────────────────────────────────

  // Explicit alt-text fields (e.g. "ImageAlt", "Alt Text") that are empty
  const altFields = fields.filter(
    (f) => /\balt\b|alt\s?text|alttext/i.test(f.baseName ?? f.name) && !hasValue(f),
  );
  const firstAlt = altFields[0];
  if (firstAlt) {
    findings.push({
      id: id("acc"),
      category: "accessibility",
      severity: "critical",
      source: "rules",
      confidence: "high",
      title: `${altFields.length} image alt text field${altFields.length > 1 ? "s are" : " is"} empty`,
      evidence: `Fields without alt text: ${altFields.map((f) => `"${f.name}"`).join(", ")}`,
      rationale:
        "Screen readers cannot describe images to visually impaired users without descriptive alt text. This is a WCAG Level A failure.",
      suggestedFix:
        'Describe each image concisely (e.g. "Two advisors reviewing a retirement plan in an office"). Use alt="" for purely decorative images.',
      standard: "WCAG 2.2 — Success Criterion 1.1.1 (Non-text Content, Level A)",
      fieldName: firstAlt.name,
      fieldId: firstAlt.id,
      currentValue: firstAlt.value,
    });
  }

  // ── READABILITY (page body + datasource body copy combined) ────────────────

  const bodyFields = findAllFields(fields, ...BODY_NAMES).filter(hasValue);
  const primary = bodyFields.find(isPageField) ?? bodyFields[0];
  if (primary) {
    const combined = bodyFields.map((f) => f.value).join("\n");
    const wc = wordCount(combined);
    if (wc < cfg.bodyMinWords) {
      findings.push({
        id: id("read"),
        category: "readability",
        severity: "warning",
        source: "rules",
        confidence: "high",
        title: `Body content is thin (${wc} words)`,
        evidence:
          bodyFields.length === 1
            ? `Field "${primary.name}" contains approximately ${wc} words`
            : `${bodyFields.length} body fields contain approximately ${wc} words in total`,
        rationale: `Pages with fewer than ${cfg.bodyMinWords} words of body content are less likely to rank well and may be flagged as thin content by search engines.`,
        suggestedFix: `Expand the body copy to at least ${cfg.bodyMinWords} words. Add context, supporting evidence, and relevant detail for the target audience.`,
        fieldName: primary.name,
        fieldId: primary.id,
        sourceItemId: primary.sourceItemId,
        currentValue: primary.value,
      });
    }

    const pvPercent = passiveVoicePercent(combined);
    if (pvPercent > cfg.passiveVoiceThreshold) {
      findings.push({
        id: id("read"),
        category: "readability",
        severity: "warning",
        source: "rules",
        confidence: "medium",
        title: `High passive voice usage (${pvPercent}% of sentences)`,
        evidence: `Passive voice detected in body copy (threshold ${cfg.passiveVoiceThreshold}%)`,
        rationale:
          "Passive voice makes content impersonal and harder to scan, which reduces engagement.",
        suggestedFix:
          'Replace passive constructions with active voice: "Our team reviews plans" instead of "Plans are reviewed by our team."',
        fieldName: primary.name,
        fieldId: primary.id,
        sourceItemId: primary.sourceItemId,
        currentValue: primary.value,
      });
    }
  } else {
    findings.push({
      id: id("read"),
      category: "readability",
      severity: "suggestion",
      source: "rules",
      confidence: "medium",
      title: "No body content found",
      evidence: `No populated ${BODY_NAMES.slice(0, 4).join(" / ")} field on the page or its components`,
      rationale:
        "The rules engine could not evaluate body copy. If this page has body content under a different field name, this can be ignored.",
      suggestedFix: "Ensure the page or its components include populated body copy.",
    });
  }

  // ── COMPLETENESS ───────────────────────────────────────────────────────────

  const summary = findField(fields, "any", ...SUMMARY_NAMES);
  if (summary && !hasValue(summary)) {
    findings.push({
      id: id("comp"),
      category: "completeness",
      severity: "warning",
      source: "rules",
      confidence: "high",
      title: "Page summary / excerpt field is empty",
      evidence: `Field "${summary.name}" is empty`,
      rationale:
        "Summary fields power site search snippets, content listing cards, social sharing previews, and personalisation surfaces. An empty summary means these fall back to truncated body copy.",
      suggestedFix:
        "Write a 1–2 sentence summary (under 200 characters) that captures the page purpose and target audience.",
      fieldName: summary.name,
      fieldId: summary.id,
      sourceItemId: summary.sourceItemId,
      currentValue: summary.value,
    });
  }

  // ── PLACEHOLDER CONTENT ────────────────────────────────────────────────────

  for (const lf of fields.filter((f) => hasValue(f) && LOREM_PATTERN.test(plainText(f.value)))) {
    findings.push({
      id: id("gov"),
      category: "governance",
      severity: "critical",
      source: "rules",
      confidence: "high",
      title: `Placeholder text detected in "${lf.name}"`,
      evidence: `Field "${lf.name}" contains "Lorem ipsum" placeholder content`,
      rationale:
        "Lorem ipsum is placeholder text that should never appear on a published page. It signals the field was never populated with real content.",
      suggestedFix:
        "Replace the Lorem ipsum placeholder with real, authored content appropriate for this field.",
      fieldName: lf.name,
      fieldId: lf.id,
      sourceItemId: lf.sourceItemId,
      currentValue: lf.value,
    });
  }

  // ── BANNED PHRASES ─────────────────────────────────────────────────────────

  const phrases = cfg.bannedPhrases.map((p) => p.trim()).filter(Boolean);
  if (phrases.length > 0) {
    for (const field of fields) {
      if (!hasValue(field)) continue;
      const lowerVal = plainText(field.value).toLowerCase();
      for (const phrase of phrases) {
        if (!lowerVal.includes(phrase.toLowerCase())) continue;
        findings.push({
          id: id("gov"),
          category: "governance",
          severity: "warning",
          source: "rules",
          confidence: "high",
          title: `Banned phrase "${phrase}" found in "${field.name}"`,
          evidence: `Field "${field.name}" contains the banned phrase: "${phrase}"`,
          rationale: "This phrase has been flagged by your content governance policy.",
          suggestedFix: `Remove or replace the phrase "${phrase}" in the "${field.name}" field.`,
          fieldName: field.name,
          fieldId: field.id,
          sourceItemId: field.sourceItemId,
          currentValue: field.value,
        });
      }
    }
  }

  return findings;
}

// ─── Scoring engine ───────────────────────────────────────────────────────────

function buildCategoryDefs(
  weights: ContentIntelligenceSettings["categoryWeights"],
): Array<{ category: Category; label: string; weight: number; description: string }> {
  return [
    {
      category: "accessibility",
      label: "Accessibility",
      weight: weights.accessibility,
      description: "WCAG 2.2-aligned checks",
    },
    {
      category: "seo",
      label: "SEO & Discoverability",
      weight: weights.seo,
      description: "Google Search Central guidance",
    },
    {
      category: "readability",
      label: "Readability & Clarity",
      weight: weights.readability,
      description: "Editorial heuristics",
    },
    {
      category: "completeness",
      label: "Content Completeness",
      weight: weights.completeness,
      description: "Business rule checks",
    },
    {
      category: "governance",
      label: "Brand & Governance",
      weight: weights.governance,
      description: "Org-specific rules",
    },
  ];
}

function computeGrade(score: number): Grade {
  if (score >= 90) return "A";
  if (score >= 75) return "B";
  if (score >= 60) return "C";
  if (score >= 40) return "D";
  return "F";
}

export function computeCategories(
  findings: Finding[],
  settings?: ContentIntelligenceSettings,
): CategoryScore[] {
  const weights = settings?.categoryWeights ?? DEFAULT_SETTINGS.categoryWeights;
  return buildCategoryDefs(weights).map(({ category, label, weight, description }) => {
    const catFindings = findings.filter((f) => f.category === category);
    let score = 100;
    for (const f of catFindings) {
      if (f.severity === "critical") score -= 25;
      else if (f.severity === "warning") score -= 15;
      else score -= 5;
    }
    return { category, label, score: Math.max(0, score), weight, description };
  });
}

export function computeAnalysis(
  data: SitecorePageData,
  findings: Finding[],
  settings?: ContentIntelligenceSettings,
): ContentAnalysis {
  const categories = computeCategories(findings, settings);
  const overallScore = Math.round(
    categories.reduce((acc, cat) => acc + (cat.score * cat.weight) / 100, 0),
  );
  const displayTitle =
    data.displayName ||
    data.pageName ||
    findField(data.fields, "page", "Title", "Browser Title")?.value ||
    "(Untitled)";

  return {
    overallScore,
    grade: computeGrade(overallScore),
    categories,
    findings,
    pageTitle: displayTitle,
    itemPath: data.pagePath,
    language: data.language,
    pageType: data.templateName,
    analyzedAt: new Date(),
  };
}

// ─── Field ID enrichment ──────────────────────────────────────────────────────

/**
 * After the AI returns findings (with fieldName but no fieldId), cross-reference
 * against the fetched FieldData array to populate fieldId and currentValue.
 * AI findings that reference an unknown field lose their applyValue.
 */
export function enrichFindingsWithFieldIds(findings: Finding[], fields: FieldData[]): Finding[] {
  return findings.map((f) => {
    if (!f.fieldName || f.fieldId) return f;
    const match = fields.find((fd) => fd.name.toLowerCase() === f.fieldName!.toLowerCase());
    if (!match) return { ...f, applyValue: undefined };
    return {
      ...f,
      fieldName: match.name,
      fieldId: match.id,
      sourceItemId: match.sourceItemId,
      currentValue: f.currentValue ?? match.value,
    };
  });
}

// ─── Sitecore item ID formatting ──────────────────────────────────────────────

/**
 * XM Cloud Authoring GQL accepts IDs with or without braces.
 * Normalise to the `{XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX}` format.
 */
export function formatItemId(rawId: string): string {
  const hex = rawId.replace(/[{}-]/g, "");
  if (hex.length !== 32) return rawId;
  return `{${hex.substring(0, 8)}-${hex.substring(8, 12)}-${hex.substring(12, 16)}-${hex.substring(16, 20)}-${hex.substring(20)}}`.toUpperCase();
}
