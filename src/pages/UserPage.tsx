import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Spinner } from "@fluentui/react-components";
import {
  ArrowClockwise24Regular,
  Heart24Regular,
  History24Regular,
  List24Regular,
  Person24Regular,
  Video24Regular,
} from "@fluentui/react-icons";
import {
  api,
  errorCode,
  errorMessage,
  type PlaylistSummary,
  type UserActivityItem,
  type UserPage as UserPageData,
  type UserSection,
} from "../api";
import { useApp } from "../state";
import {
  Avatar,
  Cover,
  EmptyState,
  ErrorPanel,
  LoadingBlock,
  Pagination,
  VideoGrid,
  formatCount,
} from "../components/ui";

type TabDef = { id: UserSection; label: string };

const PUBLIC_TABS: TabDef[] = [
  { id: "home", label: "首页" },
  { id: "videos", label: "影片" },
  { id: "playlists", label: "播放清单" },
];

const PRIVATE_TABS: TabDef[] = [
  { id: "histories", label: "观看记录" },
  { id: "saves", label: "稍后观看" },
  { id: "likes", label: "点赞" },
  { id: "comments", label: "评论与回复" },
];

const SORT_OPTIONS = [
  { value: "latest", label: "最近" },
  { value: "popular", label: "最热门" },
  { value: "oldest", label: "最早" },
];

const LIKES_SUB_OPTIONS = [
  { value: "video", label: "视频" },
  { value: "comment", label: "评论" },
  { value: "reply", label: "回复" },
];

const COMMENTS_SUB_OPTIONS = [
  { value: "all", label: "全部" },
  { value: "comment", label: "评论" },
  { value: "reply", label: "回复" },
];

function defaultSub(section: UserSection): string {
  return section === "likes" ? "video" : "all";
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the legacy copy path below.
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

function PlaylistCards({ items }: { items: PlaylistSummary[] }) {
  return (
    <div className="playlist-grid">
      {items.map((playlist) => (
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
  );
}

function ActivityList({ items }: { items: UserActivityItem[] }) {
  return (
    <div className="user-activity-list">
      {items.map((activity, index) => (
        <article className="user-activity" key={`${activity.targetUrl}-${index}`}>
          {activity.videoCode ? (
            <Link
              to={`/video/${encodeURIComponent(activity.videoCode)}`}
              className="user-activity-cover"
              title="查看相关影片"
            >
              <Cover src={activity.coverUrl} alt={activity.label || "相关影片"} />
            </Link>
          ) : (
            <div className="user-activity-cover">
              <Cover src={activity.coverUrl} alt={activity.label || "相关影片"} />
            </div>
          )}
          <div className="user-activity-body">
            <div className="user-activity-meta">
              {activity.label ? <span className="user-activity-author">{activity.label}</span> : null}
              <span className="user-activity-tag">{activity.isReply ? "回复" : "评论"}</span>
              {activity.timeText ? (
                <span className="user-activity-time">{activity.timeText}</span>
              ) : null}
            </div>
            <p className="user-activity-content">{activity.content || "（无文字内容）"}</p>
            <div className="user-activity-footer">
              {activity.likesText ? <span>{activity.likesText}</span> : null}
              {activity.videoCode ? (
                <Link
                  to={`/video/${encodeURIComponent(activity.videoCode)}`}
                  className="user-activity-video"
                >
                  查看影片
                </Link>
              ) : null}
            </div>
          </div>
        </article>
      ))}
    </div>
  );
}

export default function UserPage() {
  const { id = "" } = useParams();
  const { settings, session, setLoginDialogOpen, showToast } = useApp();

  const [section, setSection] = useState<UserSection>("home");
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState("latest");
  const [sub, setSub] = useState("all");
  const [reloadTick, setReloadTick] = useState(0);
  const [data, setData] = useState<UserPageData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [authNeeded, setAuthNeeded] = useState(false);
  const [busySubscribe, setBusySubscribe] = useState(false);

  // A different uploader is a different page: go back to its home tab.
  useEffect(() => {
    setSection("home");
    setPage(1);
    setSort("latest");
    setSub("all");
    setData(null);
    setError(null);
    setAuthNeeded(false);
    setBusySubscribe(false);
  }, [id]);

  // Login state affects private tabs and the subscribe form.
  useEffect(() => {
    setPage(1);
  }, [session.loggedIn, session.userId]);

  useEffect(() => {
    const userId = id.trim();
    if (!userId) {
      setData(null);
      setError("无效的用户 ID。");
      setAuthNeeded(false);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setAuthNeeded(false);
    (async () => {
      try {
        const fresh = await api.getUser(userId, {
          page,
          section,
          sort,
          sub: section === "likes" || section === "comments" ? sub : undefined,
        });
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
  }, [id, page, section, sort, sub, reloadTick, session.loggedIn, session.userId]);

  const ownProfile = !!session.userId && (session.userId === data?.userId || session.userId === id);
  const tabs = ownProfile ? [...PUBLIC_TABS, ...PRIVATE_TABS] : PUBLIC_TABS;

  const changeSection = (next: UserSection) => {
    if (next === section) return;
    setSection(next);
    setPage(1);
    setSort("latest");
    setSub(defaultSub(next));
  };

  const toggleSubscribe = async () => {
    if (!session.loggedIn) {
      setLoginDialogOpen(true);
      return;
    }
    if (!data || busySubscribe) return;
    if (!data.canSubscribe || !data.subscribeArtistId || !data.csrfToken) {
      showToast("当前无法订阅该用户，请刷新页面后重试。", "error");
      return;
    }
    const target = !data.isSubscribed;
    setBusySubscribe(true);
    try {
      await api.setSubscribe({
        userId: data.userId,
        artistId: data.subscribeArtistId,
        subscribe: target,
        csrfToken: data.csrfToken,
      });
      setData((previous) =>
        previous
          ? {
              ...previous,
              isSubscribed: target,
              subscriberCount: Math.max(
                0,
                previous.subscriberCount + (target ? 1 : -1),
              ),
            }
          : previous,
      );
      showToast(target ? "已订阅该用户" : "已取消订阅", "success");
    } catch (e) {
      showToast(errorMessage(e), "error");
    } finally {
      setBusySubscribe(false);
    }
  };

  const shareProfile = async () => {
    if (!data) return;
    const base = settings.baseUrl.replace(/\/+$/, "");
    const copied = await copyText(`${base}/user/${data.userId}`);
    showToast(
      copied ? "已复制用户主页链接" : "复制失败，请手动复制地址栏中的链接。",
      copied ? "success" : "error",
    );
  };

  const loginPrompt = (
    <EmptyState
      icon={<Person24Regular />}
      title={session.loggedIn ? "登录状态已过期" : "需要登录"}
      description={
        error ||
        (session.loggedIn
          ? "请重新登录后查看该内容。"
          : "登录 Hanime1 账号后即可查看该内容。")
      }
      action={
        <button type="button" className="btn btn-primary" onClick={() => setLoginDialogOpen(true)}>
          {session.loggedIn ? "重新登录" : "登录 / 注册"}
        </button>
      }
    />
  );

  if (!data) {
    return (
      <div className="page user-page">
        {loading ? (
          <LoadingBlock label="正在加载用户主页…" />
        ) : authNeeded ? (
          loginPrompt
        ) : error ? (
          <ErrorPanel message={error} onRetry={() => setReloadTick((n) => n + 1)} />
        ) : null}
      </div>
    );
  }

  const renderContent = () => {
    if (loading) return <LoadingBlock label="正在加载用户主页…" />;
    if (error) {
      return authNeeded ? (
        loginPrompt
      ) : (
        <ErrorPanel message={error} onRetry={() => setReloadTick((n) => n + 1)} />
      );
    }

    if (section === "home") {
      const hasPreviews =
        data.videos.length > 0 ||
        data.playlists.length > 0 ||
        data.histories.length > 0 ||
        data.saves.length > 0 ||
        data.likes.length > 0;
      if (!hasPreviews) {
        return (
          <EmptyState
            icon={<Video24Regular />}
            title="这里还没有内容"
            description="这位用户暂时没有公开的影片或播放清单。"
          />
        );
      }
      return (
        <>
          {data.videos.length > 0 ? (
            <section className="user-section">
              <div className="section-header">
                <h2 className="section-title">
                  影片 <span className="section-count">{formatCount(data.videoCount)} 部</span>
                </h2>
                <button
                  type="button"
                  className="link-button"
                  onClick={() => changeSection("videos")}
                >
                  查看全部
                </button>
              </div>
              <VideoGrid items={data.videos} />
            </section>
          ) : null}
          {data.playlists.length > 0 ? (
            <section className="user-section">
              <div className="section-header">
                <h2 className="section-title">播放清单</h2>
                <button
                  type="button"
                  className="link-button"
                  onClick={() => changeSection("playlists")}
                >
                  查看全部
                </button>
              </div>
              <PlaylistCards items={data.playlists} />
            </section>
          ) : null}
          {data.histories.length > 0 ? (
            <section className="user-section">
              <div className="section-header">
                <h2 className="section-title">观看记录</h2>
                <button
                  type="button"
                  className="link-button"
                  onClick={() => changeSection("histories")}
                >
                  查看全部
                </button>
              </div>
              <VideoGrid items={data.histories} />
            </section>
          ) : null}
          {data.saves.length > 0 ? (
            <section className="user-section">
              <div className="section-header">
                <h2 className="section-title">稍后观看</h2>
                <button
                  type="button"
                  className="link-button"
                  onClick={() => changeSection("saves")}
                >
                  查看全部
                </button>
              </div>
              <VideoGrid items={data.saves} />
            </section>
          ) : null}
          {data.likes.length > 0 ? (
            <section className="user-section">
              <div className="section-header">
                <h2 className="section-title">点赞</h2>
                <button
                  type="button"
                  className="link-button"
                  onClick={() => changeSection("likes")}
                >
                  查看全部
                </button>
              </div>
              <VideoGrid items={data.likes} />
            </section>
          ) : null}
        </>
      );
    }

    if (section === "videos") {
      if (data.videos.length === 0) {
        return (
          <EmptyState
            icon={<Video24Regular />}
            title="还没有上传影片"
            description="这位用户暂时没有公开上传的影片。"
          />
        );
      }
      return (
        <>
          <VideoGrid items={data.videos} />
          <Pagination page={page} totalPages={Math.max(1, data.totalPages)} onChange={setPage} />
        </>
      );
    }

    if (section === "playlists") {
      if (data.playlists.length === 0) {
        return (
          <EmptyState
            icon={<List24Regular />}
            title="还没有播放清单"
            description="这位用户暂时没有公开的播放清单。"
          />
        );
      }
      return (
        <>
          <PlaylistCards items={data.playlists} />
          <Pagination page={page} totalPages={Math.max(1, data.totalPages)} onChange={setPage} />
        </>
      );
    }

    if (section === "comments" || (section === "likes" && sub !== "video")) {
      if (data.activities.length === 0) {
        const title =
          section === "likes"
            ? sub === "reply"
              ? "还没有点赞任何回复"
              : "还没有点赞任何评论"
            : "还没有评论动态";
        return (
          <EmptyState
            icon={section === "likes" ? <Heart24Regular /> : <Person24Regular />}
            title={title}
            description={
              section === "likes"
                ? "点赞过的评论或回复会出现在这里。"
                : "这位用户暂时没有公开的评论或回复。"
            }
          />
        );
      }
      return (
        <>
          <ActivityList items={data.activities} />
          <Pagination page={page} totalPages={Math.max(1, data.totalPages)} onChange={setPage} />
        </>
      );
    }

    // Standalone list pages (histories / saves / likes) are parsed from
    // `.horizontal-row` into `videos`, unlike the home preview sections.
    const list = data.videos;
    if (list.length === 0) {
      const empty =
        section === "histories"
          ? { icon: <History24Regular />, title: "还没有观看记录", description: "看过的影片会出现在这里。" }
          : section === "saves"
            ? { icon: <History24Regular />, title: "稍后观看列表还是空的", description: "把想看的影片先存起来吧。" }
            : { icon: <Heart24Regular />, title: "还没有点赞任何影片", description: "点赞的影片会出现在这里。" };
      return <EmptyState icon={empty.icon} title={empty.title} description={empty.description} />;
    }
    return (
      <>
        <VideoGrid items={list} />
        <Pagination page={page} totalPages={Math.max(1, data.totalPages)} onChange={setPage} />
      </>
    );
  };

  return (
    <div className="page user-page">
      <section className="user-profile-card">
        <div className="user-profile-main">
          <Avatar url={data.avatarUrl} name={data.name} size={96} />
          <div className="user-profile-info">
            <div className="user-profile-name-row">
              <h1 className="user-profile-name">{data.name || "Hanime1 用户"}</h1>
              {ownProfile ? <span className="user-profile-self">这是你</span> : null}
            </div>
            <div className="user-profile-id">@{data.userId || id}</div>
            <div className="user-profile-stats">
              <span className="user-profile-stat">
                <strong>{formatCount(data.subscriberCount)}</strong> 位订阅者
              </span>
              <span className="user-profile-stat">
                <strong>{formatCount(data.videoCount)}</strong> 部影片
              </span>
            </div>
          </div>
        </div>
        <div className="user-profile-actions">
          {!ownProfile && data.canSubscribe ? (
            <button
              type="button"
              className={`btn ${data.isSubscribed ? "btn-secondary" : "btn-primary"}`}
              disabled={busySubscribe}
              onClick={() => void toggleSubscribe()}
            >
              {busySubscribe ? <Spinner size="extra-tiny" /> : null}
              {data.isSubscribed ? "已订阅" : "订阅"}
            </button>
          ) : null}
          <button type="button" className="btn btn-secondary" onClick={() => void shareProfile()}>
            分享主页
          </button>
        </div>
      </section>

      <nav className="user-tabs" role="tablist" aria-label="用户主页分区">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={section === tab.id}
            className={`user-tab${section === tab.id ? " is-active" : ""}`}
            onClick={() => changeSection(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      {section !== "home" ? (
        <div className="user-list-toolbar">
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
          {section === "likes" || section === "comments" ? (
            <label className="inline-field">
              <span className="inline-field-label">类型</span>
              <select
                className="select select-sm"
                value={sub}
                onChange={(event) => {
                  setPage(1);
                  setSub(event.target.value);
                }}
              >
                {(section === "likes" ? LIKES_SUB_OPTIONS : COMMENTS_SUB_OPTIONS).map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <button
            type="button"
            className="btn btn-secondary btn-sm user-refresh"
            disabled={loading}
            onClick={() => setReloadTick((n) => n + 1)}
          >
            {loading ? <Spinner size="extra-tiny" /> : <ArrowClockwise24Regular />}
            刷新
          </button>
        </div>
      ) : null}

      <div className={`user-content${loading ? " is-refreshing" : ""}`}>{renderContent()}</div>
    </div>
  );
}
