import { NextResponse } from "next/server";
import { getServerAIConfig } from "@/lib/server/env";
import { checkSameOrigin } from "@/lib/server/request-guard";

/**
 * GET /api/content-intelligence/config
 * Returns non-secret server capabilities so the client knows whether it needs
 * (and is allowed) to read a Sitecore-stored API key at all.
 */
export async function GET(request: Request) {
  const blocked = checkSameOrigin(request);
  if (blocked) return blocked;
  return NextResponse.json(getServerAIConfig(), {
    headers: { "Cache-Control": "no-store" },
  });
}
