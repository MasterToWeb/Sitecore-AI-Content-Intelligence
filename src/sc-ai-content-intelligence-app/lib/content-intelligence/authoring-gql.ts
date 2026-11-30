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
