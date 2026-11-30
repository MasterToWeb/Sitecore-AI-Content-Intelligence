"use client";

import type { ContentIntelligenceSettings } from "./types";
import { DEFAULT_MODELS, type AIVendor, type ServerAIConfig } from "./models";
import { authoringGql, updateItemFields } from "./authoring-gql";
import type { useMarketplaceClient } from "@/components/providers/marketplace";

// ─── Paths & constants ────────────────────────────────────────────────────────

const MODULE_ROOT = "/sitecore/system/modules/AI Content Intelligence";
const GLOBAL_SETTINGS_PATH = `${MODULE_ROOT}/Global Settings`;
const VENDORS_PATH = `${MODULE_ROOT}/Vendors`;
const ANTHROPIC_PATH = `${VENDORS_PATH}/Anthropic`;
const OPENAI_PATH = `${VENDORS_PATH}/OpenAI`;

/** Item paths shared with the module installer. */
export const MODULE_PATHS = {
  root: MODULE_ROOT,
  globalSettings: GLOBAL_SETTINGS_PATH,
  vendors: VENDORS_PATH,
  anthropic: ANTHROPIC_PATH,
  openai: OPENAI_PATH,
  config: `${MODULE_ROOT}/Config`,
  tones: `${MODULE_ROOT}/Config/Tones`,
  readingLevels: `${MODULE_ROOT}/Config/Reading Levels`,
  accessibilityLevels: `${MODULE_ROOT}/Config/Accessibility Levels`,
  templates: "/sitecore/templates/modules/AI Content Intelligence",
} as const;

// ─── Defaults ─────────────────────────────────────────────────────────────────

export const DEFAULT_SETTINGS: ContentIntelligenceSettings = {
  enableAIAnalysis: true,
  aiVendor: null,
  preferredTone: "formal",
  readingLevel: "college",
  contentVibe: undefined,
  bannedPhrases: [],
  requiredSchemaTypes: [],
  metaDescMinChars: 70,
  metaDescMaxChars: 165,
  titleMinChars: 10,
  titleMaxChars: 70,
  bodyMinWords: 100,
  passiveVoiceThreshold: 40,
  categoryWeights: {
    accessibility: 30,
    seo: 25,
    readability: 20,
    completeness: 15,
    governance: 10,
  },
  accessibilityThreshold: "AA",
  seoExpectationsByPageType: {},
  localizationRules: {},
  settingsItemId: null,
  vendorItemId: null,
};

// ─── GQL queries ──────────────────────────────────────────────────────────────

const GET_ITEM_BY_PATH_QUERY = `
  query GetItemByPath($path: String!, $language: String!) {
    item(where: { path: $path, language: $language }) {
      itemId
      fields {
        nodes {
          fieldId
          name
          value
        }
      }
    }
  }
`;

// ─── Parse helpers ────────────────────────────────────────────────────────────

type GqlField = { fieldId?: string; name?: string; value?: string };

function getField(nodes: GqlField[], name: string): string {
  return nodes.find((n) => n.name?.toLowerCase() === name.toLowerCase())?.value?.trim() ?? "";
}

function parseIntField(nodes: GqlField[], name: string, fallback: number): number {
  const v = parseInt(getField(nodes, name), 10);
  return isNaN(v) ? fallback : v;
}

function parseBoolField(nodes: GqlField[], name: string, fallback: boolean): boolean {
  const v = getField(nodes, name);
  if (v === "1" || v.toLowerCase() === "true") return true;
  if (v === "0" || v.toLowerCase() === "false") return false;
  return fallback;
}

function parseMultiLineList(nodes: GqlField[], name: string): string[] {
  const v = getField(nodes, name);
  return v
    ? v
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
}

function parseJsonField<T>(nodes: GqlField[], name: string, fallback: T): T {
  const v = getField(nodes, name);
  if (!v) return fallback;
  try {
    return JSON.parse(v) as T;
  } catch {
    return fallback;
  }
}

/** Returns true if the string looks like a Sitecore GUID e.g. {A1B2C3D4-...} */
function isGuid(v: string): boolean {
  return /^\{[0-9A-Fa-f-]{36}\}$/.test(v);
}

/**
 * Normalises a GUID to the `{XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX}` format
 * Sitecore Droplink fields expect: uppercase, braces, and dashes.
 * Handles input with or without surrounding braces and with or without dashes.
 */
export function normalizeGuid(v: string): string {
  // Strip braces and uppercase
  const stripped = v
    .trim()
    .toUpperCase()
    .replace(/^\{|\}$/g, "");
  // If 32 hex chars with no dashes, insert standard GUID dashes
  if (/^[0-9A-F]{32}$/.test(stripped)) {
    return `{${stripped.slice(0, 8)}-${stripped.slice(8, 12)}-${stripped.slice(12, 16)}-${stripped.slice(16, 20)}-${stripped.slice(20)}}`;
  }
  // Already has dashes — just wrap with braces
  return `{${stripped}}`;
}

// ─── GQL executor ─────────────────────────────────────────────────────────────

type Client = ReturnType<typeof useMarketplaceClient>;

type GqlItemResult = { item?: { itemId?: string; fields?: { nodes?: GqlField[] } } } | null;

async function gqlQuery(
  client: Client,
  contextId: string,
  query: string,
  variables: Record<string, string>,
): Promise<GqlItemResult> {
  // Throws on transport/GraphQL errors; a missing item resolves to { item: null }.
  return authoringGql<NonNullable<GqlItemResult>>(client, contextId, query, variables);
}

const GET_ITEM_BY_ID_QUERY = `
  query GetItemById($itemId: ID!, $language: String!) {
    item(where: { itemId: $itemId, language: $language }) {
      itemId
      fields {
        nodes {
          fieldId
          name
          value
        }
      }
    }
  }
`;

async function gqlQueryById(
  client: Client,
  contextId: string,
  itemId: string,
  language: string,
): Promise<GqlItemResult> {
  return gqlQuery(client, contextId, GET_ITEM_BY_ID_QUERY, { itemId, language });
}

// ─── fetchSettings ────────────────────────────────────────────────────────────

function parseGlobalSettings(
  nodes: GqlField[],
  itemId: string,
): ContentIntelligenceSettings & { _rawVendorGuid?: string } {
  const rawVendor = getField(nodes, "AIVendor");
  // AIVendor is a Droplink — stored as GUID. Normalise to {UPPERCASE} so it
  // consistently matches vendor item IDs returned by fetchVendorItems.
  const vendorItemId = isGuid(rawVendor) ? normalizeGuid(rawVendor) : null;
  // Legacy: if somehow stored as plain text
  const aiVendorDirect = rawVendor === "anthropic" || rawVendor === "openai" ? rawVendor : null;

  const weights = {
    accessibility: parseIntField(nodes, "WeightAccessibility", 30),
    seo: parseIntField(nodes, "WeightSEO", 25),
    readability: parseIntField(nodes, "WeightReadability", 20),
    completeness: parseIntField(nodes, "WeightCompleteness", 15),
    governance: parseIntField(nodes, "WeightGovernance", 10),
  };
  const weightSum = Object.values(weights).reduce((a, b) => a + b, 0);

  return {
    enableAIAnalysis: parseBoolField(nodes, "EnableAIAnalysis", true),
    aiVendor: aiVendorDirect, // will be resolved from GUID in fetchSettings
    preferredTone: getField(nodes, "PreferredTone") || "formal",
    readingLevel: getField(nodes, "ReadingLevel") || "college",
    contentVibe: getField(nodes, "ContentVibe") || undefined,
    bannedPhrases: parseMultiLineList(nodes, "BannedPhrases"),
    requiredSchemaTypes: parseMultiLineList(nodes, "RequiredSchemaTypes"),
    metaDescMinChars: parseIntField(nodes, "MetaDescMinChars", 70),
    metaDescMaxChars: parseIntField(nodes, "MetaDescMaxChars", 165),
    titleMinChars: parseIntField(nodes, "TitleMinChars", 10),
    titleMaxChars: parseIntField(nodes, "TitleMaxChars", 70),
    bodyMinWords: parseIntField(nodes, "BodyMinWords", 100),
    passiveVoiceThreshold: parseIntField(nodes, "PassiveVoiceThreshold", 40),
    categoryWeights: weightSum === 100 ? weights : DEFAULT_SETTINGS.categoryWeights,
    accessibilityThreshold: getField(nodes, "AccessibilityThreshold") === "AAA" ? "AAA" : "AA",
    seoExpectationsByPageType: parseJsonField(nodes, "SEOExpectationsByPageType", {}),
    localizationRules: parseJsonField(nodes, "LocalizationRules", {}),
    settingsItemId: itemId,
    vendorItemId,
    // carry raw GUID forward so fetchSettings can resolve vendor name
    _rawVendorGuid: vendorItemId ?? undefined,
  };
}

/**
 * Fetches the Global Settings item. If not found, returns DEFAULT_SETTINGS
 * with settingsItemId: null so the UI can show the "Initialize" flow.
 */
export async function fetchSettings(
  client: Client,
  contextId: string,
  language = "en",
): Promise<ContentIntelligenceSettings> {
  const data = await gqlQuery(client, contextId, GET_ITEM_BY_PATH_QUERY, {
    path: GLOBAL_SETTINGS_PATH,
    language,
  });
  const item = data?.item;
  if (!item?.itemId) return { ...DEFAULT_SETTINGS };

  const parsed = parseGlobalSettings(item.fields?.nodes ?? [], item.itemId);

  // Resolve Droplink GUID → vendor name by looking up the vendor item
  if (parsed._rawVendorGuid) {
    const vendorData = await gqlQueryById(client, contextId, parsed._rawVendorGuid, language);
    const vendorNodes = vendorData?.item?.fields?.nodes ?? [];
    const vendorName = getField(vendorNodes, "VendorName");
    if (vendorName === "anthropic" || vendorName === "openai") {
      parsed.aiVendor = vendorName;
    }
  }

  delete parsed._rawVendorGuid;
  return parsed;
}

// ─── fetchVendorConfig ────────────────────────────────────────────────────────

export interface VendorConfig {
  vendor: AIVendor;
  model: string;
  itemId: string | null;
  /**
   * Sitecore-stored API key. Only read when the server allows the BYOK fallback
   * (ALLOW_SITECORE_KEYS=true) AND the server has no env key for this vendor.
   */
  apiKey?: string;
}

export interface VendorItem {
  itemId: string;
  vendor: AIVendor;
  modelName: string;
  /** Only populated when the BYOK fallback is enabled on the server. */
  apiKey?: string;
}

// Fetch only the named fields so the APIKey value never leaves Sitecore unless asked for.
const GET_VENDOR_QUERY = `
  query GetVendor($path: String!, $language: String!) {
    item(where: { path: $path, language: $language }) {
      itemId
      modelName: field(name: "ModelName") { value }
    }
  }
`;

const GET_VENDOR_WITH_KEY_QUERY = `
  query GetVendorWithKey($path: String!, $language: String!) {
    item(where: { path: $path, language: $language }) {
      itemId
      modelName: field(name: "ModelName") { value }
      apiKey: field(name: "APIKey") { value }
    }
  }
`;

type GqlVendorResult = {
  item?: { itemId?: string; modelName?: { value?: string }; apiKey?: { value?: string } };
} | null;

async function fetchVendorItem(
  client: Client,
  contextId: string,
  vendor: AIVendor,
  includeApiKey: boolean,
  language: string,
): Promise<VendorItem | null> {
  const data = (await gqlQuery(
    client,
    contextId,
    includeApiKey ? GET_VENDOR_WITH_KEY_QUERY : GET_VENDOR_QUERY,
    { path: vendor === "anthropic" ? ANTHROPIC_PATH : OPENAI_PATH, language },
  )) as GqlVendorResult;
  const item = data?.item;
  if (!item?.itemId) return null;
  return {
    // Normalise to {UPPERCASE} so it matches the Droplink value stored in Global Settings
    itemId: normalizeGuid(item.itemId),
    vendor,
    modelName: item.modelName?.value?.trim() ?? "",
    apiKey: includeApiKey ? item.apiKey?.value?.trim() || undefined : undefined,
  };
}

/** Whether the client should read the Sitecore-stored key for this vendor. */
export function needsSitecoreKey(vendor: AIVendor, serverConfig: ServerAIConfig | null): boolean {
  return !!serverConfig?.allowSitecoreKeys && !serverConfig.envVendors.includes(vendor);
}

/**
 * Resolves the vendor + model to request. The vendor's API key is read from Sitecore
 * only when the server has no env key for it and the BYOK fallback is enabled.
 */
export async function fetchVendorConfig(
  client: Client,
  contextId: string,
  preferredVendor: AIVendor | null,
  serverConfig: ServerAIConfig | null,
  language = "en",
): Promise<VendorConfig> {
  const vendor: AIVendor = preferredVendor ?? serverConfig?.envVendors[0] ?? "anthropic";
  const item = await fetchVendorItem(
    client,
    contextId,
    vendor,
    needsSitecoreKey(vendor, serverConfig),
    language,
  );
  return {
    vendor,
    model: item?.modelName || DEFAULT_MODELS[vendor],
    itemId: item?.itemId ?? null,
    apiKey: item?.apiKey,
  };
}

/**
 * Returns both vendor items (Anthropic + OpenAI) for the Settings Panel vendor selector.
 * API keys are included only for vendors where the BYOK fallback applies.
 */
export async function fetchVendorItems(
  client: Client,
  contextId: string,
  serverConfig: ServerAIConfig | null,
  language = "en",
): Promise<VendorItem[]> {
  const items = await Promise.all(
    (["anthropic", "openai"] as const).map((vendor) =>
      fetchVendorItem(client, contextId, vendor, needsSitecoreKey(vendor, serverConfig), language),
    ),
  );
  return items.filter((v): v is VendorItem => v !== null);
}

/**
 * Saves ModelName (and, only when explicitly provided, APIKey) to a vendor item
 * using the authoring GQL updateItem mutation.
 */
export async function saveVendorFields(
  client: Client,
  vendorItemId: string,
  contextId: string,
  values: { modelName: string; apiKey?: string },
): Promise<void> {
  const fields: Array<{ name: string; value: string }> = [
    { name: "ModelName", value: values.modelName },
  ];
  if (values.apiKey !== undefined) fields.push({ name: "APIKey", value: values.apiKey });
  await updateItemFields(client, contextId, vendorItemId, "en", fields);
}

/** Fetches the server's non-secret AI configuration. Returns null if unreachable. */
export async function fetchServerAIConfig(): Promise<ServerAIConfig | null> {
  try {
    const res = await fetch("/api/content-intelligence/config", { cache: "no-store" });
    if (!res.ok) return null;
    return (await res.json()) as ServerAIConfig;
  } catch {
    return null;
  }
}

// ─── initializeSettings ───────────────────────────────────────────────────────

/**
 * Checks whether the module root exists in Sitecore.
 * Returns the itemId if it exists, null if not initialized.
 */
export async function checkInitialized(
  client: Client,
  contextId: string,
  language = "en",
): Promise<string | null> {
  const data = await gqlQuery(client, contextId, GET_ITEM_BY_PATH_QUERY, {
    path: GLOBAL_SETTINGS_PATH,
    language,
  });
  return data?.item?.itemId ?? null;
}

/**
 * Returns the paths for the two vendor items so the Settings UI can
 * show deep links to the Sitecore Content Editor.
 */
export const VENDOR_PATHS = {
  anthropic: ANTHROPIC_PATH,
  openai: OPENAI_PATH,
} as const;

export const MODULE_ROOT_PATH = MODULE_ROOT;

// ─── saveSettingsFields ───────────────────────────────────────────────────────

/**
 * Saves settings field values back to the Sitecore Global Settings item
 * using the authoring GQL updateItem mutation (not xmc.pages.saveFields,
 * which requires a site context and only works for page content items).
 */
export async function saveSettingsFields(
  client: Client,
  itemId: string,
  contextId: string,
  fieldValues: Record<string, string>,
): Promise<void> {
  const fields = Object.entries(fieldValues).map(([name, value]) => ({ name, value }));
  if (fields.length === 0) return;
  await updateItemFields(client, contextId, itemId, "en", fields);
}
