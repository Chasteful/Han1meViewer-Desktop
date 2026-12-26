import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { Spinner } from "@fluentui/react-components";
import {
  DismissRegular,
  Filter24Regular,
  Search24Regular,
} from "@fluentui/react-icons";
import { errorMessage, type OptionItem, type SearchParams, type SearchResult } from "../api";
import { useApp } from "../state";
import { EmptyState, ErrorPanel, InlineError, LoadingBlock, Pagination, VideoGrid } from "../components/ui";
import {
  isFreshSearch,
  peekSearchCache,
  prefetchSearchPage,
  readSearchCache,
  searchCacheKey,
  searchFromNetwork,
} from "../searchCache";

/** Small pause so the next-page prefetch does not compete with the first render and images. */
const NEXT_PAGE_PREFETCH_DELAY_MS = 800;

function parseFromQuery(sp: URLSearchParams): SearchParams {
  const rawPage = Number.parseInt(sp.get("page") ?? "1", 10);
  const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
  return {
    page,
    query: sp.get("q")?.trim() || undefined,
    genre: sp.get("genre") || undefined,
    sort: sp.get("sort") || undefined,
    broad: sp.get("broad") === "1",
    date: sp.get("date") || undefined,
    duration: sp.get("duration") || undefined,
    tags: sp.getAll("tag").filter(Boolean),
    brands: sp.getAll("brand").filter(Boolean),
  };
}

function toQueryString(p: SearchParams): string {
  const out = new URLSearchParams();
  if (p.query) out.set("q", p.query);
  if (p.genre) out.set("genre", p.genre);
  if (p.sort) out.set("sort", p.sort);
  if (p.broad) out.set("broad", "1");
  if (p.date) out.set("date", p.date);
  if (p.duration) out.set("duration", p.duration);
  for (const tag of p.tags) out.append("tag", tag);
  for (const brand of p.brands) out.append("brand", brand);
  if (p.page > 1) out.set("page", String(p.page));
  return out.toString();
}

function findTagLabel(groups: { group: string; items: OptionItem[] }[] | undefined, value: string): string {
  if (!groups) return value;
  for (const group of groups) {
    const hit = group.items.find((item) => item.value === value);
    if (hit) return hit.label;
  }
  return value;
}

function FilterSelect({
  label,
  value,
  items,
  onChange,
}: {
  label: string;
  value: string;
  items: OptionItem[] | undefined;
  onChange: (value: string) => void;
}) {
  return (
    <label className="filter-field">
      <span className="filter-field-label">{label}</span>
      <select className="select" value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">全部</option>
        {(items ?? [])
          .filter((item) => item.value !== "")
          .map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
      </select>
    </label>
  );
}

export default function SearchPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { options, settings } = useApp();
  const params = useMemo(() => parseFromQuery(searchParams), [searchParams]);
  // Canonical form: reordered/extra query parameters still map to the same cache entry.
  const paramsKey = useMemo(() => toQueryString(params), [params]);
  const cacheKey = searchCacheKey(settings.baseUrl, paramsKey);

  // Reading the cache while rendering avoids a frame of loading UI when the key changes to
  // a page that was already fetched (for example by the next-page prefetch below).
  const cachedEntry = readSearchCache(cacheKey);

  // `loaded` is tagged with the key it belongs to, so the previous query's results are
  // never shown under the new query's URL while that query is still loading.
  const [loaded, setLoaded] = useState<{ key: string; result: SearchResult } | null>(() =>
    cachedEntry ? { key: cacheKey, result: cachedEntry.result } : null,
  );
  // A stale cached entry is shown as-is and refreshed in the background (no loading dim).
  const [loading, setLoading] = useState(() => cachedEntry === undefined);
  const [refreshing, setRefreshing] = useState(
    () => cachedEntry !== undefined && !isFreshSearch(cachedEntry),
  );
  // Errors are tagged with the key they belong to so switching pages/filters never shows
  // an error from the previous query next to the new results.
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [keyword, setKeyword] = useState(params.query ?? "");
  const [showAdvanced, setShowAdvanced] = useState(params.tags.length > 0 || params.brands.length > 0);
  const requestSeq = useRef(0);
  const forceReload = useRef(false);
  const previousKey = useRef(paramsKey);

  const shown = cachedEntry
    ? cachedEntry.result
    : loaded && loaded.key === cacheKey
      ? loaded.result
      : null;
  const errorText = error && error.key === cacheKey ? error.message : null;

  useEffect(() => {
    setKeyword(params.query ?? "");
  }, [params.query]);

  useEffect(() => {
    const seq = ++requestSeq.current;
    const force = forceReload.current;
    forceReload.current = false;
    const cached = peekSearchCache(cacheKey);

    if (cached) {
      // Show what we have immediately; only revalidate when it is stale or a retry was asked for.
      setLoaded({ key: cacheKey, result: cached.result });
      setLoading(false);
      setError(null);
      if (isFreshSearch(cached) && !force) {
        setRefreshing(false);
        return;
      }
      setRefreshing(true);
    } else {
      setLoading(true);
      setRefreshing(false);
      setError(null);
    }

    searchFromNetwork(cacheKey, parseFromQuery(new URLSearchParams(paramsKey)))
      .then((res) => {
        if (seq !== requestSeq.current) return;
        setLoaded({ key: cacheKey, result: res });
        setError(null);
      })
      .catch((e: unknown) => {
        if (seq !== requestSeq.current) return;
        setError({ key: cacheKey, message: errorMessage(e) });
        // A failed background refresh keeps showing the stale results; a failed first load has none.
        if (!cached) setLoaded(null);
      })
      .finally(() => {
        if (seq !== requestSeq.current) return;
        setLoading(false);
        setRefreshing(false);
      });
  }, [cacheKey, paramsKey, reloadTick]);

  // Once a page of results is on screen, warm the next page so pagination is instant.
  // prefetchSearchPage dedupes against an already-running request for the same page.
  useEffect(() => {
    if (!shown || loading || refreshing) return;
    const nextPage = shown.page + 1;
    if (nextPage > shown.totalPages) return;
    const nextParams: SearchParams = { ...params, page: nextPage };
    const nextKey = searchCacheKey(settings.baseUrl, toQueryString(nextParams));
    const timer = window.setTimeout(() => {
      prefetchSearchPage(nextKey, nextParams);
    }, NEXT_PAGE_PREFETCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [shown, loading, refreshing, params, settings.baseUrl]);

  // Changing filters or the page brings the view back to the top of the page.
  useEffect(() => {
    if (previousKey.current !== paramsKey) {
      previousKey.current = paramsKey;
      document.getElementById("app-content")?.scrollTo({ top: 0 });
    }
  }, [paramsKey]);

  const retry = () => {
    forceReload.current = true;
    setReloadTick((n) => n + 1);
  };

  const commit = useCallback(
    (next: SearchParams, replace = true) => {
      setSearchParams(new URLSearchParams(toQueryString(next)), { replace });
    },
    [setSearchParams],
  );

  const patch = (change: Partial<SearchParams>) => {
    commit({ ...params, ...change, page: 1 });
  };

  const toggleTag = (value: string) => {
    const tags = params.tags.includes(value)
      ? params.tags.filter((tag) => tag !== value)
      : [...params.tags, value];
    patch({ tags });
  };

  const submitKeyword = (event: FormEvent) => {
    event.preventDefault();
    patch({ query: keyword.trim() || undefined });
  };

  const clearFilters = () => {
    commit({
      ...params,
      genre: undefined,
      sort: undefined,
      date: undefined,
      duration: undefined,
      tags: [],
      brands: [],
      broad: false,
      page: 1,
    });
  };

  const activeChips: { key: string; label: string; onRemove: () => void }[] = [];
  if (params.genre) {
    activeChips.push({
      key: "genre",
      label: `类型：${options?.genres.find((g) => g.value === params.genre)?.label ?? params.genre}`,
      onRemove: () => patch({ genre: undefined }),
    });
  }
  if (params.sort) {
    activeChips.push({
      key: "sort",
      label: `排序：${options?.sort.find((s) => s.value === params.sort)?.label ?? params.sort}`,
      onRemove: () => patch({ sort: undefined }),
    });
  }
  if (params.date) {
    activeChips.push({
      key: "date",
      label: `日期：${options?.dates.find((d) => d.value === params.date)?.label ?? params.date}`,
      onRemove: () => patch({ date: undefined }),
    });
  }
  if (params.duration) {
    activeChips.push({
      key: "duration",
      label: `时长：${options?.durations.find((d) => d.value === params.duration)?.label ?? params.duration}`,
      onRemove: () => patch({ duration: undefined }),
    });
  }
  for (const brand of params.brands) {
    activeChips.push({
      key: `brand:${brand}`,
      label: `品牌：${options?.brands.find((b) => b.value === brand)?.label ?? brand}`,
      onRemove: () => patch({ brands: params.brands.filter((b) => b !== brand) }),
    });
  }
  for (const tag of params.tags) {
    activeChips.push({
      key: `tag:${tag}`,
      label: `# ${findTagLabel(options?.tags, tag)}`,
      onRemove: () => toggleTag(tag),
    });
  }
  if (params.broad) {
    activeChips.push({
      key: "broad",
      label: "模糊搜索：开",
      onRemove: () => patch({ broad: false }),
    });
  }
  const activeFilterCount =
    (params.genre ? 1 : 0) +
    (params.sort ? 1 : 0) +
    (params.date ? 1 : 0) +
    (params.duration ? 1 : 0) +
    params.brands.length +
    params.tags.length +
    (params.broad ? 1 : 0);

  const pageCount = Math.max(shown?.totalPages ?? 1, 1);

  return (
    <div className="page search-page">
      <div className="search-intro">
        <h1 className="page-title">分类搜索</h1>
        <p className="page-subtitle">按关键词、类型、标签与品牌探索影片</p>
      </div>

      <form className="search-form" role="search" onSubmit={submitKeyword}>
        <Search24Regular className="search-form-icon" />
        <input
          className="search-form-input"
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          placeholder="输入影片名称、关键词…"
          aria-label="搜索关键词"
          spellCheck={false}
        />
        <button type="submit" className="btn btn-primary">
          搜索
        </button>
      </form>

      <div className="filter-card">
        <div className="filter-row">
          <FilterSelect
            label="类型"
            value={params.genre ?? ""}
            items={options?.genres}
            onChange={(value) => patch({ genre: value || undefined })}
          />
          <FilterSelect
            label="排序"
            value={params.sort ?? ""}
            items={options?.sort}
            onChange={(value) => patch({ sort: value || undefined })}
          />
          <FilterSelect
            label="发行日期"
            value={params.date ?? ""}
            items={options?.dates}
            onChange={(value) => patch({ date: value || undefined })}
          />
          <FilterSelect
            label="时长"
            value={params.duration ?? ""}
            items={options?.durations}
            onChange={(value) => patch({ duration: value || undefined })}
          />
          <label className="check-field">
            <input
              type="checkbox"
              checked={params.broad}
              onChange={(event) => patch({ broad: event.target.checked })}
            />
            <span>模糊搜索</span>
          </label>
          <button
            type="button"
            className={`btn btn-secondary filter-toggle${showAdvanced ? " is-open" : ""}`}
            aria-expanded={showAdvanced}
            onClick={() => setShowAdvanced((v) => !v)}
          >
            <Filter24Regular /> 高级筛选
            {activeFilterCount > 0 ? <span className="count-badge">{activeFilterCount}</span> : null}
          </button>
        </div>

        {activeChips.length > 0 ? (
          <div className="active-filters">
            <span className="active-filters-label">已选筛选</span>
            {activeChips.map((chip) => (
              <span className="active-chip" key={chip.key}>
                {chip.label}
                <button
                  type="button"
                  className="active-chip-remove"
                  aria-label={`移除筛选 ${chip.label}`}
                  onClick={chip.onRemove}
                >
                  <DismissRegular />
                </button>
              </span>
            ))}
            <button type="button" className="link-button" onClick={clearFilters}>
              清除全部筛选
            </button>
          </div>
        ) : null}

        {showAdvanced ? (
          <div className="advanced-panel">
            {options && options.brands.some((b) => b.value !== "") ? (
              <div className="chip-group">
                <div className="chip-group-title">品牌</div>
                <div className="chip-wrap">
                  {options.brands
                    .filter((brand) => brand.value !== "")
                    .map((brand) => (
                      <button
                        type="button"
                        key={brand.value}
                        className={`chip${params.brands.includes(brand.value) ? " is-selected" : ""}`}
                        aria-pressed={params.brands.includes(brand.value)}
                        onClick={() =>
                          patch({
                            brands: params.brands.includes(brand.value) ? [] : [brand.value],
                          })
                        }
                      >
                        {brand.label}
                      </button>
                    ))}
                </div>
              </div>
            ) : null}
            {(options?.tags ?? []).map((group) => (
              <div className="chip-group" key={group.group}>
                <div className="chip-group-title">{group.group}</div>
                <div className="chip-wrap">
                  {group.items
                    .filter((item) => item.value !== "")
                    .map((item) => (
                      <button
                        type="button"
                        key={item.value}
                        className={`chip${params.tags.includes(item.value) ? " is-selected" : ""}`}
                        aria-pressed={params.tags.includes(item.value)}
                        onClick={() => toggleTag(item.value)}
                      >
                        {item.label}
                      </button>
                    ))}
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      <div className="results-head">
        <div className="results-title">
          搜索结果
          {shown ? (
            <span className="results-page">
              第 {shown.page} / {pageCount} 页
            </span>
          ) : null}
        </div>
        {(loading || refreshing) && shown ? <Spinner size="extra-tiny" label="正在更新…" /> : null}
      </div>

      {shown ? (
        <>
          {errorText ? (
            <div className="results-stale-error">
              <InlineError message={`刷新失败：${errorText}`} />
              <button type="button" className="link-button" onClick={retry}>
                重试
              </button>
            </div>
          ) : null}
          {shown.items.length === 0 ? (
            <EmptyState
              icon={<Search24Regular />}
              title="没有找到相关影片"
              description="换一个关键词，或减少筛选条件再试试。"
              action={
                activeFilterCount > 0 ? (
                  <button type="button" className="btn btn-secondary" onClick={clearFilters}>
                    清除全部筛选
                  </button>
                ) : undefined
              }
            />
          ) : (
            <div className={`results${loading ? " is-refreshing" : ""}`}>
              <VideoGrid items={shown.items} />
              <Pagination
                page={shown.page}
                totalPages={shown.totalPages}
                onChange={(page) => commit({ ...params, page })}
              />
            </div>
          )}
        </>
      ) : errorText ? (
        <ErrorPanel message={errorText} onRetry={retry} />
      ) : (
        <LoadingBlock label="正在搜索…" />
      )}
    </div>
  );
}
