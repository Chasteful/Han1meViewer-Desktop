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
  Clock24Regular,
  DismissRegular,
  History24Regular,
  Play24Filled,
} from "@fluentui/react-icons";
import { api, errorMessage, formatClock, type HistoryEntry } from "../api";
import { useApp } from "../state";
import { Cover, EmptyState, ErrorPanel, LoadingBlock, PageHeader } from "../components/ui";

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
  const { showToast } = useApp();
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [removingCode, setRemovingCode] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [clearing, setClearing] = useState(false);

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

  return (
    <div className="page history-page">
      <PageHeader
        title="观看记录"
        subtitle="本地保存的观看进度，仅存储在这台电脑上。"
        actions={
          entries.length > 0 ? (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setConfirmOpen(true)}>
              清空记录
            </button>
          ) : null
        }
      />

      {error ? (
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
        {entries.length > 0 ? `共 ${entries.length} 条观看记录` : ""}
      </span>
    </div>
  );
}
