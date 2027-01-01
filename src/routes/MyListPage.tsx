import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Heart24Regular, History24Regular } from "@fluentui/react-icons";
import {
  api,
  errorCode,
  errorMessage,
  type MyListResult,
} from "../api";
import { useApp } from "../state";
import { EmptyState, ErrorPanel, LoadingBlock, PageHeader, Pagination, VideoGrid } from "../components/ui";

export default function MyListPage({ kind }: { kind: "likes" | "saves" }) {
  const { session, setLoginDialogOpen } = useApp();
  const title = kind === "likes" ? "我的收藏" : "稍后观看";
  const subtitle =
    kind === "likes"
      ? "你在 Hanime1 站点收藏的全部影片。"
      : "你在 Hanime1 站点标记为「稍后观看」的影片。";

  const [page, setPage] = useState(1);
  const [reloadTick, setReloadTick] = useState(0);

  const [result, setResult] = useState<MyListResult | null>(null);
  const [loading, setLoading] = useState(session.loggedIn);
  const [error, setError] = useState<string | null>(null);
  const [authNeeded, setAuthNeeded] = useState(false);

  // Reset pagination when the list kind or account changes.
  useEffect(() => {
    setPage(1);
    setResult(null);
  }, [kind]);

  useEffect(() => {
    setPage(1);
    setResult(null);
  }, [session.loggedIn, session.userId]);

  useEffect(() => {
    let cancelled = false;
    if (!session.loggedIn) {
      setResult(null);
      setLoading(false);
      setError(null);
      setAuthNeeded(false);
      return;
    }
    setLoading(true);
    setError(null);
    setAuthNeeded(false);

    (async () => {
      try {
        const data = await api.getMyList(kind, page);
        if (cancelled) return;
        setResult(data);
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
  }, [kind, page, reloadTick, session.loggedIn, session.userId]);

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

      {!session.loggedIn || authNeeded ? (
        <EmptyState
          title={session.loggedIn ? "登录状态已过期" : "需要登录"}
          description={
            session.loggedIn
              ? error || "登录状态已过期，请重新登录后查看这份列表。"
              : "登录 Hanime1 账号后即可查看这份列表。"
          }
          action={
            <button type="button" className="btn btn-primary" onClick={() => setLoginDialogOpen(true)}>
              {session.loggedIn ? "重新登录" : "登录 / 注册"}
            </button>
          }
        />
      ) : error ? (
        <ErrorPanel message={error} onRetry={() => setReloadTick((n) => n + 1)} />
      ) : loading && !result ? (
        <LoadingBlock label="正在加载列表…" />
      ) : result && result.items.length > 0 ? (
        <>
          {result.description ? <p className="mylist-description">{result.description}</p> : null}
          <VideoGrid items={result.items} />
          <Pagination page={page} totalPages={Math.max(1, result.maxPage)} onChange={setPage} />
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
      )}
    </div>
  );
}
