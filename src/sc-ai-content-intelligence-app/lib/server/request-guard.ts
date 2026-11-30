import { NextResponse } from "next/server";

/**
 * Lightweight abuse protection for the app's API routes.
 *
 * NOTE: these checks stop cross-site browser abuse and casual scripting, but a
 * determined caller can spoof headers. Real caller authentication requires the
 * Sitecore Marketplace custom-auth flow (verifying a Sitecore-issued token
 * server-side). Until that is configured, keep RATE_LIMIT_PER_MINUTE conservative.
 */

const DEFAULT_MAX_BODY_BYTES = 200_000;

/** Rejects requests that did not originate from this app's own pages. */
export function checkSameOrigin(request: Request): NextResponse | null {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin") {
    return NextResponse.json({ error: "Cross-site requests are not allowed" }, { status: 403 });
  }

  const origin = request.headers.get("origin");
  if (origin) {
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
    let originHost: string | null = null;
    try {
      originHost = new URL(origin).host;
    } catch {
      /* malformed origin */
    }
    if (!host || originHost !== host) {
      return NextResponse.json({ error: "Origin not allowed" }, { status: 403 });
    }
  }
  return null;
}

// ─── In-memory fixed-window rate limiter ──────────────────────────────────────
// Per server instance only. On serverless hosts with many instances, put a shared
// limiter (e.g. Upstash / Vercel KV / API gateway) in front for strict limits.

const buckets = new Map<string, { count: number; resetAt: number }>();
const WINDOW_MS = 60_000;

function clientKey(request: Request): string {
  const fwd = request.headers.get("x-forwarded-for");
  return fwd?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
}

export function checkRateLimit(request: Request, scope: string): NextResponse | null {
  const limit = Number(process.env.RATE_LIMIT_PER_MINUTE ?? "20");
  if (!Number.isFinite(limit) || limit <= 0) return null;

  const now = Date.now();
  const key = `${scope}:${clientKey(request)}`;
  const bucket = buckets.get(key);

  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + WINDOW_MS });
    if (buckets.size > 10_000) {
      for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
    }
    return null;
  }

  bucket.count++;
  if (bucket.count > limit) {
    const retryAfter = Math.ceil((bucket.resetAt - now) / 1000);
    return NextResponse.json(
      { error: "Too many requests — please wait a moment and try again." },
      { status: 429, headers: { "Retry-After": String(retryAfter) } },
    );
  }
  return null;
}

/** Reads the body as JSON, enforcing a maximum size. */
export async function readJsonBody<T>(
  request: Request,
  maxBytes = DEFAULT_MAX_BODY_BYTES,
): Promise<{ ok: true; body: T } | { ok: false; response: NextResponse }> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > maxBytes) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Request body too large" }, { status: 413 }),
    };
  }
  const text = await request.text();
  if (text.length > maxBytes) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Request body too large" }, { status: 413 }),
    };
  }
  try {
    return { ok: true, body: JSON.parse(text) as T };
  } catch {
    return {
      ok: false,
      response: NextResponse.json({ error: "Invalid request body" }, { status: 400 }),
    };
  }
}
