import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Play24Filled, Search24Regular, Sparkle24Regular } from "@fluentui/react-icons";
import { api, errorMessage, type HomePage as HomeData } from "../api";
import { CardRow, EmptyState, ErrorPanel, LoadingBlock } from "../components/ui";

type ListKey =
  | "latestHanime"
  | "latestRelease"
  | "ecchiAnime"
  | "shortEpisodeAnime"
  | "twoPointFiveDAnime"
  | "threeDcg"
  | "motionAnime"
  | "twoDAnime"
  | "aiGenerated"
  | "mmd"
  | "cosplay"
  | "watchingNow"
  | "newAnimeTrailer";

const SECTIONS: { key: ListKey; title: string }[] = [
  { key: "latestHanime", title: "最新视频" },
  { key: "latestRelease", title: "最新发行" },
  { key: "ecchiAnime", title: "情色动画" },
  { key: "shortEpisodeAnime", title: "短片动画" },
  { key: "twoPointFiveDAnime", title: "2.5D 动画" },
  { key: "threeDcg", title: "3DCG" },
  { key: "motionAnime", title: "动态漫画" },
  { key: "twoDAnime", title: "2D 动画" },
  { key: "aiGenerated", title: "AI 生成" },
  { key: "mmd", title: "MMD" },
  { key: "cosplay", title: "Cosplay" },
  { key: "watchingNow", title: "正在观看" },
  { key: "newAnimeTrailer", title: "新番预告" },
];

export default function HomePage() {
  const [data, setData] = useState<HomeData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api.getHome());
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading && !data) {
    return (
      <div className="page">
        <LoadingBlock label="正在加载首页…" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="page">
        <ErrorPanel message={error} onRetry={() => void load()} />
      </div>
    );
  }

  if (!data) return null;

  const banner = data.banner;
  const sections = SECTIONS.map((section) => ({ title: section.title, items: data[section.key] })).filter(
    (section) => section.items.length > 0,
  );

  return (
    <div className="page home-page">
      {error ? (
        <div className="home-inline-error">
          <ErrorPanel message={error} onRetry={() => void load()} />
        </div>
      ) : null}

      <section className="hero">
        {banner?.picUrl ? (
          <img
            className="hero-img"
            src={banner.picUrl}
            alt=""
            referrerPolicy="no-referrer"
            draggable={false}
            onError={(event) => {
              event.currentTarget.style.display = "none";
            }}
          />
        ) : null}
        <div className="hero-shade" />
        <div className="hero-content">
          <span className="hero-eyebrow">
            <Sparkle24Regular /> 今日推荐
          </span>
          <h1 className="hero-title">{banner?.title || "Han1meViewer"}</h1>
          <p className="hero-desc">
            {banner?.description ||
              "Tauri 2 · WebView2 / WKWebView · Rust 原生桌面客户端，为你带来流畅的 Hanime1 浏览与播放体验。"}
          </p>
          <div className="hero-actions">
            {banner?.videoCode ? (
              <Link to={`/video/${encodeURIComponent(banner.videoCode)}`} className="btn btn-primary btn-lg">
                <Play24Filled /> 播放
              </Link>
            ) : null}
            <Link to="/search" className="btn btn-ghost btn-lg">
              <Search24Regular /> 发现更多
            </Link>
          </div>
        </div>
      </section>

      {sections.length === 0 ? (
        <EmptyState
          title="首页暂时没有内容"
          description="站点可能调整了页面结构，或当前网络无法获取内容。可以稍后重试。"
          action={
            <button type="button" className="btn btn-primary" onClick={() => void load()}>
              重新加载
            </button>
          }
        />
      ) : (
        sections.map((section) => <CardRow key={section.title} title={section.title} items={section.items} />)
      )}
    </div>
  );
}
