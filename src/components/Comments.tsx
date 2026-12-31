import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  api,
  errorMessage,
  type CommentPage,
  type CommentReaction,
  type VideoComment,
} from "../api";
import { Spinner } from "@fluentui/react-components";
import { useApp } from "../state";
import { Avatar, EmptyState, ErrorPanel } from "./ui";

const MAX_COMMENT_LENGTH = 1000;

type Session = { csrfToken?: string; userId?: string };

export function updateReaction(items: VideoComment[], apply: (comment: VideoComment) => VideoComment): VideoComment[] {
  return items.map((comment) => {
    const updated = apply(comment);
    return { ...updated, replies: updated.replies ? updateReaction(updated.replies, apply) : undefined };
  });
}

export function reactionLabel(comment: VideoComment): string {
  // The site shows the net score (likes minus dislikes), which may be negative.
  return `赞 ${comment.action?.likesSum ?? 0}`;
}

export function mergeOlderComments(items: VideoComment[], incoming: VideoComment[]): VideoComment[] {
  const seenIds = new Set(items.flatMap((comment) => comment.id ? [comment.id] : []));
  const seenKeys = new Set(items.map((comment) => comment.key));
  return [...items, ...incoming.filter((comment) => {
    if ((comment.id && seenIds.has(comment.id)) || seenKeys.has(comment.key)) return false;
    if (comment.id) seenIds.add(comment.id);
    seenKeys.add(comment.key);
    return true;
  })];
}

export function nextReaction(action: CommentReaction, positive: boolean): CommentReaction {
  const next = { ...action, isPositive: positive };
  if (positive) {
    if (action.liked) {
      return { ...next, liked: false, likesCount: Math.max(0, action.likesCount - 1), likesSum: action.likesSum - 1 };
    }
    if (action.disliked) {
      return { ...next, liked: true, disliked: false, likesSum: action.likesSum + 2 };
    }
    return { ...next, liked: true, likesCount: action.likesCount + 1, likesSum: action.likesSum + 1 };
  }
  if (action.disliked) {
    return { ...next, disliked: false, likesCount: Math.max(0, action.likesCount - 1), likesSum: action.likesSum + 1 };
  }
  if (action.liked) {
    return { ...next, liked: false, disliked: true, likesSum: action.likesSum - 2 };
  }
  return { ...next, disliked: true, likesCount: action.likesCount + 1, likesSum: action.likesSum - 1 };
}

export function postedReply(parent: VideoComment, reply: VideoComment): VideoComment {
  if (parent.replies) {
    const children = parent.replies;
    const exists = children.some((item) => item.key === reply.key || (reply.id !== undefined && item.id === reply.id));
    const updated = exists ? children : [...children, reply];
    const count = parent.replyCount + (exists ? 0 : 1);
    return {
      ...parent, replies: updated,
      replyCount: Math.max(count, updated.length),
      hasMoreReplies: parent.hasMoreReplies || updated.length < count,
    };
  }
  return { ...parent, hasMoreReplies: true, replyCount: parent.replyCount + 1 };
}

function ReplyBox({ parentId, identity, onDone, onCancel }: {
  parentId: string;
  identity: Session;
  onDone: (parentId: string, result: Awaited<ReturnType<typeof api.replyComment>>) => boolean | Promise<boolean>;
  onCancel: () => void;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const content = text.trim();
    if (!content || busy || !identity.csrfToken) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.replyComment({ parentId, csrfToken: identity.csrfToken, text: content });
      if (await onDone(parentId, result) && alive.current) setText("");
    } catch (err) {
      if (alive.current) setError(errorMessage(err));
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  return (
    <form className="comment-reply-box" onSubmit={submit}>
      <label className="sr-only" htmlFor={`reply-comment-${parentId}`}>回复评论</label>
      <textarea
        id={`reply-comment-${parentId}`}
        value={text}
        onChange={(event) => setText(Array.from(event.target.value).slice(0, MAX_COMMENT_LENGTH).join(""))}
        disabled={busy}
        required
        maxLength={MAX_COMMENT_LENGTH}
        rows={2}
        placeholder="写下你的回复…"
        autoFocus
      />
      {error ? <p className="comment-error" role="alert">{error}</p> : null}
      <div className="comment-actions">
        <button className="btn btn-primary btn-sm" type="submit" disabled={busy || !text.trim() || !identity.csrfToken}>{busy ? "发送中…" : "发送回复"}</button>
        <span className="comment-count">{Array.from(text).length} / {MAX_COMMENT_LENGTH} 字</span>
        <button className="btn btn-secondary btn-sm" type="button" onClick={onCancel} disabled={busy}>取消</button>
      </div>
    </form>
  );
}

function CommentRow({ comment, depth, identity, onLogin, onUpdate }: {
  comment: VideoComment;
  depth: number;
  identity: Session;
  onLogin: () => void;
  onUpdate: (apply: (comment: VideoComment) => VideoComment) => void;
}) {
  const { showToast } = useApp();
  const [replying, setReplying] = useState(false);
  const [loadingReplies, setLoadingReplies] = useState(false);
  const [repliesOpen, setRepliesOpen] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);
  const [reactionError, setReactionError] = useState<string | null>(null);
  const [rating, setRating] = useState(false);
  const alive = useRef(true);
  const inFlight = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const replies = comment.replies;
  const id = comment.id;
  const replyTarget = comment.replyTargetId ?? id;
  const localKey = comment.key;

  const fetchReplies = async () => {
    if (!replyTarget || inFlight.current) return;
    inFlight.current = true;
    setLoadingReplies(true);
    setReplyError(null);
    try {
      const next = await api.getCommentReplies(replyTarget);
      if (!alive.current) return;
      onUpdate((item) => item.key === localKey ? { ...item, replies: next, replyCount: Math.max(item.replyCount, next.length) } : item);
      setRepliesOpen(true);
    } catch (err) {
      if (alive.current) setReplyError(errorMessage(err));
    } finally {
      inFlight.current = false;
      if (alive.current) setLoadingReplies(false);
    }
  };
  const toggleReplies = async () => {
    if (!replyTarget || inFlight.current) return;
    if (replies) {
      setRepliesOpen((open) => !open);
      return;
    }
    await fetchReplies();
  };
  const rate = async (positive: boolean) => {
    if (!comment.action || rating) return;
    if (!identity.csrfToken) { onLogin(); return; }
    const snapshot = comment.action;
    const next = nextReaction(snapshot, positive);
    const target = snapshot.foreignId;
    setRating(true);
    setReactionError(null);
    onUpdate((item) => item.action?.foreignId === target ? { ...item, action: next } : item);
    try {
      const result = await api.likeComment({ csrfToken: identity.csrfToken, action: snapshot, isPositive: positive });
      onUpdate((item) => item.action?.foreignId === target ? {
        ...item, action: {
          ...snapshot, liked: result.liked, disliked: result.disliked,
          likesCount: Math.max(0, result.likesCount), likesSum: result.likesSum, isPositive: positive,
        },
      } : item);
    } catch (err) {
      onUpdate((item) => item.action?.foreignId === target ? { ...item, action: snapshot } : item);
      if (alive.current) {
        const message = errorMessage(err);
        setReactionError(message);
        showToast(message, "error");
      }
    } finally {
      if (alive.current) setRating(false);
    }
  };
  return (
      <li className={`comment-row${depth ? " is-reply" : ""}`}>
      <Avatar url={comment.avatarUrl} name={comment.username || "匿名"} size={depth ? 28 : 36} />
      <div className="comment-body">
        <div className="comment-meta">
          <strong className="comment-author">{comment.username || "匿名"}</strong>
          {comment.date ? <span>{comment.date}</span> : null}
        </div>
        <p className="comment-content">{comment.content}</p>
        {reactionError ? <p className="comment-error" role="alert">{reactionError}</p> : null}
        <div className="comment-actions">
          {comment.action ? (
            <>
              <button type="button" className={`btn btn-sm comment-rate${comment.action.liked ? " is-active" : ""}`} aria-label={reactionLabel(comment)} aria-pressed={comment.action.liked} aria-busy={rating} disabled={rating} onClick={() => void rate(true)}>
                <span className="material-symbols-outlined" aria-hidden="true">thumb_up</span>
                <span>{comment.action.likesSum ?? 0}</span>
              </button>
              <button type="button" className={`btn btn-sm comment-rate${comment.action.disliked ? " is-active is-down" : ""}`} aria-label="踩" aria-pressed={comment.action.disliked} aria-busy={rating} disabled={rating} onClick={() => void rate(false)}>
                <span className="material-symbols-outlined" aria-hidden="true">thumb_down</span>
              </button>
            </>
          ) : null}
          {replyTarget && depth === 0 ? (
          <button type="button" className="comment-rate btn btn-sm" disabled={rating || loadingReplies} onClick={() => { if (!identity.csrfToken) { onLogin(); return; } setReplying((value) => !value); }}>回复</button>
          ) : null}
          {replyTarget && (comment.replyCount > 0 || comment.hasMoreReplies) && !comment.replies ? (
            <button type="button" className="comment-rate btn btn-sm" onClick={() => void toggleReplies()} disabled={loadingReplies}>{loadingReplies ? "加载中…" : `查看 ${comment.replyCount || 1} 条回复`}</button>
          ) : null}
          {replyTarget && replies && replies.length > 0 ? (
            <button type="button" className="comment-rate btn btn-sm" onClick={() => void toggleReplies()} disabled={loadingReplies} aria-expanded={repliesOpen}>{repliesOpen ? "收起回复" : `查看 ${comment.replyCount || replies.length} 条回复`}</button>
          ) : null}
        </div>
        {replyError ? <p className="comment-error" role="alert">{replyError}</p> : null}
        {replying && replyTarget ? <ReplyBox parentId={replyTarget} identity={identity} onCancel={() => setReplying(false)} onDone={(parentId, result) => {
          const next = result.comment;
          const key = next?.id ?? next?.key;
          setReplying(false);
          setReplyError(null);
          setRepliesOpen(true);
          if (next && key) {
            onUpdate((item) => item.key === localKey ? postedReply(item, next) : item);
            showToast("回复已发布", "success");
            if (!replies) void fetchReplies();
          } else {
            // The server accepted the reply but did not return a card we can identify.
            // Reload the authoritative reply list rather than appending a guessed entry.
            onUpdate((item) => item.key === localKey ? { ...item, replyCount: item.replyCount + 1, hasMoreReplies: true } : item);
            showToast("回复已提交，正在刷新回复。", "success");
            void fetchReplies();
          }
          return true;
        }} /> : null}
        {repliesOpen && replies && replies.length > 0 ? <ReplyList replies={replies} identity={identity} onLogin={onLogin} onUpdate={onUpdate} /> : null}
      </div>
    </li>
  );
}

function ReplyList({ replies, identity, onLogin, onUpdate }: {
  replies: VideoComment[];
  identity: Session;
  onLogin: () => void;
  onUpdate: (apply: (comment: VideoComment) => VideoComment) => void;
}) {
  return <ul className="comment-replies">{replies.map((reply) => (
    <CommentRow key={reply.key} comment={reply} depth={1} identity={identity} onLogin={onLogin} onUpdate={onUpdate} />
  ))}</ul>;
}

export default function Comments({ videoCode, token: initialToken, userId: initialUserId, count, onTotalChange }: {
  videoCode: string;
  token?: string;
  userId?: string;
  count: number;
  onTotalChange?: (total: number) => void;
}) {
  const { session, setLoginDialogOpen, showToast } = useApp();
  const [items, setItems] = useState<VideoComment[]>([]);
  const [page, setPage] = useState<CommentPage | null>(null);
  const [token, setToken] = useState(initialToken);
  const [userId, setUserId] = useState(initialUserId);
  const [total, setTotal] = useState(count);
  const [loading, setLoading] = useState(true);
  const [moreBusy, setMoreBusy] = useState(false);
  const [posting, setPosting] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const alive = useRef(true);
  const nextOffset = useRef<number | undefined>(undefined);
  const [reloadNonce, setReloadNonce] = useState(0);
  const moreGate = useRef(false);
  const moreRequest = useRef(0);
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const revision = useRef(0);
  const sessionUser = useRef(session.userId);
  const authorId = userId || initialUserId;
  const initialSession = useRef({ token: initialToken, userId: initialUserId });
  useEffect(() => {
    if (initialSession.current.token === initialToken && initialSession.current.userId === initialUserId) return;
    initialSession.current = { token: initialToken, userId: initialUserId };
    if (initialToken) setToken(initialToken);
    if (initialUserId) setUserId(initialUserId);
  }, [initialToken, initialUserId]);
  useEffect(() => { setTotal(count); }, [count]);

  const commitPage = useCallback((result: CommentPage, replace: boolean, previous: CommentPage | null) => {
    if (result.csrfToken) setToken(result.csrfToken);
    if (result.userId) setUserId(result.userId);
    if (replace) {
      setPage(result);
      setItems(result.items);
      setTotal(result.totalCount ?? count);
    } else {
      setPage((current) => ({
        ...result, items: mergeOlderComments(current?.items ?? previous?.items ?? [], result.items),
        totalCount: result.totalCount ?? current?.totalCount ?? previous?.totalCount,
      }));
      setItems((previous) => mergeOlderComments(previous, result.items));
    }
  }, [count]);

  const loadInitial = useCallback(async () => {
    const currentRevision = ++revision.current;
    moreRequest.current += 1;
    moreGate.current = false;
    setMoreBusy(false);
    setLoading(true);
    setReady(false);
    setError(null);
    setMoreError(null);
    setItems([]);
    setPage(null);
    nextOffset.current = undefined;
    try {
      const result = await api.getComments(videoCode);
      if (!alive.current || currentRevision !== revision.current) return;
      commitPage(result, true, null);
      nextOffset.current = result.hasMore && result.nextOffset !== undefined && result.nextOffset > 0 ? result.nextOffset : undefined;
      if (result.hasMore && nextOffset.current === undefined) setMoreError("无法加载下一页，请刷新评论后重试。");
    } catch (err) {
      if (alive.current && currentRevision === revision.current) setError(errorMessage(err));
    } finally {
      if (alive.current && revision.current === currentRevision) {
        setLoading(false);
        setReady(true);
      }
    }
  }, [videoCode, commitPage]);

  useEffect(() => {
    alive.current = true;
    void loadInitial();
    return () => { alive.current = false; revision.current += 1; moreRequest.current += 1; };
  }, [loadInitial]);
  useEffect(() => {
    if (sessionUser.current === session.userId) return;
    sessionUser.current = session.userId;
    void loadInitial();
  }, [session.userId, loadInitial]);

  const loadMore = async () => {
    if (loading || posting || moreGate.current || !page?.hasMore || nextOffset.current === undefined) return;
    moreGate.current = true;
    const currentMore = ++moreRequest.current;
    const currentRevision = revision.current;
    const currentPage = page;
    setMoreBusy(true);
    setMoreError(null);
    const offset = nextOffset.current;
    try {
      const result = await api.getComments(videoCode, offset);
      if (!alive.current || currentRevision !== revision.current || currentMore !== moreRequest.current) return;
      commitPage(result, false, currentPage);
      const next = result.nextOffset;
      if (result.hasMore && next !== undefined && next > offset) nextOffset.current = next;
      else nextOffset.current = undefined;
      if (result.hasMore && nextOffset.current === undefined) setMoreError("无法加载下一页，请刷新评论后重试。");
    } catch (err) {
      if (alive.current && currentRevision === revision.current && currentMore === moreRequest.current) setMoreError(errorMessage(err));
    } finally {
      if (currentMore === moreRequest.current) {
        moreGate.current = false;
        if (alive.current) setMoreBusy(false);
      }
    }
  };
  useEffect(() => {
    const target = loadMoreRef.current;
    if (!target || !page?.hasMore || nextOffset.current === undefined || moreError) return;
    const observer = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) void loadMore(); }, { rootMargin: "240px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [loading, page, moreBusy, page?.hasMore, moreError]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = useCallback((apply: (comment: VideoComment) => VideoComment) => {
    setItems((previous) => updateReaction(previous, apply));
    setPage((previous) => previous ? { ...previous, items: updateReaction(previous.items, apply) } : previous);
  }, []);
  useEffect(() => { if (ready) onTotalChange?.(total); }, [ready, total, onTotalChange]);
  const requireLogin = () => { if (!session.userId || !token || !userId) { setLoginDialogOpen(true); return false; } return true; };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (posting || loading || moreGate.current) return;
    const content = draft.trim();
    if (!content) return;
    if (!requireLogin() || !token || !userId || session.userId !== userId) return;
    setPosting(true);
    let succeeded = false;
    try {
      const result = await api.postComment({ videoCode, csrfToken: token, userId, text: content });
      if (!alive.current) return;
      if (result.csrfToken) setToken(result.csrfToken);
      if (result.userId) setUserId(result.userId);
      const next = result.comment;
      if (next) {
        const incoming = (list: VideoComment[]) => list.some((item) => (next.id && item.id === next.id) || item.key === next.key) ? list : [next, ...list];
        setItems(incoming);
        setPage((current) => current ? { ...current, items: incoming(current.items) } : current);
      }
      succeeded = true;
      setTotal((value) => result.commentCount ?? value + (next ? 1 : 0));
      setDraft("");
      if (!next) {
        void loadInitial();
      }
      showToast(next ? "评论已发布" : "评论已提交，正在刷新评论。", "success");
    } catch (err) { showToast(errorMessage(err), "error"); }
    finally {
      setPosting(false);
      if (succeeded) setReloadNonce((value) => value + 1);
    }
  };

  return (
    <section className="comments-panel" aria-labelledby="comments-title">
      <h2 className="sr-only" id="comments-title">评论</h2>
      <div className="comments-heading">
        <button type="button" className="btn btn-secondary btn-sm comment-refresh" disabled={loading || posting || moreGate.current} onClick={() => void loadInitial()}>
          {loading ? "加载中…" : "刷新评论"}
        </button>
      </div>
      {ready ? <form className="comment-compose" onSubmit={submit}>
        {session.userId && authorId && session.userId !== authorId ? <p className="comment-notice">当前账号与评论会话不一致，刷新此页或重新登录后再发表评论。</p> : null}
        {!session.userId ? (
          <div className="comment-notice"><span>登录后可发表评论、回复和评分。</span><button className="link-button" type="button" onClick={() => setLoginDialogOpen(true)}>登录</button></div>
        ) : null}
        {session.userId && token && userId ? <><label className="sr-only" htmlFor="comment-draft">评论内容</label><textarea id="comment-draft" value={draft} onChange={(event) => setDraft(Array.from(event.target.value).slice(0, MAX_COMMENT_LENGTH).join(""))} placeholder="说点什么…" rows={3} disabled={posting || session.userId !== userId} />
          <div className="comment-actions"><span className="comment-count">{Array.from(draft).length} / {MAX_COMMENT_LENGTH} 字</span>
            <button type="submit" className="btn btn-primary" disabled={posting || !draft.trim() || session.userId !== userId}>{posting ? "发布中…" : "发表评论"}</button></div></> : !session.userId ? <div className="comment-notice">登录后即可发表评论。</div> : <div className="comment-notice">正在恢复评论会话…</div>}
      </form> : null}
      {loading ? <div className="comment-loading" aria-live="polite"><Spinner size="tiny" /> 正在加载评论…</div> : null}
      {error ? <ErrorPanel message={error} onRetry={() => void loadInitial()} /> : null}
      {!loading && !error && items.length === 0 ? <EmptyState title="还没有评论" description="来写第一条吧。" /> : null}
      <ul className="comment-list" aria-busy={loading}>
        {items.map((comment) => <CommentRow key={`${reloadNonce}:${comment.key}`} comment={comment} depth={0} identity={{ csrfToken: token, userId }} onLogin={() => setLoginDialogOpen(true)} onUpdate={update} />)}
      </ul>
      {moreError ? <div className="comment-more"><p className="comment-error" role="alert">{moreError}</p>{nextOffset.current !== undefined ? <button className="btn btn-secondary btn-sm" onClick={() => void loadMore()} disabled={moreBusy}>重试</button> : null}</div> : null}
      {!loading && !moreError && page?.hasMore && nextOffset.current !== undefined ? (
        <div ref={loadMoreRef} className="comment-more"><button type="button" className="btn btn-secondary btn-sm" disabled={moreBusy} onClick={() => void loadMore()}>{moreBusy ? "加载中…" : "加载更多评论"}</button></div>
      ) : null}
    </section>
  );
}
