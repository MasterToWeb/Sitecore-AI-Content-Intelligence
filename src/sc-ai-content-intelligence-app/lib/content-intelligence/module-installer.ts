"use client";

/**
 * "Initialize Settings" installer: creates the module's templates and configuration
 * items through the Authoring GraphQL API, so no SCS package is required.
 *
 * Every step is get-or-create, so an interrupted run can simply be re-run: missing
 * template fields, standard values and option items are filled in, existing items
 * (and any values authors have changed) are left untouched.
 */

import {
  createItem,
  getItemByPath,
  updateItemFields,
  type FieldValue,
  type MarketplaceClient,
} from "./authoring-gql";
import { DEFAULT_MODELS } from "./models";
import { MODULE_PATHS } from "./settings";

// Well-known Sitecore system template IDs — present in every XM Cloud instance.
const SYSTEM_TEMPLATES = {
  folder: "{A87A00B1-E6DB-45AB-8B54-636FEC3B5523}", // System/Common/Folder
  template: "{AB86861A-6030-46C5-B394-E8F99E8B87DB}", // System/Templates/Template
  section: "{E269FBB5-3750-427A-9149-7AA950B49301}", // System/Templates/Template section
  field: "{455A3E98-A627-4B40-8035-E683A0331AC7}", // System/Templates/Template field
} as const;

const VENDORS_PATH = MODULE_PATHS.vendors;
const TONES_PATH = MODULE_PATHS.tones;
const READING_LEVELS_PATH = MODULE_PATHS.readingLevels;
const A11Y_LEVELS_PATH = MODULE_PATHS.accessibilityLevels;

interface FieldDef {
  name: string;
  type: string; // "Checkbox" | "Integer" | "Multi-Line Text" | "Droplink" | "Droplist" | "Single-Line Text"
  title: string;
  help: string;
  source?: string; // for Droplink / Droplist
}

// ─── Field definitions ────────────────────────────────────────────────────────

const SETTINGS_FIELDS: FieldDef[] = [
  {
    name: "EnableAIAnalysis",
    type: "Checkbox",
    title: "Enable AI Analysis",
    help: "When checked, the module performs AI-powered semantic analysis on page fields. Uncheck to run rules-only checks without calling an external AI provider.",
  },
  {
    name: "AIVendor",
    type: "Droplink",
    title: "AI Vendor",
    help: "Select the AI provider to use for analysis. API keys are configured in the app server environment (ANTHROPIC_API_KEY / OPENAI_API_KEY).",
    source: `${VENDORS_PATH}`,
  },
  {
    name: "PreferredTone",
    type: "Droplist",
    title: "Preferred Tone",
    help: "The writing register the AI should target when suggesting content. Formal = professional; Conversational = friendly; Technical = precise jargon.",
    source: TONES_PATH,
  },
  {
    name: "ReadingLevel",
    type: "Droplist",
    title: "Reading Level",
    help: "Target Flesch-Kincaid grade level for body copy. AI flags suggestions that exceed or fall below this level.",
    source: READING_LEVELS_PATH,
  },
  {
    name: "ContentVibe",
    type: "Multi-Line Text",
    title: "Content Vibe",
    help: "Free-text instruction that sets the overall site personality for AI suggestions. Example: 'Catered for a Gen-Z demographic interested in fashion and sustainability.' All AI-generated suggestions will align with this vibe.",
  },
  {
    name: "BannedPhrases",
    type: "Multi-Line Text",
    title: "Banned Phrases",
    help: "One phrase per line. The AI will flag content that contains any of these phrases as a governance finding.",
  },
  {
    name: "RequiredSchemaTypes",
    type: "Multi-Line Text",
    title: "Required Schema Types",
    help: "One Schema.org type per line (e.g. Article, BreadcrumbList). The AI will suggest adding missing structured-data markup for these types.",
  },
  {
    name: "MetaDescMinChars",
    type: "Integer",
    title: "Meta Description Min (chars)",
    help: "Minimum character count for the meta description field. Pages below this threshold receive an SEO warning.",
  },
  {
    name: "MetaDescMaxChars",
    type: "Integer",
    title: "Meta Description Max (chars)",
    help: "Maximum character count for the meta description field. Pages above this threshold risk truncation in search result snippets.",
  },
  {
    name: "TitleMinChars",
    type: "Integer",
    title: "Title Min (chars)",
    help: "Minimum character count for the page title. Very short titles may lack keyword relevance.",
  },
  {
    name: "TitleMaxChars",
    type: "Integer",
    title: "Title Max (chars)",
    help: "Maximum character count for the page title. Titles exceeding this are typically truncated by search engines.",
  },
  {
    name: "BodyMinWords",
    type: "Integer",
    title: "Body Min Words",
    help: "Minimum word count for the main body copy field. Pages below this threshold receive a completeness warning.",
  },
  {
    name: "PassiveVoiceThreshold",
    type: "Integer",
    title: "Passive Voice Threshold (%)",
    help: "Maximum acceptable percentage of passive-voice sentences in body copy. Exceeding this triggers a readability warning.",
  },
  {
    name: "WeightAccessibility",
    type: "Integer",
    title: "Weight: Accessibility",
    help: "Scoring weight (0–100) for the Accessibility category. All five weights must sum to exactly 100.",
  },
  {
    name: "WeightSEO",
    type: "Integer",
    title: "Weight: SEO",
    help: "Scoring weight (0–100) for the SEO category. All five weights must sum to exactly 100.",
  },
  {
    name: "WeightReadability",
    type: "Integer",
    title: "Weight: Readability",
    help: "Scoring weight (0–100) for the Readability category. All five weights must sum to exactly 100.",
  },
  {
    name: "WeightCompleteness",
    type: "Integer",
    title: "Weight: Completeness",
    help: "Scoring weight (0–100) for the Completeness category. All five weights must sum to exactly 100.",
  },
  {
    name: "WeightGovernance",
    type: "Integer",
    title: "Weight: Governance",
    help: "Scoring weight (0–100) for the Governance category. All five weights must sum to exactly 100.",
  },
  {
    name: "AccessibilityThreshold",
    type: "Droplist",
    title: "Accessibility Threshold",
    help: "WCAG conformance level to enforce. AA is the legal baseline in most jurisdictions; AAA applies stricter criteria.",
    source: A11Y_LEVELS_PATH,
  },
  {
    name: "SEOExpectationsByPageType",
    type: "Multi-Line Text",
    title: "SEO Expectations by Page Type",
    help: 'JSON object mapping template names to per-type SEO overrides. Example: {"Article Page": {"titleMin": 20, "metaDescMax": 160}}. Keys must match the templateName value from page data.',
  },
  {
    name: "LocalizationRules",
    type: "Multi-Line Text",
    title: "Localization Rules",
    help: 'JSON object mapping language codes to rule overrides. Example: {"fr-FR": {"bodyMinWords": 80}}. Overrides apply only when the page language matches the key.',
  },
];

const VENDOR_FIELDS: FieldDef[] = [
  {
    name: "VendorName",
    type: "Single-Line Text",
    title: "Vendor Name",
    help: "Machine-readable vendor identifier. Must be exactly 'anthropic' or 'openai'. Used by the app to resolve the correct API client.",
  },
  {
    name: "APIKey",
    type: "Single-Line Text",
    title: "API Key",
    help: "OPTIONAL fallback API key, used only when the app server sets ALLOW_SITECORE_KEYS=true and has no environment key for this vendor. Stored in plain text and readable by any author with read access to this item; prefer server environment keys.",
  },
  {
    name: "ModelName",
    type: "Single-Line Text",
    title: "Model Name",
    help: "The specific model to use for analysis. Examples: claude-sonnet-5-5 (Anthropic) or gpt-4o (OpenAI). Leave blank to use the default model for the vendor.",
  },
];

const CONFIG_OPTION_FIELDS: FieldDef[] = [
  {
    name: "DisplayText",
    type: "Single-Line Text",
    title: "Display Text",
    help: "Human-readable label shown in the Content Editor and tooltips. The item name is the actual stored value used by the application.",
  },
];

// ─── __Standard Values defaults ───────────────────────────────────────────────

const SETTINGS_STANDARD_VALUES: Record<string, string> = {
  EnableAIAnalysis: "1",
  PreferredTone: "formal",
  ReadingLevel: "college",
  MetaDescMinChars: "70",
  MetaDescMaxChars: "165",
  TitleMinChars: "10",
  TitleMaxChars: "70",
  BodyMinWords: "100",
  PassiveVoiceThreshold: "40",
  WeightAccessibility: "30",
  WeightSEO: "25",
  WeightReadability: "20",
  WeightCompleteness: "15",
  WeightGovernance: "10",
  AccessibilityThreshold: "AA",
};

const VENDOR_ANTHROPIC_STANDARD_VALUES: Record<string, string> = {
  VendorName: "anthropic",
  ModelName: DEFAULT_MODELS.anthropic,
};

const VENDOR_OPENAI_STANDARD_VALUES: Record<string, string> = {
  VendorName: "openai",
  ModelName: DEFAULT_MODELS.openai,
};

const CONFIG_OPTIONS: Record<
  "tones" | "readingLevels" | "accessibilityLevels",
  Array<{ name: string; displayText: string }>
> = {
  tones: [
    { name: "formal", displayText: "Formal" },
    { name: "conversational", displayText: "Conversational" },
    { name: "technical", displayText: "Technical" },
  ],
  readingLevels: [
    { name: "elementary", displayText: "Elementary (grades 3-5)" },
    { name: "high-school", displayText: "High School (grades 8-10)" },
    { name: "college", displayText: "College (grades 12-14)" },
    { name: "expert", displayText: "Expert / Professional" },
  ],
  accessibilityLevels: [
    { name: "AA", displayText: "WCAG 2.2 AA (Standard)" },
    { name: "AAA", displayText: "WCAG 2.2 AAA (Enhanced)" },
  ],
};

// ─── Primitives ───────────────────────────────────────────────────────────────

interface Ctx {
  client: MarketplaceClient;
  contextId: string;
  language: string;
}

interface EnsuredItem {
  itemId: string;
  path: string;
  created: boolean;
  children: Array<{ itemId: string; name: string }>;
}

const toFieldValues = (record: Record<string, string>): FieldValue[] =>
  Object.entries(record).map(([name, value]) => ({ name, value }));

/** Returns the item at `parent.path/name`, creating it (with `fields`) if missing. */
async function ensureChild(
  ctx: Ctx,
  parent: { itemId: string; path: string },
  name: string,
  templateId: string,
  fields?: FieldValue[],
): Promise<EnsuredItem> {
  const path = `${parent.path}/${name}`;
  const existing = await getItemByPath(ctx.client, ctx.contextId, path, ctx.language);
  if (existing) return { ...existing, path, created: false };
  const itemId = await createItem(ctx.client, ctx.contextId, {
    name,
    templateId,
    parentId: parent.itemId,
    language: ctx.language,
    fields,
  });
  return { itemId, path, created: true, children: [] };
}

async function requireItem(ctx: Ctx, path: string): Promise<{ itemId: string; path: string }> {
  const item = await getItemByPath(ctx.client, ctx.contextId, path, ctx.language);
  if (!item) throw new Error(`Could not find ${path}. Check content permissions.`);
  return { itemId: item.itemId, path };
}

/** Runs `fn` over `items` with limited concurrency. */
async function inBatches<T>(
  items: T[],
  size: number,
  fn: (item: T) => Promise<unknown>,
): Promise<void> {
  for (let i = 0; i < items.length; i += size) {
    await Promise.all(items.slice(i, i + size).map(fn));
  }
}

function shortHelp(help: string): string {
  const first = help.split(". ")[0] ?? help;
  if (first.length > 100) return `${first.substring(0, 97)}...`;
  return first.endsWith(".") ? first : `${first}.`;
}

// ─── Templates ────────────────────────────────────────────────────────────────

interface TemplateSpec {
  name: string;
  icon: string;
  section: string;
  fields: FieldDef[];
  standardValues?: Record<string, string>;
}

const TEMPLATE_SPECS = {
  settings: {
    name: "AI CI Global Settings",
    icon: "Apps/32x32/Options.png",
    section: "Settings",
    fields: SETTINGS_FIELDS,
    standardValues: SETTINGS_STANDARD_VALUES,
  },
  vendor: {
    name: "AI CI Vendor",
    icon: "Office/32x32/robot.png",
    section: "Vendor",
    fields: VENDOR_FIELDS,
  },
  configOption: {
    name: "AI CI Config Option",
    icon: "Office/32x32/tag.png",
    section: "Option",
    fields: CONFIG_OPTION_FIELDS,
  },
} satisfies Record<string, TemplateSpec>;

/** Ensures a template, its section, every field, and (optionally) standard values. */
async function ensureTemplate(
  ctx: Ctx,
  folder: { itemId: string; path: string },
  spec: TemplateSpec,
): Promise<string> {
  const template = await ensureChild(ctx, folder, spec.name, SYSTEM_TEMPLATES.template, [
    { name: "__Icon", value: spec.icon },
  ]);
  const section = await ensureChild(ctx, template, spec.section, SYSTEM_TEMPLATES.section);

  // Create only the fields that are missing — this is what makes a half-built template recoverable.
  const existingFields = new Set(section.children.map((c) => c.name.toLowerCase()));
  const missing = spec.fields.filter((f) => !existingFields.has(f.name.toLowerCase()));
  await inBatches(missing, 5, (def) =>
    createItem(ctx.client, ctx.contextId, {
      name: def.name,
      templateId: SYSTEM_TEMPLATES.field,
      parentId: section.itemId,
      language: ctx.language,
      fields: [
        { name: "Type", value: def.type },
        { name: "Shared", value: "1" },
        { name: "Title", value: def.title },
        { name: "__Short description", value: shortHelp(def.help) },
        { name: "__Long description", value: def.help },
        ...(def.source ? [{ name: "Source", value: def.source }] : []),
      ],
    }),
  );

  if (spec.standardValues) {
    // __Standard Values is a child of the template, created from the template itself.
    const std = await ensureChild(
      ctx,
      template,
      "__Standard Values",
      template.itemId,
      toFieldValues(spec.standardValues),
    );
    if (std.created) {
      await updateItemFields(ctx.client, ctx.contextId, template.itemId, ctx.language, [
        { name: "__Standard values", value: std.itemId },
      ]);
    }
  }

  return template.itemId;
}

// ─── Entry point ──────────────────────────────────────────────────────────────

export interface InitializeResult {
  success: boolean;
  settingsItemId: string | null;
  vendorItemIds: { anthropic: string | null; openai: string | null };
  error?: string;
}

export async function initializeSettings(
  client: MarketplaceClient,
  contextId: string,
  language = "en",
): Promise<InitializeResult> {
  const ctx: Ctx = { client, contextId, language };
  const result: InitializeResult = {
    success: false,
    settingsItemId: null,
    vendorItemIds: { anthropic: null, openai: null },
  };

  try {
    // 1. Templates under /sitecore/templates/modules/AI Content Intelligence
    const templatesRoot = await requireItem(ctx, "/sitecore/templates");
    const modulesFolder = await ensureChild(ctx, templatesRoot, "modules", SYSTEM_TEMPLATES.folder);
    const tplFolder = await ensureChild(
      ctx,
      modulesFolder,
      "AI Content Intelligence",
      SYSTEM_TEMPLATES.folder,
    );
    const [settingsTemplateId, vendorTemplateId, optionTemplateId] = await Promise.all([
      ensureTemplate(ctx, tplFolder, TEMPLATE_SPECS.settings),
      ensureTemplate(ctx, tplFolder, TEMPLATE_SPECS.vendor),
      ensureTemplate(ctx, tplFolder, TEMPLATE_SPECS.configOption),
    ]);

    // 2. Module items under /sitecore/system/modules/AI Content Intelligence
    const systemModules = await requireItem(ctx, "/sitecore/system/modules");
    const root = await ensureChild(
      ctx,
      systemModules,
      "AI Content Intelligence",
      SYSTEM_TEMPLATES.folder,
    );

    const ensureOptions = async (
      parent: { itemId: string; path: string },
      folderName: string,
      options: Array<{ name: string; displayText: string }>,
    ) => {
      const folder = await ensureChild(ctx, parent, folderName, SYSTEM_TEMPLATES.folder);
      await Promise.all(
        options.map((o) =>
          ensureChild(ctx, folder, o.name, optionTemplateId, [
            { name: "DisplayText", value: o.displayText },
          ]),
        ),
      );
    };

    const [settingsItem] = await Promise.all([
      ensureChild(ctx, root, "Global Settings", settingsTemplateId),
      (async () => {
        const vendors = await ensureChild(ctx, root, "Vendors", SYSTEM_TEMPLATES.folder);
        const [anthropic, openai] = await Promise.all([
          ensureChild(
            ctx,
            vendors,
            "Anthropic",
            vendorTemplateId,
            toFieldValues(VENDOR_ANTHROPIC_STANDARD_VALUES),
          ),
          ensureChild(
            ctx,
            vendors,
            "OpenAI",
            vendorTemplateId,
            toFieldValues(VENDOR_OPENAI_STANDARD_VALUES),
          ),
        ]);
        result.vendorItemIds = { anthropic: anthropic.itemId, openai: openai.itemId };
      })(),
      (async () => {
        const config = await ensureChild(ctx, root, "Config", SYSTEM_TEMPLATES.folder);
        await Promise.all([
          ensureOptions(config, "Tones", CONFIG_OPTIONS.tones),
          ensureOptions(config, "Reading Levels", CONFIG_OPTIONS.readingLevels),
          ensureOptions(config, "Accessibility Levels", CONFIG_OPTIONS.accessibilityLevels),
        ]);
      })(),
    ]);

    result.settingsItemId = settingsItem.itemId;
    result.success = true;
    return result;
  } catch (err) {
    result.error = `${err instanceof Error ? err.message : "Initialization failed"}. It is safe to run Initialize again; existing items are kept.`;
    return result;
  }
}
