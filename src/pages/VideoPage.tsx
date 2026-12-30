import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import Comments from "../components/Comments";
import Hls from "hls.js";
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
  Add24Regular,
  Alert24Regular,
  ArrowClockwise24Regular,
  Bookmark24Filled,
  Bookmark24Regular,
  Checkmark24Regular,
  Clock24Regular,
  Eye24Regular,
  Heart24Filled,
  Heart24Regular,
  List24Regular,
  Person24Regular,
  Play24Filled,
  Video24Regular,
} from "@fluentui/react-icons";
import {
  api,
  errorMessage,
  formatClock,
  type Artist,
  type HanimeInfo,
  type HanimeVideo,
  type HistoryEntry,
  type HistoryInput,
  type MyListInfo,
  type VideoSource,
} from "../api";
import { useApp } from "../state";
import { Avatar, Cover, EmptyState, ErrorPanel, LoadingBlock, VideoGrid } from "../components/ui";

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

function qualityScore(quality: string): number {
  const q = quality.trim().toLowerCase();
  if (!q) return 0;
  if (q.includes("4k") || q.includes("2160")) return 2160;
  if (q.includes("2k") || q.includes("1440")) return 1440;
  if (q.includes("1080")) return 1080;
  if (q.includes("720")) return 720;
  if (q.includes("480")) return 480;
  if (q.includes("360")) return 360;
  const digits = q.match(/(\d{3,4})/);
  if (digits) return Number.parseInt(digits[1], 10);
  return 0;
}

/// Pick the index of the source that matches the user's preferred quality. "auto" (or no match)
/// falls back to the highest quality offered by the version.
function pickPreferredIndex(sources: VideoSource[], preferred: string): number {
  if (sources.length === 0) return -1;
  const wanted = preferred.trim().toLowerCase();
  if (wanted && wanted !== "auto") {
    const match = sources.findIndex((source) => source.quality.trim().toLowerCase() === wanted);
    if (match >= 0) return match;
  }
  let best = 0;
  let bestScore = qualityScore(sources[0].quality);
  for (let i = 1; i < sources.length; i += 1) {
    const score = qualityScore(sources[i].quality);
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  }
  return best;
}

function incrementCount(previous: number | undefined, delta: number): number | undefined {
  if (previous === undefined) return undefined;
  return Math.max(0, previous + delta);
}

function ArtistBadge({ artist }: { artist: Artist }) {
  const content = (
    <>
      <Avatar url={artist.avatarUrl} name={artist.name} size={44} />
      <span className="artist-info">
        <span className="artist-name">
          {artist.name}
          {artist.userId ? <Checkmark24Regular /> : null}
        </span>
        {artist.genre ? <span className="artist-genre">{artist.genre}</span> : null}
      </span>
    </>
  );
  if (!artist.userId) {
    return (
      <span className="artist-link is-static" title={artist.name}>
        {content}
      </span>
    );
  }
  return (
    <Link
      to={`/user/${encodeURIComponent(artist.userId)}`}
      className="artist-link"
      title="访问作者主页"
    >
      {content}
    </Link>
  );
}

// ---------------------------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------------------------

export default function VideoPage() {
  const { code = "" } = useParams();
  const location = useLocation();
  const { settings, session, setLoginDialogOpen, showToast } = useApp();

  const [video, setVideo] = useState<HanimeVideo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [versionKey, setVersionKey] = useState<string | null>(null);
  const [qualityIndex, setQualityIndex] = useState<number | null>(null);
  const [playerError, setPlayerError] = useState<string | null>(null);
  const [playerNonce, setPlayerNonce] = useState(0);
  const [resumedFrom, setResumedFrom] = useState<number | null>(null);
  const [introExpanded, setIntroExpanded] = useState(false);
  const [detailTab, setDetailTab] = useState<"comments" | "related">("comments");
  const detailTabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const detailId = useId();

  const [fav, setFav] = useState(false);
  const [favCount, setFavCount] = useState<number | undefined>(undefined);
  const [favBusy, setFavBusy] = useState(false);
  const [commentCount, setCommentCount] = useState<number | undefined>(undefined);
  const [watchLater, setWatchLater] = useState(false);
  const [watchLaterBusy, setWatchLaterBusy] = useState(false);
  const [myListInfo, setMyListInfo] = useState<MyListInfo[]>([]);
  const [busyListCodes, setBusyListCodes] = useState<string[]>([]);
  const [playlistDialogOpen, setPlaylistDialogOpen] = useState(false);
  const [newPlaylistTitle, setNewPlaylistTitle] = useState("");
  const [newPlaylistDescription, setNewPlaylistDescription] = useState("");
  const [creatingPlaylist, setCreatingPlaylist] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const loadedCodeRef = useRef(code);
  const savedEntryRef = useRef<HistoryEntry | null>(null);
  const resumedRef = useRef(false);
  const resumeRef = useRef<{ time: number; play: boolean } | null>(null);
  const lastSaveRef = useRef(0);
  const loadSeq = useRef(0);
  const saveFnRef = useRef<(force?: boolean) => void>(() => undefined);

  // ---- load ----------------------------------------------------------------

  useEffect(() => {
    let cancelled = false;
    const seq = ++loadSeq.current;
    // Flush the progress of the previous video before switching to the next one.
    saveFnRef.current(true);

    setLoading(true);
    setError(null);
    setVideo(null);
    setCommentCount(undefined);
    setPlayerError(null);
    setVersionKey(null);
    setQualityIndex(null);
    setResumedFrom(null);
    setIntroExpanded(false);
    setMyListInfo([]);
    setPlaylistDialogOpen(false);
    savedEntryRef.current = null;
    resumedRef.current = false;
    resumeRef.current = null;
    lastSaveRef.current = 0;

    (async () => {
      try {
        const [fresh, history] = await Promise.all([
          api.getVideo(code),
          api.getHistory().catch(() => [] as HistoryEntry[]),
        ]);
        if (cancelled || seq !== loadSeq.current) return;
        loadedCodeRef.current = code;
        savedEntryRef.current = history.find((entry) => entry.videoCode === code) ?? null;
        setVideo(fresh);
        setFav(fresh.isFav);
        setFavCount(fresh.favTimes);
        setWatchLater(fresh.myList.isWatchLater);
        setMyListInfo(fresh.myList.myListInfo.map((item) => ({ ...item })));
        const preferred = fresh.currentVersionKey && fresh.versions.some((v) => v.key === fresh.currentVersionKey)
          ? fresh.currentVersionKey
          : (fresh.versions[0]?.key ?? null);
        setVersionKey(preferred);
        const openDetail = (location.state as { detailTab?: string } | null)?.detailTab;
        setDetailTab(openDetail === "related" ? "related" : "comments");
        setLoading(false);
      } catch (e) {
        if (cancelled || seq !== loadSeq.current) return;
        setError(errorMessage(e));
        setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [code, reloadTick, location.state]);

  // ---- derived player source ----------------------------------------------

  const versions = video?.versions ?? [];
  const activeVersionKey = versionKey ?? video?.currentVersionKey ?? versions[0]?.key ?? null;
  const activeVersion = versions.find((v) => v.key === activeVersionKey) ?? versions[0];
  const allSources = activeVersion ? activeVersion.videoUrls : (video?.videoUrls ?? []);
  const sources = allSources.filter((source) => source.link.trim().length > 0);
  const autoIndex = pickPreferredIndex(sources, settings.preferredQuality);
  const activeQualityIndex =
    qualityIndex !== null && qualityIndex >= 0 && qualityIndex < sources.length ? qualityIndex : autoIndex;
  const currentSource: VideoSource | undefined = sources[activeQualityIndex];
  const sourceLink = currentSource?.link ?? "";

  // ---- HLS / native <video> wiring ----------------------------------------

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !sourceLink) return;

    setPlayerError(null);
    const lower = sourceLink.toLowerCase();
    const subtype = (currentSource?.subtype ?? "").toLowerCase();
    const isHls = subtype.includes("mpegurl") || lower.includes(".m3u8");

    let disposed = false;
    let hls: Hls | null = null;
    let networkRetries = 0;
    let mediaRetries = 0;

    if (isHls && Hls.isSupported()) {
      hls = new Hls({ enableWorker: true, backBufferLength: 90 });
      hls.loadSource(sourceLink);
      hls.attachMedia(el);
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (disposed || !data.fatal || !hls) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRetries < 2) {
          networkRetries += 1;
          hls.startLoad();
          return;
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < 2) {
          mediaRetries += 1;
          hls.recoverMediaError();
          return;
        }
        setPlayerError("视频流加载失败，请尝试切换清晰度或稍后重试。");
        hls.destroy();
        hls = null;
      });
    } else {
      el.src = sourceLink;
    }

    return () => {
      disposed = true;
      if (hls) {
        hls.destroy();
        hls = null;
      }
      try {
        el.pause();
      } catch {
        /* ignore */
      }
      el.removeAttribute("src");
      el.load();
    };
    // `currentSource` is tied to `sourceLink`; `playerNonce` lets the "重试" button re-arm the effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceLink, playerNonce]);

  // ---- progress persistence ------------------------------------------------

  const saveProgress = useCallback(
    (force = false) => {
      const el = videoRef.current;
      const current = video;
      if (!el || !current || !settings.rememberProgress) return;
      const duration = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
      if (duration <= 0) return;
      const position = Number.isFinite(el.currentTime)
        ? Math.max(0, Math.min(el.currentTime, duration))
        : 0;
      const now = Date.now();
      if (!force && (now - lastSaveRef.current < 5000 || position < 1)) return;
      lastSaveRef.current = now;
      const payload: HistoryInput = {
        videoCode: loadedCodeRef.current,
        title: current.title,
        coverUrl: current.coverUrl,
        artist: current.artist?.name || undefined,
        duration: activeVersion?.durationText || undefined,
        positionSecs: position,
        durationSecs: duration,
      };
      api.saveHistory(payload).catch(() => undefined);
    },
    [video, settings.rememberProgress, activeVersion],
  );

  useEffect(() => {
    saveFnRef.current = saveProgress;
  }, [saveProgress]);

  // Persist the last position when leaving the page.
  useEffect(() => {
    return () => {
      saveFnRef.current(true);
    };
  }, []);

  const handleLoadedMetadata = () => {
    const el = videoRef.current;
    if (!el) return;

    // A quality switch inside the same version: keep the current position.
    const pending = resumeRef.current;
    if (pending) {
      resumeRef.current = null;
      if (Number.isFinite(el.duration) && pending.time > 1 && pending.time < el.duration - 1) {
        el.currentTime = pending.time;
      }
      if (pending.play) void el.play().catch(() => undefined);
      return;
    }

    if (resumedRef.current) return;
    resumedRef.current = true;

    const entry = savedEntryRef.current;
    if (!settings.rememberProgress || !entry) return;
    const total = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : entry.durationSecs;
    if (entry.positionSecs > 5 && total > 0 && entry.positionSecs < total - 8) {
      el.currentTime = entry.positionSecs;
      setResumedFrom(entry.positionSecs);
    }
  };

  const restartPlayback = () => {
    const el = videoRef.current;
    if (el) el.currentTime = 0;
    setResumedFrom(null);
  };

  const switchQuality = (index: number) => {
    if (index === activeQualityIndex || index < 0 || index >= sources.length) return;
    const el = videoRef.current;
    if (el && Number.isFinite(el.currentTime) && el.currentTime > 1) {
      resumeRef.current = { time: el.currentTime, play: !el.paused && !el.ended };
    }
    resumedRef.current = true;
    saveProgress(true);
    setResumedFrom(null);
    setPlayerError(null);
    setQualityIndex(index);
  };

  const switchVersion = (key: string) => {
    if (key === activeVersionKey) return;
    saveProgress(true);
    resumeRef.current = null;
    resumedRef.current = true;
    setResumedFrom(null);
    setPlayerError(null);
    setVersionKey(key);
    setQualityIndex(null);
  };

  const retryPlayer = () => {
    setPlayerError(null);
    setPlayerNonce((n) => n + 1);
  };

  // ---- account actions -----------------------------------------------------

  const requireLogin = (): boolean => {
    if (!session.loggedIn) {
      setLoginDialogOpen(true);
      return false;
    }
    return true;
  };

  const toggleFavorite = async () => {
    if (!video || favBusy || !requireLogin()) return;
    if (!video.csrfToken) {
      showToast("未获取到登录凭证，请刷新页面后重试。", "error");
      return;
    }
    setFavBusy(true);
    try {
      // The site's `/like` endpoint toggles: pass the *current* state.
      await api.setFavorite({
        videoCode: code,
        isFav: fav,
        csrfToken: video.csrfToken,
        userId: video.currentUserId,
      });
      setFav(!fav);
      setFavCount((previous) => incrementCount(previous, fav ? -1 : 1));
      showToast(fav ? "已取消收藏" : "已加入我的收藏", "success");
    } catch (e) {
      showToast(errorMessage(e), "error");
    } finally {
      setFavBusy(false);
    }
  };

  const toggleWatchLater = async () => {
    if (!video || watchLaterBusy || !requireLogin()) return;
    if (!video.csrfToken) {
      showToast("未获取到登录凭证，请刷新页面后重试。", "error");
      return;
    }
    const next = !watchLater;
    setWatchLaterBusy(true);
    try {
      await api.setMyList({
        listCode: "save",
        videoCode: code,
        checked: next,
        csrfToken: video.csrfToken,
      });
      setWatchLater(next);
      showToast(next ? "已加入稍后观看" : "已从稍后观看移除", "success");
    } catch (e) {
      showToast(errorMessage(e), "error");
    } finally {
      setWatchLaterBusy(false);
    }
  };

  const togglePlaylistMembership = async (info: MyListInfo) => {
    if (!video || !requireLogin()) return;
    if (busyListCodes.includes(info.code)) return;
    if (!video.csrfToken) {
      showToast("未获取到登录凭证，请刷新页面后重试。", "error");
      return;
    }
    const target = !info.isSelected;
    setBusyListCodes((codes) => [...codes, info.code]);
    try {
      await api.setMyList({
        listCode: info.code,
        videoCode: code,
        checked: target,
        csrfToken: video.csrfToken,
      });
      setMyListInfo((list) =>
        list.map((item) => (item.code === info.code ? { ...item, isSelected: target } : item)),
      );
      showToast(target ? `已加入「${info.title}」` : `已从「${info.title}」移除`, "success");
    } catch (e) {
      showToast(errorMessage(e), "error");
    } finally {
      setBusyListCodes((codes) => codes.filter((c) => c !== info.code));
    }
  };

  const createNewPlaylist = async () => {
    if (!video || creatingPlaylist || !requireLogin()) return;
    const title = newPlaylistTitle.trim();
    if (!title) {
      setCreateError("请填写播放列表名称。");
      return;
    }
    if (!video.csrfToken) {
      setCreateError("未获取到登录凭证，请刷新页面后重试。");
      return;
    }
    setCreatingPlaylist(true);
    setCreateError(null);
    try {
      await api.createPlaylist({
        videoCode: code,
        title,
        description: newPlaylistDescription.trim(),
        csrfToken: video.csrfToken,
      });
      showToast(`已创建播放列表「${title}」`, "success");
      setNewPlaylistTitle("");
      setNewPlaylistDescription("");
      // Refresh the playlist checkboxes so the freshly created list appears (the site usually
      // saves the video into the new playlist automatically).
      try {
        const fresh = await api.getVideo(code);
        setMyListInfo(fresh.myList.myListInfo.map((item) => ({ ...item })));
        setWatchLater(fresh.myList.isWatchLater);
      } catch {
        /* keep the old checklist if the refresh fails */
      }
    } catch (e) {
      setCreateError(errorMessage(e));
    } finally {
      setCreatingPlaylist(false);
    }
  };

  const openPlaylistDialog = () => {
    if (!requireLogin()) return;
    setCreateError(null);
    setPlaylistDialogOpen(true);
  };

  // ---- render ----------------------------------------------------------------

  if (loading) {
    return (
      <div className="page">
        <LoadingBlock label="正在加载影片信息…" />
      </div>
    );
  }

  if (error || !video) {
    return (
      <div className="page">
        <ErrorPanel
          message={error ?? "未能获取到这部影片的信息。"}
          onRetry={() => setReloadTick((n) => n + 1)}
        />
      </div>
    );
  }

  const hasSources = sources.length > 0 && !!currentSource;
  const introIsLong = (video.introduction?.length ?? 0) > 150;
  const related = video.relatedHanimes ?? [];
  const playlistItems: HanimeInfo[] = video.playlist?.video ?? [];
  const totalCount = favCount ?? "";
  const detailTabs: Array<{ key: "comments" | "related"; label: string; count?: number }> = [
    { key: "comments", label: "评论", count: commentCount },
    { key: "related", label: "相关推荐" },
  ];
  const playingPlayCode = playlistItems.find((item) => item.isPlaying)?.videoCode;
  const isCurrentPlaylistItem = (item: HanimeInfo) => item.videoCode === playingPlayCode || (playingPlayCode === undefined && item.videoCode === code);

  const handleDetailTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") nextIndex = (currentIndex + 1) % detailTabs.length;
    if (event.key === "ArrowLeft") nextIndex = (currentIndex - 1 + detailTabs.length) % detailTabs.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = detailTabs.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    setDetailTab(detailTabs[nextIndex].key);
    detailTabRefs.current[nextIndex]?.focus();
  };

  return (
    <div className="page video-page">
      <div className="player-frame">
        {hasSources ? (
          <video
            ref={videoRef}
            className="player-video"
            controls
            playsInline
            preload="metadata"
            poster={video.coverUrl}
            onLoadedMetadata={handleLoadedMetadata}
            onTimeUpdate={() => saveProgress(false)}
            onPause={() => saveProgress(true)}
            onEnded={() => saveProgress(true)}
            onError={() => {
              const el = videoRef.current;
              if (el && el.error && !el.currentSrc.startsWith("blob:")) {
                setPlayerError("视频加载失败，请尝试切换清晰度或稍后重试。");
              }
            }}
          />
        ) : (
          <div className="player-empty">
            <Video24Regular />
            <div>暂无可播放的视频源</div>
          </div>
        )}
        {resumedFrom !== null && hasSources ? (
          <div className="resume-banner" role="status">
            <span>已从上次观看位置继续播放</span>
            <button type="button" className="link-button" onClick={restartPlayback}>
              从头播放
            </button>
          </div>
        ) : null}
        {playerError ? (
          <div className="player-error" role="alert">
            <Alert24Regular />
            <span>{playerError}</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={retryPlayer}>
              <ArrowClockwise24Regular /> 重试
            </button>
          </div>
        ) : null}
      </div>

      <div className="video-head">
        <h1 className="video-title">{video.title}</h1>
        {video.chineseTitle ? <div className="video-subtitle">{video.chineseTitle}</div> : null}
      </div>

      <div className="video-actions-row">
        <div className="video-stats">
          {video.views ? (
            <span className="stat">
              <Eye24Regular /> {video.views}
            </span>
          ) : null}
          {video.uploadTime ? (
            <span className="stat">
              <Clock24Regular /> {video.uploadTime}
            </span>
          ) : null}
        </div>
        <div className="video-actions">
          <button
            type="button"
            className={`btn btn-secondary${fav ? " is-active" : ""}`}
            disabled={favBusy}
            onClick={() => void toggleFavorite()}
          >
            {fav ? <Heart24Filled /> : <Heart24Regular />}
            {fav ? "已收藏" : "收藏"}
            {totalCount ? <span className="btn-count">{totalCount}</span> : null}
          </button>
          <button
            type="button"
            className={`btn btn-secondary${watchLater ? " is-active" : ""}`}
            disabled={watchLaterBusy}
            onClick={() => void toggleWatchLater()}
          >
            {watchLater ? <Bookmark24Filled /> : <Bookmark24Regular />}
            {watchLater ? "已稍后观看" : "稍后观看"}
          </button>
          <button type="button" className="btn btn-secondary" onClick={openPlaylistDialog}>
            <List24Regular /> 加入播放列表
          </button>
        </div>
      </div>

      {(versions.length > 0 || sources.length > 0) && (
        <div className="playback-options">
          {versions.length > 0 ? (
            <div className="option-row">
              <span className="option-label">版本</span>
              <div className="version-tabs" role="tablist" aria-label="版本">
                {versions.map((version) => {
                  const active = version.key === activeVersionKey;
                  return (
                    <button
                      key={version.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      className={`version-tab${active ? " is-active" : ""}`}
                      onClick={() => switchVersion(version.key)}
                    >
                      <span className="version-title">{version.title || "默认版本"} ({version.durationText ? (version.durationText) : null})</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
          {sources.length > 0 ? (
            <div className="option-row">
              <span className="option-label">清晰度</span>
              <div className="quality-options" role="group" aria-label="清晰度">
                {sources.map((source, index) => (
                  <button
                    key={`${source.quality}-${index}`}
                    type="button"
                    className={`quality-btn${index === activeQualityIndex ? " is-active" : ""}`}
                    aria-pressed={index === activeQualityIndex}
                    onClick={() => switchQuality(index)}
                  >
                    {source.quality || "默认"}
                  </button>
                ))}
              </div>
              {activeVersion?.durationText ? (
                <span className="option-duration">时长 {activeVersion.durationText}</span>
              ) : null}
            </div>
          ) : null}
        </div>
      )}

      <div className="video-info-card">
        <div className="info-top">
          {video.artist ? <ArtistBadge artist={video.artist} /> : <span />}
          <div className="info-extra">
            {video.commentCount || commentCount !== undefined ? <span>评论 {commentCount ?? video.commentCount}</span> : null}
            {video.favTimes ? <span>收藏 {video.favTimes}</span> : null}
            {video.originalComic ? <span>原作：{video.originalComic}</span> : null}
          </div>
        </div>

        {video.introduction ? (
          <div className="intro-block">
            <p className={`intro-text${introExpanded ? " is-expanded" : ""}`}>{video.introduction}</p>
            {introIsLong ? (
              <button
                type="button"
                className="link-button"
                onClick={() => setIntroExpanded((v) => !v)}
              >
                {introExpanded ? "收起" : "展开全部"}
              </button>
            ) : null}
          </div>
        ) : null}

        {video.tags.length > 0 ? (
          <div className="tag-row">
            {video.tags.map((tag) => (
              <Link key={tag} to={`/search?q=${encodeURIComponent(tag)}`} className="tag-pill">
                # {tag}
              </Link>
            ))}
          </div>
        ) : null}
      </div>

      <div className="video-details-layout">
        <div className="video-primary">
          <div className="video-detail-tabs" role="tablist" aria-label="影片详情">
            {detailTabs.map((tab, index) => {
              const selected = detailTab === tab.key;
              return (
                <button
                  key={tab.key}
                  ref={(node) => {
                    detailTabRefs.current[index] = node;
                  }}
                  id={`${detailId}-${tab.key}-tab`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={`${detailId}-${tab.key}`}
                  tabIndex={selected ? 0 : -1}
                  className={`video-detail-tab${selected ? " is-active" : ""}`}
                  onClick={() => setDetailTab(tab.key)}
                  onKeyDown={(event) => handleDetailTabKeyDown(event, index)}
                >
                  <span>{tab.label}</span>
                  {tab.count !== undefined && tab.count > 0 ? <span className="video-detail-tab-count">{tab.count}</span> : null}
                </button>
              );
            })}
          </div>

          <div
            id={`${detailId}-comments`}
            role="tabpanel"
            aria-labelledby={`${detailId}-comments-tab`}
            hidden={detailTab !== "comments"}
          >
            <Comments key={code} videoCode={code} token={video.csrfToken} userId={video.currentUserId} count={commentCount ?? video.commentCount ?? 0} onTotalChange={setCommentCount} />
          </div>

          <div
            id={`${detailId}-related`}
            role="tabpanel"
            aria-labelledby={`${detailId}-related-tab`}
            aria-label="相关推荐"
            tabIndex={detailTab === "related" ? 0 : undefined}
            hidden={detailTab !== "related"}
          >
            {related.length > 0 ? (
              <section className="related-section" aria-labelledby={`${detailId}-related-heading`}>
                <div className="section-header">
                  <h2 className="section-title" id={`${detailId}-related-heading`}>相关推荐</h2>
                </div>
                <VideoGrid items={related} />
              </section>
            ) : (
              <div aria-label="相关推荐"><EmptyState title="暂无相关推荐" description="暂时没有找到与这部影片相关的作品。" /></div>
            )}
          </div>
        </div>

        {playlistItems.length > 0 ? (
          <aside className="video-playlist" aria-labelledby={`${detailId}-playlist-heading`}>
            <div className="video-playlist-card">
              <div className="video-playlist-header">
                <h2 className="video-playlist-heading" id={`${detailId}-playlist-heading`}>{video.playlist?.playlistName || "所属播放列表"}</h2>
                <span className="section-count">{playlistItems.length} 部影片</span>
              </div>
              <ul className="video-playlist-list" aria-label="视频列表">
                {playlistItems.map((item, index) => {
                  const current = isCurrentPlaylistItem(item);
                  return (
                    <li key={`${item.videoCode}-${item.playlistItemId ?? index}`}>
                      <Link
                        to={`/video/${encodeURIComponent(item.videoCode)}`}
                        className={`series-item${current ? " is-current" : ""}`}
                        aria-current={current ? "page" : undefined}
                        state={{ detailTab }}
                        title={item.title}
                      >
                        <div className="series-cover">
                          <Cover src={item.coverUrl} alt="" />
                          {item.duration ? <span className="playlist-duration">{item.duration}</span> : null}
                        </div>
                        <div className="series-body">
                          <span className="series-title">{item.title}</span>
                          {current || item.currentArtist || item.genre || item.isPlaying ? (
                            <div className="series-meta">
                              {item.isPlaying && !playingPlayCode ? "播放中" : ""}
                              {item.currentArtist || item.genre ? <span>{item.currentArtist ?? item.genre}</span> : null}
                            </div>
                          ) : null}
                        </div>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          </aside>
        ) : null}
      </div>

      {related.length === 0 && playlistItems.length === 0 && video.tags.length === 0 && !video.introduction ? (
        <EmptyState title="这部影片没有更多补充信息" />
      ) : null}

      <Dialog
        open={playlistDialogOpen}
        onOpenChange={(_, data) => {
          if (!data.open) setPlaylistDialogOpen(false);
        }}
      >
        <DialogSurface className="playlist-dialog">
          <DialogBody>
            <DialogTitle>加入播放列表</DialogTitle>
            <DialogContent>
              {myListInfo.length === 0 ? (
                <p className="dialog-hint">还没有播放列表，在下方创建一个吧。</p>
              ) : (
                <div className="playlist-pick-list">
                  {myListInfo.map((info) => (
                    <label key={info.code} className="playlist-pick-row">
                      <input
                        type="checkbox"
                        checked={info.isSelected}
                        disabled={busyListCodes.includes(info.code)}
                        onChange={() => void togglePlaylistMembership(info)}
                      />
                      <span className="playlist-pick-title">{info.title}</span>
                      {info.isSelected ? (
                        <span className="playlist-pick-state">
                          <Checkmark24Regular />
                        </span>
                      ) : null}
                      {busyListCodes.includes(info.code) ? <Spinner size="extra-tiny" /> : null}
                    </label>
                  ))}
                </div>
              )}

              <div className="create-playlist">
                <div className="create-playlist-title">新建播放列表</div>
                <input
                  className="text-input"
                  placeholder="播放列表名称"
                  maxLength={40}
                  value={newPlaylistTitle}
                  onChange={(event) => setNewPlaylistTitle(event.target.value)}
                />
                <textarea
                  className="text-area"
                  placeholder="简介（可选）"
                  rows={2}
                  value={newPlaylistDescription}
                  onChange={(event) => setNewPlaylistDescription(event.target.value)}
                />
                {createError ? <div className="form-error">{createError}</div> : null}
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={creatingPlaylist || newPlaylistTitle.trim().length === 0}
                  onClick={() => void createNewPlaylist()}
                >
                  {creatingPlaylist ? <Spinner size="extra-tiny" /> : <Add24Regular />}
                  创建并加入
                </button>
              </div>
            </DialogContent>
            <DialogActions>
              <Button appearance="primary" onClick={() => setPlaylistDialogOpen(false)}>
                完成
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>

      <span className="sr-only" aria-live="polite">
        {resumedFrom !== null ? `已从 ${formatClock(resumedFrom)} 继续播放` : ""}
      </span>
    </div>
  );
}
