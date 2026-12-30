import { invoke } from "@tauri-apps/api/core";

// ---------------------------------------------------------------------------------------------
// Types — mirror of src-tauri/src/models.rs (camelCase on the wire)
// ---------------------------------------------------------------------------------------------

export interface HanimeInfo {
  title: string;
  coverUrl: string;
  videoCode: string;
  duration?: string;
  views?: string;
  uploadTime?: string;
  genre?: string;
  currentArtist?: string;
  reviews?: string;
  likeRate?: string;
  playlistItemId?: string;
  itemType: number;
  isPlaying: boolean;
}

export interface Banner {
  title: string;
  description?: string;
  picUrl: string;
  videoCode?: string;
}

export interface HomePage {
  csrfToken?: string;
  username?: string;
  avatarUrl?: string;
  userId?: string;
  banner?: Banner;
  latestHanime: HanimeInfo[];
  latestRelease: HanimeInfo[];
  ecchiAnime: HanimeInfo[];
  shortEpisodeAnime: HanimeInfo[];
  twoPointFiveDAnime: HanimeInfo[];
  threeDcg: HanimeInfo[];
  motionAnime: HanimeInfo[];
  twoDAnime: HanimeInfo[];
  aiGenerated: HanimeInfo[];
  mmd: HanimeInfo[];
  cosplay: HanimeInfo[];
  watchingNow: HanimeInfo[];
  newAnimeTrailer: HanimeInfo[];
}

export interface VideoSource {
  quality: string;
  link: string;
  subtype?: string;
}

export interface VideoVersion {
  key: string;
  title: string;
  durationText?: string;
  videoUrls: VideoSource[];
}

export interface CommentReaction {
  foreignId: string;
  isPositive: boolean;
  likesCount: number;
  likesSum: number;
  liked: boolean;
  disliked: boolean;
  likedOptions?: Array<{ label: string; value: string; image?: string }>;
}

export interface VideoComment {
  key: string;
  id?: string;
  replyTargetId?: string;
  avatarUrl: string;
  username: string;
  date: string;
  content: string;
  isReply: boolean;
  replyCount: number;
  hasMoreReplies: boolean;
  action?: CommentReaction;
  replies?: VideoComment[];
}

export interface CommentPage {
  items: VideoComment[];
  csrfToken?: string;
  userId?: string;
  hasMore: boolean;
  nextOffset?: number;
  totalCount?: number;
}

export interface CommentPosted {
  comment?: VideoComment;
  parentId?: string;
  commentCount?: number;
  csrfToken?: string;
  userId?: string;
  message?: string;
}

export type CommentReactionResult = Pick<CommentReaction, "likesCount" | "likesSum" | "liked" | "disliked"> & {
  success: boolean;
};

export interface MyListInfo {
  code: string;
  title: string;
  isSelected: boolean;
}

export interface MyListState {
  isWatchLater: boolean;
  myListInfo: MyListInfo[];
}

export interface Playlist {
  playlistName?: string;
  video: HanimeInfo[];
}

export interface Artist {
  name: string;
  avatarUrl?: string;
  genre?: string;
  userId?: string;
}

export interface HanimeVideo {
  title: string;
  coverUrl: string;
  chineseTitle?: string;
  introduction?: string;
  uploadTime?: string;
  views?: string;
  videoUrls: VideoSource[];
  tags: string[];
  myList: MyListState;
  playlist?: Playlist;
  relatedHanimes: HanimeInfo[];
  artist?: Artist;
  favTimes?: number;
  isFav: boolean;
  unlikesCount?: number;
  isUnlike: boolean;
  csrfToken?: string;
  currentUserId?: string;
  originalComic?: string;
  commentCount?: number;
  versions: VideoVersion[];
  currentVersionKey?: string;
}

export interface SearchParams {
  page: number;
  query?: string;
  genre?: string;
  sort?: string;
  broad: boolean;
  date?: string;
  duration?: string;
  tags: string[];
  brands: string[];
}

export interface SearchResult {
  items: HanimeInfo[];
  totalPages: number;
  page: number;
}

export interface MyListResult {
  items: HanimeInfo[];
  description?: string;
  csrfToken?: string;
  maxPage: number;
}

export interface PlaylistSummary {
  listCode: string;
  title: string;
  total: number;
  coverUrl?: string;
}

export interface PlaylistsResult {
  playlists: PlaylistSummary[];
  csrfToken?: string;
  maxPage: number;
}

export interface UserAccount {
  csrfToken?: string;
  avatarUrl: string;
  username: string;
  email: string;
  userId: string;
  joinedLabel?: string;
  subscriberCount: number;
  videoCount: number;
  emailEditable: boolean;
}

export type UserSection =
  | "home"
  | "videos"
  | "playlists"
  | "histories"
  | "saves"
  | "likes"
  | "comments";

export interface UserActivityItem {
  videoCode: string;
  coverUrl: string;
  label: string;
  content: string;
  likesText: string;
  timeText: string;
  targetUrl: string;
  isReply: boolean;
}

export interface UserPage {
  userId: string;
  name: string;
  avatarUrl: string;
  subscriberCount: number;
  videoCount: number;
  videos: HanimeInfo[];
  playlists: PlaylistSummary[];
  histories: HanimeInfo[];
  saves: HanimeInfo[];
  likes: HanimeInfo[];
  activities: UserActivityItem[];
  csrfToken?: string;
  subscribeArtistId?: string;
  canSubscribe: boolean;
  isSubscribed: boolean;
  totalPages: number;
  page: number;
}

export interface SessionInfo {
  loggedIn: boolean;
  userId?: string;
  username?: string;
  avatarUrl?: string;
}

export interface Settings {
  baseUrl: string;
  theme: string;
  disableBlur: boolean;
  rememberProgress: boolean;
  preferredQuality: string;
}

export interface HistoryEntry {
  videoCode: string;
  title: string;
  coverUrl: string;
  artist?: string;
  duration?: string;
  positionSecs: number;
  durationSecs: number;
  updatedAt: number;
}

export interface HistoryInput {
  videoCode: string;
  title: string;
  coverUrl: string;
  artist?: string;
  duration?: string;
  positionSecs: number;
  durationSecs: number;
}

export interface LoginCheck {
  open: boolean;
  session: SessionInfo;
}

export interface VerifyCheck {
  open: boolean;
  verified: boolean;
}

export interface OptionItem {
  label: string;
  value: string;
}

export interface TagGroup {
  group: string;
  items: OptionItem[];
}

export interface SearchOptions {
  genres: OptionItem[];
  avGenres: OptionItem[];
  sort: OptionItem[];
  dates: OptionItem[];
  durations: OptionItem[];
  tags: TagGroup[];
  brands: OptionItem[];
}

export const DEFAULT_SETTINGS: Settings = {
  baseUrl: "https://hanime1.me",
  theme: "system",
  disableBlur: true,
  rememberProgress: true,
  preferredQuality: "auto",
};

// ---------------------------------------------------------------------------------------------
// Error helpers — backend errors arrive as `{ code, message }`
// ---------------------------------------------------------------------------------------------

export function errorMessage(error: unknown): string {
  if (typeof error === "string") {
    return error.trim() || "发生未知错误，请稍后重试。";
  }
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) {
      return message.trim();
    }
  }
  return "发生未知错误，请稍后重试。";
}

export function errorCode(error: unknown): string {
  if (error && typeof error === "object" && "code" in error) {
    return String((error as { code?: unknown }).code ?? "");
  }
  return "";
}

// ---------------------------------------------------------------------------------------------
// Command wrappers
// ---------------------------------------------------------------------------------------------

/**
 * Cloudflare verification.
 *
 * hanime1.me answers plain HTTP clients with `403` + `cf-mitigated: challenge`. The Rust
 * backend maps that to the error code `cloudflare`. When a command fails like this we open
 * the WebView2 verification window, wait until it has passed the challenge (the backend
 * stores Cloudflare clearance into the reqwest cookie jar and probes the site), then retry the
 * original command once. Concurrent callers share one verification session.
 */
let verifyPromise: Promise<boolean> | null = null;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function verifyInWebView(): Promise<boolean> {
  try {
    await invoke<void>("open_verify_window");
  } catch {
    return false;
  }
  const deadline = Date.now() + 10 * 60 * 1000;
  while (Date.now() < deadline) {
    await sleep(1200);
    let status: VerifyCheck;
    try {
      status = await invoke<VerifyCheck>("check_verify_window");
    } catch {
      return false;
    }
    if (status.verified) return true;
    if (!status.open) return false;
  }
  return false;
}

function ensureVerified(): Promise<boolean> {
  if (!verifyPromise) {
    verifyPromise = verifyInWebView().finally(() => {
      verifyPromise = null;
    });
  }
  return verifyPromise;
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return args === undefined ? await invoke<T>(cmd) : await invoke<T>(cmd, args);
  } catch (error) {
    if (errorCode(error) !== "cloudflare") throw error;
    const verified = await ensureVerified();
    if (!verified) throw error;
    return args === undefined ? await invoke<T>(cmd) : await invoke<T>(cmd, args);
  }
}

export const api = {
  getSettings: () => call<Settings>("get_settings"),
  saveSettings: (settings: Settings) => call<Settings>("save_settings", { settings }),
  getSession: () => call<SessionInfo>("get_session"),
  getSearchOptions: () => call<SearchOptions>("get_search_options"),

  getHome: () => call<HomePage>("get_home"),
  search: (params: SearchParams) => call<SearchResult>("search", { params }),
  getVideo: (videoCode: string) => call<HanimeVideo>("get_video", { videoCode }),

  setFavorite: (args: { videoCode: string; isFav: boolean; csrfToken: string; userId?: string }) =>
    call<void>("set_favorite", args),
  setMyList: (args: { listCode: string; videoCode: string; checked: boolean; csrfToken: string }) =>
    call<void>("set_my_list", args),
  createPlaylist: (args: { videoCode: string; title: string; description: string; csrfToken: string }) =>
    call<void>("create_playlist", args),
  deletePlaylistItem: (itemId: string, csrfToken: string) =>
    call<void>("delete_playlist_item", { itemId, csrfToken }),
  deleteOnlineHistory: (videoCode: string, csrfToken: string) =>
    call<void>("delete_online_history", { videoCode, csrfToken }),

  getMyList: (kind: "likes" | "saves", page = 1) =>
    call<MyListResult>("get_my_list", { kind, page }),
  getPlaylists: (page = 1) => call<PlaylistsResult>("get_playlists", { page }),
  getPlaylist: (listCode: string, page = 1) =>
    call<MyListResult>("get_playlist", { listCode, page }),
  getOnlineHistory: (sort: string, page = 1) =>
    call<MyListResult>("get_online_history", { sort, page }),
  getUserAccount: () => call<UserAccount>("get_user_account"),
  getUser: (
    userId: string,
    options: { page?: number; section?: UserSection; sort?: string; sub?: string } = {},
  ) =>
    call<UserPage>("get_user", {
      userId,
      page: options.page ?? 1,
      section: options.section ?? "home",
      sort: options.sort,
      sub: options.sub,
    }),
  setSubscribe: (args: {
    userId: string;
    artistId: string;
    subscribe: boolean;
    csrfToken: string;
  }) => call<void>("set_subscribe", args),
  logout: () => call<SessionInfo>("logout"),

  getHistory: () => call<HistoryEntry[]>("get_history"),
  saveHistory: (entry: HistoryInput) => call<HistoryEntry[]>("save_history", { entry }),
  removeHistory: (videoCode: string) => call<HistoryEntry[]>("remove_history", { videoCode }),
  clearHistory: () => call<void>("clear_history"),
  getComments: (videoCode: string, offset?: number) =>
    call<CommentPage>("get_comments", { videoCode, offset }),
  getCommentReplies: (parentId: string) =>
    call<VideoComment[]>("get_comment_replies", { parentId }),
  postComment: (args: { videoCode: string; csrfToken: string; userId: string; text: string }) =>
    call<CommentPosted>("post_comment", args),
  replyComment: (args: { parentId: string; csrfToken: string; text: string }) =>
    call<CommentPosted>("reply_comment", args),
  likeComment: (args: { csrfToken: string; action: CommentReaction; isPositive: boolean }) =>
    call<CommentReactionResult>("like_comment", args),

  loginWithCookies: (raw: string) =>
    call<SessionInfo>("login_with_cookies", { raw }),
  openLoginWindow: () => call<void>("open_login_window"),
  checkLoginWindow: () => call<LoginCheck>("check_login_window"),
  openVerifyWindow: () => call<void>("open_verify_window"),
  checkVerifyWindow: () => call<VerifyCheck>("check_verify_window"),
};

export function formatClock(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return "00:00";
  const seconds = Math.floor(totalSeconds % 60);
  const minutes = Math.floor((totalSeconds / 60) % 60);
  const hours = Math.floor(totalSeconds / 3600);
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = n;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  return `${value.toFixed(value >= 100 || i === 0 ? 0 : 1)} ${units[i]}`;
}
