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
import {
  ArrowClockwise24Regular,
  Clock24Regular,
  DismissRegular,
  History24Regular,
  Play24Filled,
} from "@fluentui/react-icons";
import {
  api,
  errorCode,
  errorMessage,
  formatClock,
  type HanimeInfo,
  type HistoryEntry,
  type MyListResult,
} from "../api";
import { useApp } from "../state";
import {
  Cover,
  EmptyState,
  ErrorPanel,
  LoadingBlock,
  PageHeader,
  Pagination,
} from "../components/ui";

type Tab = "local" | "online";

const SORT_OPTIONS = [
  { value: "latest", label: "最近观看" },
  { value: "popular", label: "最多观看" },
  { value: "oldest", label: "最早观看" },
];

function formatUpdated(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return "";
  const diff = Date.now() - ts;
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`;
  return new Date(ts).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function progressPercent(entry: HistoryEntry): number {
  if (!Number.isFinite(entry.durationSecs) || entry.durationSecs <= 0) return 0;
  return Math.max(0, Math.min(100, (entry.positionSecs / entry.durationSecs) * 100));
}

export default function HistoryPage() {
  const { session, setLoginDialogOpen, showToast } = useApp();
  const [tab, setTab] = useState<Tab>("local");

  // Local history -----------------------------------------------------------
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [removingCode, setRemovingCode] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [clearing, setClearing] = useState(false);

  // Online history ----------------------------------------------------------
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState("latest");
  const [onlineReloadTick, setOnlineReloadTick] = useState(0);
  const [online, setOnline] = useState<MyListResult | null>(null);
  const [onlineLoading, setOnlineLoading] = useState(session.loggedIn);
  const [onlineError, setOnlineError] = useState<string | null>(null);
  const [onlineAuthNeeded, setOnlineAuthNeeded] = useState(false);
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [removedCodes, setRemovedCodes] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const list = await api.getHistory();
        if (cancelled) return;
        setEntries(list);
      } catch (e) {
        if (cancelled) return;
        setError(errorMessage(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadTick]);

  // Reset pagination when tab or sort changes.
  useEffect(() => {
    setPage(1);
  }, [tab, sort]);

  // If the account changes, start over from the first page.
  useEffect(() => {
    setPage(1);
    setOnline(null);
    setRemovedCodes([]);
  }, [session.loggedIn, session.userId]);

  useEffect(() => {
    if (tab !== "online") return;
    let cancelled = false;
    if (!session.loggedIn) {
      setOnline(null);
      setOnlineLoading(false);
      setOnlineError(null);
      setOnlineAuthNeeded(false);
      return;
    }
    setOnlineLoading(true);
    setOnlineError(null);
    setOnlineAuthNeeded(false);
    (async () => {
      try {
        const data = await api.getOnlineHistory(sort, page);
        if (cancelled) return;
        setOnline(data);
      } catch (e) {
        if (cancelled) return;
        setOnlineAuthNeeded(errorCode(e) === "auth");
        setOnlineError(errorMessage(e));
      } finally {
        if (!cancelled) setOnlineLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tab, page, sort, onlineReloadTick, session.loggedIn, session.userId]);

  const removeEntry = async (entry: HistoryEntry) => {
    if (removingCode) return;
    setRemovingCode(entry.videoCode);
    try {
      const list = await api.removeHistory(entry.videoCode);
      setEntries(list);
      showToast("已删除这条观看记录", "success");
    } catch (e) {
      showToast(errorMessage(e), "error");
    } finally {
      setRemovingCode(null);
    }
  };

  const clearAll = async () => {
    if (clearing) return;
    setClearing(true);
    try {
      await api.clearHistory();
      setEntries([]);
      setConfirmOpen(false);
      showToast("已清空观看记录", "success");
    } catch (e) {
      showToast(errorMessage(e), "error");
    } finally {
      setClearing(false);
    }
  };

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
  const subtitle =
    tab === "local"
      ? "本地保存的观看进度，仅存储在这台电脑上。"
      : "来自 Hanime1 账号的在线观看历史。";

  return (
    <div className="page history-page">
      <PageHeader
        title="观看记录"
        subtitle={subtitle}
        actions={
          tab === "local" ? (
            entries.length > 0 ? (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setConfirmOpen(true)}>
                清空记录
              </button>
            ) : null
          ) : session.loggedIn ? (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setOnlineReloadTick((n) => n + 1)}
            >
              刷新
            </button>
          ) : null
        }
      />

      <div className="mylist-toolbar">
        <div className="segmented" role="tablist" aria-label="观看记录类型">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "local"}
            className={`segmented-btn${tab === "local" ? " is-active" : ""}`}
            onClick={() => setTab("local")}
          >
            <Clock24Regular /> 本地历史
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "online"}
            className={`segmented-btn${tab === "online" ? " is-active" : ""}`}
            onClick={() => setTab("online")}
          >
            <History24Regular /> 在线历史
          </button>
        </div>

        {tab === "online" && session.loggedIn ? (
          <label className="inline-field">
            <span className="inline-field-label">排序</span>
            <select
              className="select select-sm"
              value={sort}
              onChange={(event) => setSort(event.target.value)}
            >
              {SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      {tab === "local" ? (
        error ? (
          <ErrorPanel message={error} onRetry={() => setReloadTick((n) => n + 1)} />
        ) : loading && entries.length === 0 ? (
          <LoadingBlock label="正在加载观看记录…" />
        ) : entries.length === 0 ? (
          <EmptyState
            icon={<History24Regular />}
            title="还没有观看记录"
            description="开始观看影片后，播放进度会自动保存在这里，方便下次接着看。"
            action={
              <Link to="/search" className="btn btn-primary">
                去发现影片
              </Link>
            }
          />
        ) : (
          <div className="history-list">
            {entries.map((entry) => {
              const percent = progressPercent(entry);
              const finished = percent >= 98;
              return (
                <article key={entry.videoCode} className="history-row">
                  <Link
                    to={`/video/${encodeURIComponent(entry.videoCode)}`}
                    className="history-cover"
                    title={entry.title}
                  >
                    <Cover src={entry.coverUrl} alt={entry.title} />
                    {entry.duration ? <span className="duration-badge">{entry.duration}</span> : null}
                  </Link>
                  <div className="history-body">
                    <Link
                      to={`/video/${encodeURIComponent(entry.videoCode)}`}
                      className="history-title"
                      title={entry.title}
                    >
                      {entry.title}
                    </Link>
                    <div className="history-meta">
                      {entry.artist ? <span>{entry.artist}</span> : null}
                      {entry.updatedAt ? (
                        <span>
                          <Clock24Regular /> {formatUpdated(entry.updatedAt)}
                        </span>
                      ) : null}
                    </div>
                    <div className="history-progress">
                      <div className="progress-track" aria-hidden="true">
                        <div className="progress-fill" style={{ width: `${percent}%` }} />
                      </div>
                      <span className="progress-label">
                        {finished
                          ? "已看完"
                          : `${formatClock(entry.positionSecs)} / ${
                              entry.durationSecs > 0 ? formatClock(entry.durationSecs) : "--:--"
                            }`}
                        {percent > 0 && !finished ? ` · ${Math.round(percent)}%` : ""}
                      </span>
                    </div>
                  </div>
                  <div className="history-actions">
                    <Link
                      to={`/video/${encodeURIComponent(entry.videoCode)}`}
                      className="btn btn-primary btn-sm"
                      title="继续观看"
                    >
                      <Play24Filled /> {finished ? "重新观看" : "继续观看"}
                    </Link>
                    <button
                      type="button"
                      className="icon-button"
                      title="删除这条观看记录"
                      aria-label={`删除 ${entry.title} 的观看记录`}
                      disabled={removingCode === entry.videoCode}
                      onClick={() => void removeEntry(entry)}
                    >
                      {removingCode === entry.videoCode ? <Spinner size="extra-tiny" /> : <DismissRegular />}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : !session.loggedIn || onlineAuthNeeded ? (
        <EmptyState
          title={session.loggedIn ? "登录状态已过期" : "需要登录"}
          description={
            session.loggedIn
              ? onlineError || "登录状态已过期，请重新登录后查看在线观看记录。"
              : "登录 Hanime1 账号后即可查看在线观看记录。"
          }
          action={
            <button type="button" className="btn btn-primary" onClick={() => setLoginDialogOpen(true)}>
              {session.loggedIn ? "重新登录" : "登录 / 注册"}
            </button>
          }
        />
      ) : onlineError ? (
        <ErrorPanel message={onlineError} onRetry={() => setOnlineReloadTick((n) => n + 1)} />
      ) : onlineLoading && !online ? (
        <LoadingBlock label="正在加载在线观看记录…" />
      ) : onlineItems.length > 0 ? (
        <>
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
          <Pagination page={page} totalPages={Math.max(1, online?.maxPage ?? 1)} onChange={setPage} />
        </>
      ) : (
        <EmptyState
          icon={<History24Regular />}
          title="还没有在线观看记录"
          description="你在站点上观看过的影片会显示在这里。"
          action={
            session.loggedIn ? (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setOnlineReloadTick((n) => n + 1)}
              >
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

      <Dialog
        open={confirmOpen}
        onOpenChange={(_, info) => {
          if (!info.open) setConfirmOpen(false);
        }}
      >
        <DialogSurface className="playlist-dialog">
          <DialogBody>
            <DialogTitle>清空观看记录</DialogTitle>
            <DialogContent>
              <p className="dialog-hint">
                将删除本地保存的全部观看记录和播放进度，且无法恢复。确定要清空吗？
              </p>
            </DialogContent>
            <DialogActions>
              <Button appearance="secondary" onClick={() => setConfirmOpen(false)} disabled={clearing}>
                取消
              </Button>
              <Button appearance="primary" onClick={() => void clearAll()} disabled={clearing}>
                {clearing ? <Spinner size="extra-tiny" /> : null}
                清空
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>

      <span className="sr-only" aria-live="polite">
        {tab === "local"
          ? entries.length > 0
            ? `共 ${entries.length} 条观看记录`
            : ""
          : onlineItems.length > 0
            ? `共 ${onlineItems.length} 条在线观看记录`
            : ""}
      </span>
    </div>
  );
}
