import { createHash } from "node:crypto";

/**
 * Small in-memory TTL cache for AI analysis results, so that re-analysing an
 * unchanged page (same content, settings and model) doesn't call the provider again.
 *
 * The key is a hash of the exact prompt + vendor + model, so a hit can only happen for
 * identical input. The cache is per server instance (best-effort on serverless).
 * Set ANALYSIS_CACHE_TTL_SECONDS=0 to disable it.
 */

const MAX_ENTRIES = 200;
const store = new Map<string, { value: unknown; expiresAt: number }>();

function ttlMs(): number {
  const v = Number(process.env.ANALYSIS_CACHE_TTL_SECONDS ?? "600");
  return Number.isFinite(v) && v > 0 ? v * 1000 : 0;
}

export function cacheKey(...parts: string[]): string {
  const h = createHash("sha256");
  for (const p of parts) h.update(p).update("\u0000");
  return h.digest("hex");
}

export function cacheGet<T>(key: string): T | undefined {
  const entry = store.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    store.delete(key);
    return undefined;
  }
  // Refresh recency (Map preserves insertion order → oldest first)
  store.delete(key);
  store.set(key, entry);
  return entry.value as T;
}

export function cacheSet(key: string, value: unknown): void {
  const ttl = ttlMs();
  if (ttl === 0) return;
  store.set(key, { value, expiresAt: Date.now() + ttl });
  while (store.size > MAX_ENTRIES) {
    const oldest = store.keys().next().value;
    if (oldest === undefined) break;
    store.delete(oldest);
  }
}

/** Test helper. */
export function cacheClear(): void {
  store.clear();
}
