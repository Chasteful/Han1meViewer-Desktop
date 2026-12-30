import { memo, useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { Link } from "react-router-dom";
import { Spinner } from "@fluentui/react-components";
import {
  Alert24Regular,
  ArrowClockwise24Regular,
  ChevronLeft24Regular,
  ChevronRight24Regular,
  FolderOpen24Regular,
  Image24Regular,
  Play24Filled,
  ThumbLike16Regular,
} from "@fluentui/react-icons";
import type { HanimeInfo } from "../api";

// ---------------------------------------------------------------------------------------------
// Avatar / Cover
// ---------------------------------------------------------------------------------------------

export function Avatar({
  url,
  name,
  size = 36,
}: {
  url?: string;
  name?: string;
  size?: number;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  const initial = (name ?? "?").trim().charAt(0).toUpperCase() || "?";
  return (
    <div
      className="avatar"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }}
      aria-label={name ?? "头像"}
    >
      {url && !failed ? (
        <img
          src={url}
          alt={name ?? "头像"}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : (
        <span>{initial}</span>
      )}
    </div>
  );
}

export function Cover({ src, alt }: { src?: string; alt: string }) {
  // Remember which URL failed instead of a boolean + effect: no extra state update on every
  // mount, and a new src automatically gets another chance.
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (!src || failedSrc === src) {
    return (
      <div className="cover-fallback" aria-hidden="true">
        <Image24Regular  />
      </div>
    );
  }
  return (
    <img
      className="cover-img"
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailedSrc(src)}
    />
  );
}

// ---------------------------------------------------------------------------------------------
// Video card
// ---------------------------------------------------------------------------------------------

/** Port of WinUI3 `format_count`: 12345 -> "1.2万", 123456789 -> "1.2亿". */
export function formatCount(count: number): string {
  if (count >= 100_000_000) return `${(count / 100_000_000).toFixed(1)}亿`;
  if (count >= 10_000) return `${(count / 10_000).toFixed(1)}万`;
  return String(count);
}

// The site normally sends an already-formatted string such as "6.2万次"; only reformat bare
// numbers (optionally with thousands separators) so localized text is left untouched.
function formatViews(views: string): string {
  const trimmed = views.trim();
  if (!/^\d[\d,]*$/.test(trimmed)) return trimmed;
  const count = Number(trimmed.replace(/,/g, ""));
  return Number.isFinite(count) ? `${formatCount(count)}次` : trimmed;
}

// Cards are pure functions of their item: memo keeps them untouched while the user types in
// the search box or other page-level state changes, and across unchanged result lists.
export const VideoCard = memo(function VideoCard({
  item,
  footer,
  showArtist = true,
}: {
  item: HanimeInfo;
  footer?: ReactNode;
  showArtist?: boolean;
}) {
  const sub = item.currentArtist || item.genre || "";
  const credits = [showArtist ? sub : "", item.uploadTime ?? ""].filter(Boolean).join(" · ");
  const views = item.views ? formatViews(item.views) : "";
  return (
    <article className="video-card">
      <Link
        to={`/video/${encodeURIComponent(item.videoCode)}`}
        className="video-card-link"
        aria-label={item.title}
      >
        <div className="card-cover">
          <Cover src={item.coverUrl} alt={item.title} />
          <div className="card-cover-shade" />
          {item.duration ? <span className="duration-badge">{item.duration}</span> : null}
          {item.likeRate || views ? (
            <span className="card-badges">
              {item.likeRate ? (
                <span className="card-badge" title={`点赞率 ${item.likeRate}`}>
                  <ThumbLike16Regular /> {item.likeRate}
                </span>
              ) : null}
              {views ? (
                <span className="card-badge" title={item.views}>
                  {views}
                </span>
              ) : null}
            </span>
          ) : null}
          <span className="card-play" aria-hidden="true">
            <Play24Filled  />
          </span>
        </div>
        <h3 className="card-title" title={item.title}>
          {item.title}
        </h3>
        <div className="card-meta">
          {credits ? (
            <span className="card-credits" title={credits}>
              {credits}
            </span>
          ) : null}
        </div>
      </Link>
      {footer ? <div className="card-footer">{footer}</div> : null}
    </article>
  );
});

export function VideoGrid({ items, footer }: { items: HanimeInfo[]; footer?: (item: HanimeInfo) => ReactNode }) {
  return (
    <div className="video-grid">
      {items.map((item) => (
        <VideoCard key={item.videoCode + (item.playlistItemId ?? "")} item={item} footer={footer?.(item)} />
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Horizontal card rail
// ---------------------------------------------------------------------------------------------

export function CardRow({ title, items }: { title: string; items: HanimeInfo[] }) {
  const railRef = useRef<HTMLDivElement>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const update = useCallback(() => {
    const el = railRef.current;
    if (!el) return;
    setCanLeft(el.scrollLeft > 4);
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    update();
    const el = railRef.current;
    if (!el) return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    const frame = window.requestAnimationFrame(update);
    return () => {
      ro.disconnect();
      window.cancelAnimationFrame(frame);
    };
  }, [update, items]);

  const scrollBy = (direction: 1 | -1) => {
    const el = railRef.current;
    if (!el) return;
    el.scrollBy({ left: direction * Math.max(el.clientWidth * 0.8, 240), behavior: "smooth" });
  };

  return (
    <section className="card-row">
      <div className="section-header">
        <h2 className="section-title">{title}</h2>
        <div className="rail-controls">
          <button
            type="button"
            className="icon-button rail-arrow"
            aria-label="向左滚动"
            disabled={!canLeft}
            onClick={() => scrollBy(-1)}
          >
            <ChevronLeft24Regular />
          </button>
          <button
            type="button"
            className="icon-button rail-arrow"
            aria-label="向右滚动"
            disabled={!canRight}
            onClick={() => scrollBy(1)}
          >
            <ChevronRight24Regular />
          </button>
        </div>
      </div>
      <div className="card-rail" ref={railRef} onScroll={update}>
        {items.map((item) => (
          <div className="rail-item" key={item.videoCode}>
            <VideoCard item={item} />
          </div>
        ))}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// States
// ---------------------------------------------------------------------------------------------

export function LoadingBlock({ label = "正在加载…" }: { label?: string }) {
  return (
    <div className="loading-block" role="status">
      <Spinner label={label} />
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <div className="empty-icon">{icon ?? <FolderOpen24Regular />}</div>
      <div className="empty-title">{title}</div>
      {description ? <div className="empty-desc">{description}</div> : null}
      {action ? <div className="empty-action">{action}</div> : null}
    </div>
  );
}

export function ErrorPanel({
  message,
  onRetry,
  retryLabel = "重试",
}: {
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  return (
    <div className="error-panel" role="alert">
      <div className="error-icon">
        <Alert24Regular />
      </div>
      <div className="error-body">
        <div className="error-title">加载失败</div>
        <div className="error-message">{message}</div>
      </div>
      {onRetry ? (
        <button type="button" className="btn btn-secondary" onClick={onRetry}>
          <ArrowClockwise24Regular /> {retryLabel}
        </button>
      ) : null}
    </div>
  );
}

export function InlineError({ message }: { message: string }) {
  return (
    <div className="inline-error" role="alert">
      <Alert24Regular /> <span>{message}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Pagination
// ---------------------------------------------------------------------------------------------

function pageWindow(page: number, total: number): (number | "gap")[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages: (number | "gap")[] = [1];
  const start = Math.max(2, page - 1);
  const end = Math.min(total - 1, page + 1);
  if (start > 2) pages.push("gap");
  for (let p = start; p <= end; p += 1) pages.push(p);
  if (end < total - 1) pages.push("gap");
  pages.push(total);
  return pages;
}

export function Pagination({
  page,
  totalPages,
  onChange,
}: {
  page: number;
  totalPages: number;
  onChange: (page: number) => void;
}) {
  if (totalPages <= 1) return null;
  const target = Math.min(Math.max(page, 1), totalPages);
  return (
    <nav className="pagination" aria-label="分页">
      <button
        type="button"
        className="btn btn-secondary page-step"
        disabled={target <= 1}
        onClick={() => onChange(target - 1)}
      >
        <ChevronLeft24Regular /> 上一页
      </button>
      <div className="page-numbers">
        {pageWindow(target, totalPages).map((p, index) =>
          p === "gap" ? (
            <span className="page-gap" key={`gap-${index}`}>
              …
            </span>
          ) : (
            <button
              type="button"
              key={p}
              className={`page-number${p === target ? " active" : ""}`}
              aria-current={p === target ? "page" : undefined}
              onClick={() => {
                if (p !== target) onChange(p);
              }}
            >
              {p}
            </button>
          ),
        )}
      </div>
      <button
        type="button"
        className="btn btn-secondary page-step"
        disabled={target >= totalPages}
        onClick={() => onChange(target + 1)}
      >
        下一页 <ChevronRight24Regular />
      </button>
    </nav>
  );
}

// ---------------------------------------------------------------------------------------------
// Page header
// ---------------------------------------------------------------------------------------------

export function PageHeader({
  title,
  subtitle,
  actions,
  style,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  style?: CSSProperties;
}) {
  return (
    <header className="page-header" style={style}>
      <div>
        <h1 className="page-title">{title}</h1>
        {subtitle ? <p className="page-subtitle">{subtitle}</p> : null}
      </div>
      {actions ? <div className="page-header-actions">{actions}</div> : null}
    </header>
  );
}
