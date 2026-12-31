import { useEffect, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { Spinner } from "@fluentui/react-components";
import { ArrowLeft24Regular, DismissRegular, List24Regular, Person24Regular } from "@fluentui/react-icons";
import { api, errorCode, errorMessage, type HanimeInfo, type MyListResult } from "../api";
import { useApp } from "../state";
import { EmptyState, ErrorPanel, LoadingBlock, PageHeader, Pagination, VideoGrid } from "../components/ui";

export default function PlaylistDetailPage() {
  const { code = "" } = useParams();
  const location = useLocation();
  const { session, setLoginDialogOpen, showToast } = useApp();
  const stateTitle = (location.state as { title?: string } | null)?.title;

  const [page, setPage] = useState(1);
  const [reloadTick, setReloadTick] = useState(0);
  const [data, setData] = useState<MyListResult | null>(null);
  const [loading, setLoading] = useState(session.loggedIn);
  const [error, setError] = useState<string | null>(null);
  const [authNeeded, setAuthNeeded] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [removedIds, setRemovedIds] = useState<string[]>([]);

  useEffect(() => {
    setPage(1);
    setData(null);
    setRemovedIds([]);
    setError(null);
  }, [code]);

  useEffect(() => {
    setPage(1);
    setData(null);
    setRemovedIds([]);
  }, [session.loggedIn, session.userId]);

  useEffect(() => {
    let cancelled = false;
    if (!session.loggedIn) {
      setData(null);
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
        const fresh = await api.getPlaylist(code, page);
        if (cancelled) return;
        setData(fresh);
      } catch (e) {
        if (cancelled) return;
        setAuthNeeded(errorCode(e) === "auth");
        setError(errorMessage(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code, page, reloadTick, session.loggedIn, session.userId]);

  const items = (data?.items ?? []).filter(
    (item) => !item.playlistItemId || !removedIds.includes(item.playlistItemId),
  );

  const removeItem = async (item: HanimeInfo) => {
    if (removingId) return;
    if (!item.playlistItemId) {
      showToast("无法移除：该列表项缺少 ID。", "error");
      return;
    }
    const token = data?.csrfToken ?? "";
    if (!token) {
      showToast("未获取到登录凭证，请重新登录后重试。", "error");
      return;
    }
    setRemovingId(item.playlistItemId);
    try {
      await api.deletePlaylistItem(item.playlistItemId, token);
      setRemovedIds((ids) => [...ids, item.playlistItemId as string]);
      showToast("已从播放列表移除", "success");
    } catch (e) {
      showToast(errorMessage(e), "error");
    } finally {
      setRemovingId(null);
    }
  };

  const title = stateTitle || "播放列表";

  return (
    <div className="page playlist-detail-page">
      <PageHeader
        title={title}
        subtitle={data?.description || "播放列表中的全部影片。"}
        actions={
          <Link to="/playlists" className="btn btn-secondary btn-sm">
            <ArrowLeft24Regular /> 返回播放列表
          </Link>
        }
      />

      {!session.loggedIn || authNeeded ? (
        <EmptyState
          title={session.loggedIn ? "登录状态已过期" : "需要登录"}
          description={
            session.loggedIn
              ? error || "登录状态已过期，请重新登录后查看这个播放列表。"
              : "登录 Hanime1 账号后即可查看这个播放列表。"
          }
          action={
            <button type="button" className="btn btn-primary" onClick={() => setLoginDialogOpen(true)}>
              {session.loggedIn ? "重新登录" : "登录 / 注册"}
            </button>
          }
        />
      ) : error ? (
        <ErrorPanel message={error} onRetry={() => setReloadTick((n) => n + 1)} />
      ) : loading && !data ? (
        <LoadingBlock label="正在加载播放列表…" />
      ) : data && items.length > 0 ? (
        <>
          <div className={`results${loading ? " is-refreshing" : ""}`}>
            <VideoGrid
              items={items}
              footer={(item) => (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm playlist-remove-btn"
                  disabled={!item.playlistItemId || removingId === item.playlistItemId}
                  onClick={() => void removeItem(item)}
                  title={item.playlistItemId ? "从播放列表移除" : "该列表项不支持移除"}
                >
                  {removingId === item.playlistItemId ? <Spinner size="extra-tiny" /> : <DismissRegular />}
                  移除
                </button>
              )}
            />
          </div>
          <Pagination page={page} totalPages={Math.max(1, data.maxPage)} onChange={setPage} />
        </>
      ) : (
        <EmptyState
          icon={<List24Regular />}
          title="这个播放列表还是空的"
          description="在影片页面点击「加入播放列表」，把喜欢的影片放进这个列表。"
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
