"use client";

import { authoringGql, type MarketplaceClient } from "./authoring-gql";
import type { FieldData } from "./types";

// ─── Types ────────────────────────────────────────────────────────────────────

type GqlField = { fieldId?: string; name?: string; value?: string };
type GqlItem = {
  itemId?: string;
  name?: string;
  displayName?: string;
  fields?: { nodes?: GqlField[] };
  children?: { nodes?: GqlItem[] };
};

/** A datasource reference found in the page layout. */
export type DatasourceRef = { kind: "id"; id: string } | { kind: "path"; path: string };

const MAX_DATASOURCES = 40;

// ─── Datasource extraction ────────────────────────────────────────────────────

const GUID_RE = /^\{?[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}\}?$/i;

/** Normalises a GUID to {XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX}. */
export function formatGuid(raw: string): string {
  const hex = raw.replace(/[{}-]/g, "");
  if (hex.length !== 32) return raw;
  return `{${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}}`.toUpperCase();
}

/**
 * Converts a raw rendering datasource value into a reference we can query.
 * Supports item IDs, "local:/Data/..." (relative to the page), and absolute paths.
 * Query-style datasources ("query:..."), "page:" and empty values are skipped.
 */
export function toDatasourceRef(raw: string, pagePath: string): DatasourceRef | null {
  const v = raw.trim();
  if (!v) return null;
  if (GUID_RE.test(v)) return { kind: "id", id: formatGuid(v) };
  if (v.toLowerCase().startsWith("local:")) {
    const rel = v.slice("local:".length);
    if (!pagePath) return null;
    return { kind: "path", path: `${pagePath.replace(/\/$/, "")}/${rel.replace(/^\//, "")}` };
  }
  if (v.toLowerCase().startsWith("/sitecore/")) return { kind: "path", path: v };
  return null;
}

function collectFromJson(node: unknown, out: string[]): void {
  if (Array.isArray(node)) {
    for (const n of node) collectFromJson(n, out);
    return;
  }
  if (node && typeof node === "object") {
    for (const [key, value] of Object.entries(node)) {
      if (/^data\s?source$/i.test(key) && typeof value === "string") out.push(value);
      else collectFromJson(value, out);
    }
  }
}

/**
 * Extracts every rendering datasource referenced by the page:
 *  1. Pages context `presentationDetails` JSON (any `dataSource` / `datasource` key)
 *  2. `__Final Renderings` / `__Renderings` XML (`s:ds="..."` / `ds="..."` attributes)
 */
export function extractDatasourceRefs(
  presentationDetails: string | undefined,
  renderingXmlValues: string[],
  pagePath: string,
): DatasourceRef[] {
  const raw: string[] = [];

  if (presentationDetails) {
    try {
      collectFromJson(JSON.parse(presentationDetails), raw);
    } catch {
      /* not JSON — ignore */
    }
  }

  for (const xml of renderingXmlValues) {
    for (const m of xml.matchAll(/\b(?:s:)?ds="([^"]*)"/gi)) {
      raw.push(decodeXmlAttr(m[1] ?? ""));
    }
  }

  const seen = new Set<string>();
  const refs: DatasourceRef[] = [];
  for (const value of raw) {
    const ref = toDatasourceRef(value, pagePath);
    if (!ref) continue;
    const key = ref.kind === "id" ? ref.id : ref.path.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    refs.push(ref);
    if (refs.length >= MAX_DATASOURCES) break;
  }
  return refs;
}

function decodeXmlAttr(v: string): string {
  return v
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

// ─── Queries ──────────────────────────────────────────────────────────────────

const ITEM_FIELDS = `
  itemId
  name
  displayName
  fields {
    nodes { fieldId name value }
  }
`;

const GET_PAGE_QUERY = `
  query GetPageFields($itemId: ID!, $language: String!) {
    item(where: { itemId: $itemId, language: $language }) {
      ${ITEM_FIELDS}
    }
  }
`;

const GET_LOCAL_DATA_QUERY = `
  query GetLocalData($path: String!, $language: String!) {
    item(where: { path: $path, language: $language }) {
      children { nodes { ${ITEM_FIELDS} children { nodes { ${ITEM_FIELDS} } } } }
    }
  }
`;

/** Builds one aliased query that fetches every datasource (plus its direct children). */
function buildDatasourcesQuery(refs: DatasourceRef[]): {
  query: string;
  variables: Record<string, string>;
} {
  const decls: string[] = ["$language: String!"];
  const selections: string[] = [];
  const variables: Record<string, string> = {};
  refs.forEach((ref, i) => {
    if (ref.kind === "id") {
      decls.push(`$v${i}: ID!`);
      variables[`v${i}`] = ref.id;
      selections.push(
        `ds${i}: item(where: { itemId: $v${i}, language: $language }) { ${ITEM_FIELDS} children { nodes { ${ITEM_FIELDS} } } }`,
      );
    } else {
      decls.push(`$v${i}: String!`);
      variables[`v${i}`] = ref.path;
      selections.push(
        `ds${i}: item(where: { path: $v${i}, language: $language }) { ${ITEM_FIELDS} children { nodes { ${ITEM_FIELDS} } } }`,
      );
    }
  });
  return {
    query: `query GetDatasources(${decls.join(", ")}) {\n${selections.join("\n")}\n}`,
    variables,
  };
}

// ─── Field collection ─────────────────────────────────────────────────────────

function itemLabel(item: GqlItem): string {
  return item.displayName || item.name || "?";
}

function collectItemFields(item: GqlItem, label: string, seen: Set<string>): FieldData[] {
  const id = item.itemId ? formatGuid(item.itemId) : "";
  if (id && seen.has(id)) return [];
  if (id) seen.add(id);

  const out: FieldData[] = [];
  for (const f of item.fields?.nodes ?? []) {
    if (!f.name || f.name.startsWith("__")) continue;
    out.push({
      id: f.fieldId ?? "",
      name: `[${label}] ${f.name}`,
      baseName: f.name,
      value: f.value ?? "",
      sourceItemId: item.itemId,
    });
  }
  for (const child of item.children?.nodes ?? []) {
    out.push(...collectItemFields(child, `${label} > ${itemLabel(child)}`, seen));
  }
  return out;
}

// ─── Pre-save state check ─────────────────────────────────────────────────────

const FIELD_STATE_QUERY = `
  query FieldState($itemId: ID!, $language: String!, $fieldName: String!) {
    item(where: { itemId: $itemId, language: $language }) {
      version
      revision: field(name: "__Revision") { value }
      target: field(name: $fieldName) { value }
    }
  }
`;

export interface FieldState {
  value: string;
  revision?: string;
  version?: number;
}

/**
 * Reads a field's current value and the owning item's revision/version right before
 * a save, so Apply Fix can detect concurrent edits and never sends a stale revision.
 */
export async function fetchFieldState(
  client: MarketplaceClient,
  contextId: string,
  itemId: string,
  fieldName: string,
  language: string,
): Promise<FieldState | null> {
  const data = await authoringGql<{
    item?: {
      version?: number;
      revision?: { value?: string };
      target?: { value?: string } | null;
    } | null;
  }>(client, contextId, FIELD_STATE_QUERY, { itemId: formatGuid(itemId), language, fieldName });
  if (!data.item) return null;
  return {
    value: data.item.target?.value ?? "",
    revision: data.item.revision?.value || undefined,
    version: typeof data.item.version === "number" ? data.item.version : undefined,
  };
}

export interface PageFieldsResult {
  fields: FieldData[];
  /** How datasource content was located — shown in the UI for transparency. */
  datasourceSource: "layout" | "local-data-folder" | "none";
  datasourceCount: number;
}

/**
 * Fetches the page item's fields plus the fields of the datasource items its
 * renderings actually use. Sub-pages are never included.
 *
 * Falls back to the page's local `Data` folder when the layout cannot be parsed.
 */
export async function fetchPageFields(
  client: MarketplaceClient,
  contextId: string,
  page: { itemId: string; path: string; language: string; presentationDetails?: string },
): Promise<PageFieldsResult> {
  const { language } = page;
  const pageData = await authoringGql<{ item?: GqlItem | null }>(
    client,
    contextId,
    GET_PAGE_QUERY,
    {
      itemId: formatGuid(page.itemId),
      language,
    },
  );
  const pageItem = pageData.item;
  if (!pageItem) throw new Error("The current page could not be loaded from Sitecore.");

  const allPageFields = pageItem.fields?.nodes ?? [];
  const pageFields: FieldData[] = allPageFields.map((f) => ({
    id: f.fieldId ?? "",
    name: f.name ?? "",
    value: f.value ?? "",
  }));

  const renderingXml = allPageFields
    .filter((f) => /^__(final )?renderings$/i.test(f.name ?? ""))
    .map((f) => f.value ?? "");
  const refs = extractDatasourceRefs(page.presentationDetails, renderingXml, page.path);

  const seen = new Set<string>([formatGuid(pageItem.itemId ?? page.itemId)]);

  if (refs.length > 0) {
    const { query, variables } = buildDatasourcesQuery(refs);
    const data = await authoringGql<Record<string, GqlItem | null>>(client, contextId, query, {
      ...variables,
      language,
    });
    const dsFields: FieldData[] = [];
    let found = 0;
    refs.forEach((_, i) => {
      const item = data[`ds${i}`];
      if (!item) return;
      found++;
      dsFields.push(...collectItemFields(item, itemLabel(item), seen));
    });
    return {
      fields: [...pageFields, ...dsFields],
      datasourceSource: "layout",
      datasourceCount: found,
    };
  }

  // Fallback: local datasources under <page>/Data (never sibling or child pages)
  if (page.path) {
    try {
      const data = await authoringGql<{ item?: GqlItem | null }>(
        client,
        contextId,
        GET_LOCAL_DATA_QUERY,
        {
          path: `${page.path.replace(/\/$/, "")}/Data`,
          language,
        },
      );
      const children = data.item?.children?.nodes ?? [];
      if (children.length > 0) {
        const dsFields = children.flatMap((c) => collectItemFields(c, itemLabel(c), seen));
        return {
          fields: [...pageFields, ...dsFields],
          datasourceSource: "local-data-folder",
          datasourceCount: children.length,
        };
      }
    } catch {
      /* no Data folder — fine */
    }
  }

  return { fields: pageFields, datasourceSource: "none", datasourceCount: 0 };
}
