import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Spinner,
} from "@fluentui/react-components";
import { Add24Regular, List24Regular, Person24Regular, Video24Regular } from "@fluentui/react-icons";
import { api, errorCode, errorMessage, type PlaylistsResult } from "../api";
import { useApp } from "../state";
import { Cover, EmptyState, ErrorPanel, LoadingBlock, PageHeader, Pagination } from "../components/ui";

export default function PlaylistsPage() {
  const { session, setLoginDialogOpen, showToast } = useApp();
  const [page, setPage] = useState(1);
  const [reloadTick, setReloadTick] = useState(0);
  const [data, setData] = useState<PlaylistsResult | null>(null);
  const [loading, setLoading] = useState(session.loggedIn);
  const [error, setError] = useState<string | null>(null);
  const [authNeeded, setAuthNeeded] = useState(false);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  useEffect(() => {
    setPage(1);
    setData(null);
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
        const fresh = await api.getPlaylists(page);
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
  }, [page, reloadTick, session.loggedIn, session.userId]);

  const openCreateDialog = () => {
    if (!session.loggedIn) {
      setLoginDialogOpen(true);
      return;
    }
    setNewTitle("");
    setNewDescription("");
    setCreateError(null);
    setDialogOpen(true);
  };

  const createPlaylist = async () => {
    if (creating) return;
    const title = newTitle.trim();
    if (!title) {
      setCreateError("请填写播放列表名称。");
      return;
    }
    const token = data?.csrfToken ?? "";
    if (!token) {
      setCreateError("未获取到登录凭证，请重新登录后重试。");
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      // Empty video id → the site creates an empty playlist (same as the reference app).
      await api.createPlaylist({
        videoCode: "",
        title,
        description: newDescription.trim(),
        csrfToken: token,
      });
      showToast(`已创建播放列表「${title}」`, "success");
      setDialogOpen(false);
      setPage(1);
      setReloadTick((n) => n + 1);
    } catch (e) {
      setCreateError(errorMessage(e));
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="page playlists-page">
      <PageHeader
        title="播放列表"
        subtitle="你创建的自定义片单，按你的方式整理喜欢的影片。"
        actions={
          <button type="button" className="btn btn-primary btn-sm" onClick={openCreateDialog}>
            <Add24Regular /> 新建播放列表
          </button>
        }
      />

      {!session.loggedIn || authNeeded ? (
        <EmptyState
          title={session.loggedIn ? "登录状态已过期" : "需要登录"}
          description={
            session.loggedIn
              ? error || "登录状态已过期，请重新登录后查看和管理你的播放列表。"
              : "登录 Hanime1 账号后即可查看和管理你的播放列表。"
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
      ) : data && data.playlists.length > 0 ? (
        <>
          <div className={`results${loading ? " is-refreshing" : ""}`}>
            <div className="playlist-grid">
              {data.playlists.map((playlist) => (
                <Link
                  key={playlist.listCode}
                  to={`/playlists/${encodeURIComponent(playlist.listCode)}`}
                  state={{ title: playlist.title }}
                  className="playlist-card"
                  title={playlist.title}
                >
                  <div className="playlist-card-cover">
                    {playlist.coverUrl ? (
                      <Cover src={playlist.coverUrl} alt={playlist.title} />
                    ) : (
                      <div className="cover-fallback">
                        <List24Regular />
                      </div>
                    )}
                    <span className="playlist-card-count">
                      <Video24Regular /> {playlist.total >= 0 ? `${playlist.total} 部` : "播放列表"}
                    </span>
                  </div>
                  <div className="playlist-card-body">
                    <div className="playlist-card-title">{playlist.title || "未命名播放列表"}</div>
                  </div>
                </Link>
              ))}
            </div>
          </div>
          <Pagination page={page} totalPages={Math.max(1, data.maxPage)} onChange={setPage} />
        </>
      ) : (
        <EmptyState
          icon={<List24Regular />}
          title="还没有播放列表"
          description="创建一个播放列表，把喜欢的影片整理到一起。也可以在影片页面把影片直接加入播放列表。"
          action={
            <button type="button" className="btn btn-primary" onClick={openCreateDialog}>
              <Add24Regular /> 新建播放列表
            </button>
          }
        />
      )}

      <Dialog
        open={dialogOpen}
        onOpenChange={(_, info) => {
          if (!info.open) setDialogOpen(false);
        }}
      >
        <DialogSurface className="playlist-dialog">
          <DialogBody>
            <DialogTitle>新建播放列表</DialogTitle>
            <DialogContent>
              <div className="create-playlist">
                <label className="dialog-field">
                  <span className="dialog-field-label">名称</span>
                  <input
                    className="text-input"
                    placeholder="给播放列表起个名字"
                    maxLength={40}
                    value={newTitle}
                    onChange={(event) => setNewTitle(event.target.value)}
                  />
                </label>
                <label className="dialog-field">
                  <span className="dialog-field-label">简介（可选）</span>
                  <textarea
                    className="text-area"
                    placeholder="简单描述一下这个播放列表"
                    rows={3}
                    value={newDescription}
                    onChange={(event) => setNewDescription(event.target.value)}
                  />
                </label>
                {createError ? <div className="form-error">{createError}</div> : null}
              </div>
            </DialogContent>
            <DialogActions>
              <Button appearance="secondary" onClick={() => setDialogOpen(false)} disabled={creating}>
                取消
              </Button>
              <Button
                appearance="primary"
                onClick={() => void createPlaylist()}
                disabled={creating || newTitle.trim().length === 0}
              >
                {creating ? <Spinner size="extra-tiny" /> : null}
                创建
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </div>
  );
}
