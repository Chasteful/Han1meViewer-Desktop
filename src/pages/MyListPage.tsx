import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Spinner } from "@fluentui/react-components";
import {
  ArrowClockwise24Regular,
  DismissRegular,
  Heart24Regular,
  History24Regular,
  List24Regular,
  Person24Regular,
} from "@fluentui/react-icons";
import {
  api,
  errorCode,
  errorMessage,
  type HanimeInfo,
  type MyListResult,
} from "../api";
import { useApp } from "../state";
import { Cover, EmptyState, ErrorPanel, LoadingBlock, PageHeader, Pagination, VideoGrid } from "../components/ui";

type Tab = "site" | "online";

const SORT_OPTIONS = [
  { value: "latest", label: "最近观看" },
  { value: "popular", label: "最多观看" },
  { value: "oldest", label: "最早观看" },
];

export default function MyListPage({ kind }: { kind: "likes" | "saves" }) {
  const { session, setLoginDialogOpen, showToast } = useApp();
  const title = kind === "likes" ? "我的收藏" : "稍后观看";
  const subtitle =
    kind === "likes"
      ? "你在 Hanime1 站点收藏的全部影片。"
      : "你在 Hanime1 站点标记为「稍后观看」的影片。";

  const [tab, setTab] = useState<Tab>("site");
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState("latest");
  const [reloadTick, setReloadTick] = useState(0);

  const [result, setResult] = useState<MyListResult | null>(null);
  const [online, setOnline] = useState<MyListResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [authNeeded, setAuthNeeded] = useState(false);
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [removedCodes, setRemovedCodes] = useState<string[]>([]);

  // Reset pagination when the list kind or tab changes.
  useEffect(() => {
    setPage(1);
  }, [kind, tab]);

  // If the account changes (login / logout), start over from the first page.
  useEffect(() => {
    setPage(1);
    setResult(null);
    setOnline(null);
    setRemovedCodes([]);
  }, [session.loggedIn, session.userId]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setAuthNeeded(false);

    (async () => {
      try {
        if (tab === "site") {
          const data = await api.getMyList(kind, page);
          if (cancelled) return;
          setResult(data);
        } else {
          const data = await api.getOnlineHistory(sort, page);
          if (cancelled) return;
          setOnline(data);
        }
      } catch (e) {
        if (cancelled) return;
        const code = errorCode(e);
        setAuthNeeded(code === "auth");
        setError(errorMessage(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [kind, tab, page, sort, reloadTick, session.loggedIn, session.userId]);

  const current = tab === "site" ? result : online;

  const removeOnlineEntry = async (item: HanimeInfo) => {
    const token = online?.csrfToken ?? "";
    if (!token) {
      showToast("未获取到登录凭证，请重新登录后重试。", "error");
      return;
    }
    if (busyCode) return;
    setBusyCode(item.videoCode);
    try {
      await api.deleteOnlineHistory(item.videoCode, token);
      setRemovedCodes((codes) => [...codes, item.videoCode]);
      showToast("已删除该观看记录", "success");
    } catch (e) {
      showToast(errorMessage(e), "error");
    } finally {
      setBusyCode(null);
    }
  };

  const onlineItems = (online?.items ?? []).filter((item) => !removedCodes.includes(item.videoCode));

  return (
    <div className="page mylist-page">
      <PageHeader
        title={title}
        subtitle={subtitle}
        actions={
          <Link to="/search" className="btn btn-secondary btn-sm">
            发现更多影片
          </Link>
        }
      />

      <div className="mylist-toolbar">
        <div className="segmented" role="tablist" aria-label="列表类型">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "site"}
            className={`segmented-btn${tab === "site" ? " is-active" : ""}`}
            onClick={() => setTab("site")}
          >
            {kind === "likes" ? <Heart24Regular /> : <History24Regular />}
            {title}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "online"}
            className={`segmented-btn${tab === "online" ? " is-active" : ""}`}
            onClick={() => setTab("online")}
          >
            <History24Regular />
            在线观看记录
          </button>
        </div>

        <div className="mylist-toolbar-actions">
          {tab === "online" ? (
            <label className="inline-field">
              <span className="inline-field-label">排序</span>
              <select
                className="select select-sm"
                value={sort}
                onChange={(event) => {
                  setPage(1);
                  setSort(event.target.value);
                }}
              >
                {SORT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <div className="mylist-toolbar-links">
            <Link
              to="/favorites"
              className={`mylist-toolbar-link${kind === "likes" ? " is-active" : ""}`}
            >
              <Heart24Regular /> 我的收藏
            </Link>
            <Link to="/playlists" className="mylist-toolbar-link">
              <List24Regular /> 播放列表
            </Link>
          </div>
        </div>
      </div>

      {authNeeded && !session.loggedIn ? (
        <EmptyState
          icon={<Person24Regular />}
          title="需要登录"
          description="登录 Hanime1 账号后即可查看这份列表。"
          action={
            <button type="button" className="btn btn-primary" onClick={() => setLoginDialogOpen(true)}>
              登录 / 注册
            </button>
          }
        />
      ) : error ? (
        <ErrorPanel message={error} onRetry={() => setReloadTick((n) => n + 1)} />
      ) : loading && !current ? (
        <LoadingBlock label={tab === "site" ? "正在加载列表…" : "正在加载在线观看记录…"} />
      ) : tab === "site" ? (
        result && result.items.length > 0 ? (
          <>
            {result.description ? <p className="mylist-description">{result.description}</p> : null}
            <div className={`results${loading ? " is-refreshing" : ""}`}>
              <VideoGrid items={result.items} />
            </div>
            <Pagination page={page} totalPages={Math.max(1, result.maxPage)} onChange={setPage} />
            {loading ? (
              <div className="refreshing-hint">
                <Spinner size="extra-tiny" /> 正在刷新…
              </div>
            ) : null}
          </>
        ) : (
          <EmptyState
            icon={kind === "likes" ? <Heart24Regular /> : <History24Regular />}
            title={kind === "likes" ? "还没有收藏任何影片" : "稍后观看列表还是空的"}
            description={
              kind === "likes"
                ? "在影片页面点击「收藏」，喜欢的影片就会出现在这里。"
                : "在影片页面点击「稍后观看」，把想看的影片先存起来。"
            }
            action={
              <Link to="/search" className="btn btn-primary">
                去发现影片
              </Link>
            }
          />
        )
      ) : online && onlineItems.length > 0 ? (
        <>
          <div className={`results${loading ? " is-refreshing" : ""}`}>
            <div className="online-list">
              {onlineItems.map((item) => (
                <div key={item.videoCode} className="online-row">
                  <Link
                    to={`/video/${encodeURIComponent(item.videoCode)}`}
                    className="online-cover"
                    title={item.title}
                  >
                    <Cover src={item.coverUrl} alt={item.title} />
                    {item.duration ? <span className="duration-badge">{item.duration}</span> : null}
                  </Link>
                  <div className="online-body">
                    <Link to={`/video/${encodeURIComponent(item.videoCode)}`} className="online-title">
                      {item.title}
                    </Link>
                    <div className="online-meta">
                      {item.currentArtist ? <span>{item.currentArtist}</span> : null}
                      {item.uploadTime ? <span>{item.uploadTime}</span> : null}
                      {item.views ? <span>{item.views} 次观看</span> : null}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="icon-button online-remove"
                    title="删除这条观看记录"
                    aria-label={`删除 ${item.title} 的观看记录`}
                    disabled={busyCode === item.videoCode}
                    onClick={() => void removeOnlineEntry(item)}
                  >
                    {busyCode === item.videoCode ? <Spinner size="extra-tiny" /> : <DismissRegular />}
                  </button>
                </div>
              ))}
            </div>
          </div>
          <Pagination page={page} totalPages={Math.max(1, online.maxPage)} onChange={setPage} />
        </>
      ) : (
        <EmptyState
          icon={<History24Regular />}
          title="还没有在线观看记录"
          description="你在站点上观看过的影片会显示在这里。"
          action={
            session.loggedIn ? (
              <button type="button" className="btn btn-secondary" onClick={() => setReloadTick((n) => n + 1)}>
                <ArrowClockwise24Regular /> 刷新
              </button>
            ) : (
              <button type="button" className="btn btn-primary" onClick={() => setLoginDialogOpen(true)}>
                登录 / 注册
              </button>
            )
          }
        />
      )}
    </div>
  );
}
