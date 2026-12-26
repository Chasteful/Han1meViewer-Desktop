import { api, type SearchParams, type SearchResult } from "./api";

/**
 * In-memory stale-while-revalidate cache for search results.
 *
 * A search round-trip is dominated by the upstream site's latency (≈1.5s), and
 * `SearchPage` unmounts as soon as the user opens a video, so its component state —
 * and the results the user just waited for — would otherwise be thrown away.
 * Keeping the last few result pages at module scope makes coming back, revisiting a
 * filter combination and paginating through already-seen pages instant: cached data is
 * shown synchronously, then refreshed in the background once it is older than FRESH_MS.
 */

/** Cached data younger than this is used as-is, without any network request. */
const FRESH_MS = 60_000;

/** Upper bound on cached pages; least-recently-used entries are evicted first. */
const MAX_ENTRIES = 24;

export interface SearchCacheEntry {
  result: SearchResult;
  fetchedAt: number;
}

const entries = new Map<string, SearchCacheEntry>();
const inflight = new Map<string, Promise<SearchResult>>();

/** Cache keys are namespaced by the configured site so a base-URL switch cannot mix results. */
export function searchCacheKey(baseUrl: string, query: string): string {
  return `${baseUrl}\n${query}`;
}

/** Read without touching recency — safe to call while rendering. */
export function readSearchCache(key: string): SearchCacheEntry | undefined {
  return entries.get(key);
}

/** Read and mark as most recently used (call from effects and event handlers). */
export function peekSearchCache(key: string): SearchCacheEntry | undefined {
  const entry = entries.get(key);
  if (!entry) return undefined;
  entries.delete(key);
  entries.set(key, entry);
  return entry;
}

export function isFreshSearch(entry: SearchCacheEntry): boolean {
  return Date.now() - entry.fetchedAt < FRESH_MS;
}

function remember(key: string, result: SearchResult): void {
  entries.delete(key);
  entries.set(key, { result, fetchedAt: Date.now() });
  while (entries.size > MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    entries.delete(oldest);
  }
}

/**
 * Fetch through a shared in-flight map: the page and a prefetch for the same key
 * (or two quick navigation attempts) share a single IPC call. Successful responses
 * are written to the cache.
 */
export function searchFromNetwork(key: string, params: SearchParams): Promise<SearchResult> {
  const pending = inflight.get(key);
  if (pending) return pending;
  const request = api
    .search(params)
    .then((result) => {
      remember(key, result);
      return result;
    })
    .finally(() => {
      if (inflight.get(key) === request) inflight.delete(key);
    });
  inflight.set(key, request);
  return request;
}

/**
 * Warm the cache for a page the user is likely to open next. Skips work when the
 * entry is still fresh or a request for it is already running; failures are silent
 * because opening the page through the normal path will surface the real error.
 */
export function prefetchSearchPage(key: string, params: SearchParams): void {
  const cached = entries.get(key);
  if (cached && isFreshSearch(cached)) return;
  if (inflight.has(key)) return;
  void searchFromNetwork(key, params).catch(() => {
    /* best-effort prefetch */
  });
}
