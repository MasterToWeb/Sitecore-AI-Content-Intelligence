"use client";

import type { useMarketplaceClient } from "@/components/providers/marketplace";

export type MarketplaceClient = ReturnType<typeof useMarketplaceClient>;

export class AuthoringGqlError extends Error {
  constructor(
    message: string,
    readonly gqlErrors: Array<{ message?: string }> = [],
  ) {
    super(message);
    this.name = "AuthoringGqlError";
  }
}

type GqlEnvelope<T> = { data?: T | null; errors?: Array<{ message?: string }> };

/**
 * Runs a query/mutation against the XM Cloud Authoring GraphQL API through the
 * Marketplace SDK and unwraps the SDK → RequestResult → GraphQL double envelope.
 *
 * Throws AuthoringGqlError on transport failures and on GraphQL `errors`, so callers
 * can distinguish "item not found" (data with a null item) from "request failed".
 */
export async function authoringGql<T>(
  client: MarketplaceClient,
  contextId: string,
  query: string,
  variables: Record<string, unknown>,
): Promise<T> {
  let result: unknown;
  try {
    result = await client.mutate("xmc.authoring.graphql", {
      params: {
        body: { query, variables },
        query: { sitecoreContextId: contextId },
      },
    });
  } catch (err) {
    throw new AuthoringGqlError(
      `Sitecore request failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const envelope = (result as { data?: GqlEnvelope<T> } | undefined)?.data;
  if (envelope?.errors?.length) {
    throw new AuthoringGqlError(
      `Sitecore GraphQL error: ${envelope.errors.map((e) => e.message ?? "unknown").join("; ")}`,
      envelope.errors,
    );
  }
  if (!envelope?.data) {
    throw new AuthoringGqlError("Sitecore returned an empty GraphQL response.");
  }
  return envelope.data;
}

// ─── Item helpers ─────────────────────────────────────────────────────────────

export type FieldValue = { name: string; value: string };

/**
 * Builds a `fields: [...]` input block where each value is a numbered variable
 * ($f0, $f1, …) so arbitrary content never needs escaping. Field names are inlined
 * as JSON string literals; callers only pass known field names.
 */
function fieldsInput(fields: FieldValue[]): {
  decls: string;
  block: string;
  variables: Record<string, string>;
} {
  const variables: Record<string, string> = {};
  fields.forEach((f, i) => {
    variables[`f${i}`] = f.value;
  });
  return {
    decls: fields.map((_, i) => `, $f${i}: String!`).join(""),
    block: fields.length
      ? `fields: [${fields.map((f, i) => `{ name: ${JSON.stringify(f.name)}, value: $f${i} }`).join(", ")}]`
      : "",
    variables,
  };
}

/** Creates an item and returns its ID. Throws if Sitecore does not return one. */
export async function createItem(
  client: MarketplaceClient,
  contextId: string,
  input: {
    name: string;
    templateId: string;
    parentId: string;
    language: string;
    fields?: FieldValue[];
  },
): Promise<string> {
  const f = fieldsInput(input.fields ?? []);
  const query = `
    mutation CreateItem($name: String!, $templateId: ID!, $parent: ID!, $language: String!${f.decls}) {
      createItem(input: { name: $name, templateId: $templateId, parent: $parent, language: $language ${f.block} }) {
        item { itemId }
      }
    }`;
  const data = await authoringGql<{ createItem?: { item?: { itemId?: string } } }>(
    client,
    contextId,
    query,
    {
      name: input.name,
      templateId: input.templateId,
      parent: input.parentId,
      language: input.language,
      ...f.variables,
    },
  );
  const id = data.createItem?.item?.itemId;
  if (!id)
    throw new AuthoringGqlError(`Sitecore did not return an ID for new item "${input.name}".`);
  return id;
}

/** Updates field values on an existing item. Throws on failure. */
export async function updateItemFields(
  client: MarketplaceClient,
  contextId: string,
  itemId: string,
  language: string,
  fields: FieldValue[],
): Promise<void> {
  if (fields.length === 0) return;
  const f = fieldsInput(fields);
  const query = `
    mutation UpdateItem($itemId: ID!, $language: String!${f.decls}) {
      updateItem(input: { itemId: $itemId, language: $language ${f.block} }) {
        item { itemId }
      }
    }`;
  const data = await authoringGql<{ updateItem?: { item?: { itemId?: string } } }>(
    client,
    contextId,
    query,
    { itemId, language, ...f.variables },
  );
  if (!data.updateItem?.item?.itemId) {
    throw new AuthoringGqlError("Sitecore did not confirm the item update.");
  }
}

const ITEM_BY_PATH_QUERY = `
  query ItemByPath($path: String!, $language: String!) {
    item(where: { path: $path, language: $language }) {
      itemId
      children { nodes { itemId name } }
    }
  }
`;

/** Looks up an item by path. Returns null when it does not exist. */
export async function getItemByPath(
  client: MarketplaceClient,
  contextId: string,
  path: string,
  language: string,
): Promise<{ itemId: string; children: Array<{ itemId: string; name: string }> } | null> {
  const data = await authoringGql<{
    item?: {
      itemId?: string;
      children?: { nodes?: Array<{ itemId?: string; name?: string }> };
    } | null;
  }>(client, contextId, ITEM_BY_PATH_QUERY, { path, language });
  if (!data.item?.itemId) return null;
  return {
    itemId: data.item.itemId,
    children: (data.item.children?.nodes ?? [])
      .filter((c): c is { itemId: string; name: string } => !!c.itemId && !!c.name)
      .map((c) => ({ itemId: c.itemId, name: c.name })),
  };
}
