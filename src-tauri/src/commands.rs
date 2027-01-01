//! Tauri commands exposed to the React frontend. Every command is a thin wrapper around
//! the parser, the persisted store, the reqwest API client or the loopback media proxy.

use crate::error::AppError;
use crate::models::*;
use crate::parser;
use crate::{
    cookie_import, fetch_html, finalize_login, import_cookie_inputs, refresh_session,
    session_from_home, AppState, LOGIN_WINDOW_LABEL, USER_AGENT, VERIFY_WINDOW_LABEL,
};
use serde::Serialize;
use serde_json::Value;
use std::sync::atomic::Ordering;
use tauri::{AppHandle, Manager, State};
use url::Url;

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

fn join(base: &Url, path: &str) -> Result<Url, AppError> {
    base.join(path)
        .map_err(|_| AppError::invalid("站点地址格式不正确，请在设置中检查。"))
}

fn is_login_url(url: &Url) -> bool {
    url.path().trim_end_matches('/').ends_with("/login")
}

/// Session from cache, refreshed once when the cache says "not logged in".
async fn current_session(state: &AppState) -> Result<SessionInfo, AppError> {
    let cached = state.shared.session();
    if cached.logged_in && cached.user_id.is_some() {
        return Ok(cached);
    }
    let fresh = refresh_session(&state.shared, &state.api).await?;
    if !fresh.logged_in || fresh.user_id.is_none() {
        return Err(AppError::auth("请先登录 Hanime1 账号。"));
    }
    Ok(fresh)
}

async fn fetch_page(state: &AppState, url: Url) -> Result<(String, Url), AppError> {
    let (html, final_url) = fetch_html(&state.api, url).await?;
    Ok((html, final_url))
}

fn emit_session(app: &AppHandle, session: &SessionInfo) {
    use tauri::Emitter;
    let _ = app.emit("session-changed", session);
}

/// Route a remote image URL through the loopback media proxy (adds the site Referer and
/// cookies that hotlink-protected cover/avatar CDNs expect).
fn proxify_url(media: &crate::media::MediaState, url: &str) -> String {
    if url.trim().is_empty() {
        String::new()
    } else {
        media.proxify_str(url)
    }
}

fn proxify_cards(media: &crate::media::MediaState, cards: &mut [HanimeInfo]) {
    for card in cards {
        card.cover_url = proxify_url(media, &card.cover_url);
    }
}

fn proxify_home(media: &crate::media::MediaState, home: &mut HomePage) {
    if let Some(banner) = &mut home.banner {
        banner.pic_url = proxify_url(media, &banner.pic_url);
    }
    if let Some(avatar) = &mut home.avatar_url {
        *avatar = proxify_url(media, avatar);
    }
    for list in [
        &mut home.latest_hanime,
        &mut home.latest_release,
        &mut home.ecchi_anime,
        &mut home.short_episode_anime,
        &mut home.two_point_five_d_anime,
        &mut home.three_dcg,
        &mut home.motion_anime,
        &mut home.two_d_anime,
        &mut home.ai_generated,
        &mut home.mmd,
        &mut home.cosplay,
        &mut home.watching_now,
        &mut home.new_anime_trailer,
    ] {
        proxify_cards(media, list);
    }
}

// ---------------------------------------------------------------------------------------------
// Home / search / video
// ---------------------------------------------------------------------------------------------

#[tauri::command]
pub async fn get_home(app: AppHandle, state: State<'_, AppState>) -> Result<HomePage, AppError> {
    let url = state.shared.base()?;
    let (html, final_url) = fetch_page(&state, url).await?;
    let mut home = parser::parse_home(&html, final_url.as_str());
    let mut session = session_from_home(&home);
    session.avatar_url = session
        .avatar_url
        .as_deref()
        .map(|avatar| state.shared.media.proxify_str(avatar));
    proxify_home(&state.shared.media, &mut home);
    if state.shared.set_session(session.clone()) {
        emit_session(&app, &session);
    }
    Ok(home)
}

#[tauri::command]
pub async fn search(
    state: State<'_, AppState>,
    params: SearchParams,
) -> Result<SearchResult, AppError> {
    let page = params.page.max(1);
    let base = state.shared.base()?;
    let mut url = join(&base, "search")?;
    {
        let mut pairs = url.query_pairs_mut();
        pairs.append_pair("page", &page.to_string());
        // The site has no brand filter parameter; brands are matched through the keyword query.
        let mut query_parts: Vec<&str> = Vec::new();
        if let Some(query) = params.query.as_deref().map(str::trim).filter(|q| !q.is_empty()) {
            query_parts.push(query);
        }
        for brand in params.brands.iter().map(|b| b.trim()).filter(|b| !b.is_empty()) {
            query_parts.push(brand);
        }
        if !query_parts.is_empty() {
            pairs.append_pair("query", &query_parts.join(" "));
        }
        if let Some(genre) = params.genre.as_deref().map(str::trim).filter(|g| !g.is_empty()) {
            pairs.append_pair("genre", genre);
        }
        if let Some(sort) = params.sort.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            pairs.append_pair("sort", sort);
        }
        if params.broad {
            pairs.append_pair("broad", "on");
        }
        if let Some(date) = params.date.as_deref().map(str::trim).filter(|d| !d.is_empty()) {
            pairs.append_pair("date", date);
        }
        if let Some(duration) = params.duration.as_deref().map(str::trim).filter(|d| !d.is_empty()) {
            pairs.append_pair("duration", duration);
        }
        for tag in params.tags.iter().map(|t| t.trim()).filter(|t| !t.is_empty()) {
            pairs.append_pair("tags[]", tag);
        }
    }
    let (html, final_url) = fetch_page(&state, url).await?;
    let mut result = parser::parse_search(&html, final_url.as_str(), page);
    proxify_cards(&state.shared.media, &mut result.items);
    Ok(result)
}

#[tauri::command]
pub async fn get_video(
    state: State<'_, AppState>,
    video_code: String,
) -> Result<HanimeVideo, AppError> {
    let raw = video_code.trim();
    if raw.is_empty() {
        return Err(AppError::invalid("视频代码不能为空。"));
    }
    let code = parser::video_code_from(raw).unwrap_or_else(|| raw.to_string());
    let url = join(&state.shared.base()?, &format!("watch?v={code}"))?;
    let (html, final_url) = fetch_page(&state, url).await?;
    if is_login_url(&final_url) {
        return Err(AppError::auth("访问该视频需要登录，请先登录 Hanime1 账号。"));
    }
    let mut video = parser::parse_video(&html, final_url.as_str())?;
    let media = &state.shared.media;
    for source in &mut video.video_urls {
        source.link = media.proxify_str(&source.link);
    }
    for version in &mut video.versions {
        for source in &mut version.video_urls {
            source.link = media.proxify_str(&source.link);
        }
    }
    video.cover_url = proxify_url(media, &video.cover_url);
    if let Some(artist) = &mut video.artist {
        artist.avatar_url = artist
            .avatar_url
            .as_deref()
            .map(|avatar| proxify_url(media, avatar));
    }
    proxify_cards(media, &mut video.related_hanimes);
    if let Some(playlist) = &mut video.playlist {
        proxify_cards(media, &mut playlist.video);
    }
    Ok(video)
}

// ---------------------------------------------------------------------------------------------
// Search options (bundled, adapted from the reference app's assets)
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OptionItem {
    pub label: String,
    pub value: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TagGroup {
    pub group: String,
    pub items: Vec<OptionItem>,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SearchOptions {
    pub genres: Vec<OptionItem>,
    pub sort: Vec<OptionItem>,
    pub dates: Vec<OptionItem>,
    pub durations: Vec<OptionItem>,
    pub tags: Vec<TagGroup>,
    pub brands: Vec<OptionItem>,
}

fn option_items(array: &[Value]) -> Vec<OptionItem> {
    array
        .iter()
        .filter_map(|item| {
            let label = item
                .pointer("/lang/zh-rCN")
                .and_then(Value::as_str)
                .or_else(|| item.get("name").and_then(Value::as_str))?;
            let raw_key = match item.get("search_key") {
                Some(Value::String(s)) => s.clone(),
                _ => String::new(),
            };
            // "全部" means "no filter" — the frontend omits empty query parameters.
            let value = if raw_key == "全部" { String::new() } else { raw_key };
            Some(OptionItem {
                label: label.to_string(),
                value,
            })
        })
        .collect()
}

fn option_array(raw: &str) -> Vec<OptionItem> {
    let value: Value = serde_json::from_str(raw).unwrap_or(Value::Null);
    option_items(value.as_array().map(Vec::as_slice).unwrap_or(&[]))
}

#[tauri::command]
pub fn get_search_options() -> Result<SearchOptions, AppError> {
    let tags_raw: Value = serde_json::from_str(include_str!("../assets/search_options/tags.json"))
        .map_err(|e| AppError::internal(format!("内置搜索选项解析失败：{e}")))?;
    let mut tags = Vec::new();
    for (key, label) in [
        ("video_attributes", "影片属性"),
        ("character_relationships", "角色关系"),
        ("characteristics", "特征"),
        ("appearance_and_figure", "外貌与身材"),
        ("story_location", "故事地点"),
        ("story_plot", "故事剧情"),
        ("sex_positions", "性爱姿势"),
    ] {
        let items = tags_raw
            .get(key)
            .and_then(Value::as_array)
            .map(|array| option_items(array))
            .unwrap_or_default();
        if !items.is_empty() {
            tags.push(TagGroup {
                group: label.to_string(),
                items,
            });
        }
    }
    Ok(SearchOptions {
        genres: option_array(include_str!("../assets/search_options/genre.json")),
        sort: option_array(include_str!("../assets/search_options/sort_option.json")),
        dates: option_array(include_str!("../assets/search_options/release_date.json")),
        durations: option_array(include_str!("../assets/search_options/duration.json")),
        tags,
        brands: option_array(include_str!("../assets/search_options/brands.json")),
    })
}

// ---------------------------------------------------------------------------------------------
// Session / login / settings
// ---------------------------------------------------------------------------------------------

#[tauri::command]
pub fn get_session(state: State<'_, AppState>) -> SessionInfo {
    state.shared.session()
}

/// Sign in by importing cookies copied from a browser.
///
/// Mirrors `AuthDialogs.cpp` / `AppServices::login_with_cookies` from Han1meViewer-WinUI3:
/// parse the raw `Cookie` header or JSON export, import the cookies into the reqwest jar,
/// then verify them with a fresh session check.
#[tauri::command]
pub async fn login_with_cookies(
    app: AppHandle,
    state: State<'_, AppState>,
    raw: String,
) -> Result<SessionInfo, AppError> {
    let cookies = cookie_import::parse_cookie_import(&raw);
    if cookies.is_empty() {
        return Err(AppError::invalid(
            "未找到有效的 Cookies，请检查格式后重试。",
        ));
    }
    let shared = &state.shared;
    import_cookie_inputs(shared, &cookies);
    let session = refresh_session(shared, &state.api).await?;
    emit_session(&app, &session);
    if !session.logged_in {
        return Err(AppError::auth(
            "Cookies 已导入，但未检测到登录状态。请确认 Cookies 来自已登录的浏览器且未过期。",
        ));
    }
    Ok(session)
}

#[tauri::command]
pub async fn open_login_window(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    if let Some(existing) = app.get_webview_window(LOGIN_WINDOW_LABEL) {
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }
    let url = join(&state.shared.base()?, "login")?;
    let external = tauri::Url::parse(url.as_str())
        .map_err(|_| AppError::invalid("站点地址格式不正确，无法打开登录页。"))?;
    let window = tauri::WebviewWindowBuilder::new(
        &app,
        LOGIN_WINDOW_LABEL,
        tauri::WebviewUrl::External(external),
    )
    .title("登录 Hanime1")
    .inner_size(1040.0, 820.0)
    .min_inner_size(480.0, 560.0)
    .center()
    .user_agent(USER_AGENT)
    .build()
    .map_err(|e| AppError::internal(format!("无法打开登录窗口：{e}")))?;
    let _ = window.show();
    let _ = window.set_focus();
    Ok(())
}

/// Polled by the frontend while the login window is open. When the WebView has navigated
/// away from the login form and the copied cookies represent a signed-in user, we close
/// the window and push the refreshed session to the main window.
#[tauri::command]
pub async fn check_login_window(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<LoginCheck, AppError> {
    let Some(window) = app.get_webview_window(LOGIN_WINDOW_LABEL) else {
        return Ok(LoginCheck {
            open: false,
            session: state.shared.session(),
        });
    };
    let current = window
        .url()
        .ok()
        .and_then(|url| Url::parse(url.as_str()).ok());
    let Some(current) = current else {
        return Ok(LoginCheck {
            open: true,
            session: state.shared.session(),
        });
    };
    let site_host = state
        .shared
        .base()
        .ok()
        .and_then(|url| url.host_str().map(|h| h.to_ascii_lowercase()))
        .unwrap_or_default();
    let same_host = current
        .host_str()
        .map(|h| h.eq_ignore_ascii_case(&site_host))
        .unwrap_or(false);
    let path = current.path().trim_end_matches('/').to_ascii_lowercase();
    let auth_page = path.ends_with("/login")
        || path.ends_with("/register")
        || path.ends_with("/password/reset")
        || path.contains("forgot")
        || path.contains("captcha")
        || path.contains("2fa");
    if !same_host || auth_page {
        return Ok(LoginCheck {
            open: true,
            session: state.shared.session(),
        });
    }

    let cookies = window.cookies().unwrap_or_default();
    let session = finalize_login(&state.shared, &state.api, cookies).await?;
    if session.logged_in {
        let _ = window.destroy();
        emit_session(&app, &session);
        Ok(LoginCheck {
            open: false,
            session,
        })
    } else {
        Ok(LoginCheck {
            open: true,
            session,
        })
    }
}

#[tauri::command]
pub async fn logout(app: AppHandle, state: State<'_, AppState>) -> Result<SessionInfo, AppError> {
    // Importing cookies on login copied them into the WebView's own cookie store as well
    // (they were read from it), so clear both stores to really sign out.
    if let Some(window) = app.get_webview_window(LOGIN_WINDOW_LABEL) {
        let _ = window.clear_all_browsing_data();
        let _ = window.destroy();
    }
    if let Some(window) = app.get_webview_window(VERIFY_WINDOW_LABEL) {
        let _ = window.destroy();
    }
    state.shared.jar.clear();
    // The Cloudflare clearance is not tied to the account. Keep it in the reqwest jar so
    // signing out does not force another "Just a moment..." verification on the next request.
    let clearance = state.shared.cf_clearance.read().unwrap().clone();
    if let Some(value) = clearance {
        if let Ok(url) = Url::parse(&state.shared.origin()) {
            let host = url.host_str().unwrap_or_default().to_string();
            let header = format!(
                "cf_clearance={value}; Domain={host}; Path=/; Secure; HttpOnly"
            );
            state.shared.jar.import_cookie(url.as_str(), &header);
        }
    }
    let session = SessionInfo::default();
    state.shared.set_session(session.clone());
    emit_session(&app, &session);
    Ok(session)
}

/// Result of polling the Cloudflare verification window.
#[derive(Serialize)]
pub struct VerifyCheck {
    pub open: bool,
    pub verified: bool,
}

/// Open the Cloudflare verification window (or focus the existing one) at the site root.
///
/// The page is a real hanime1.me page inside WebView2, so the challenge runs just like in a
/// normal browser. `check_verify_window` notices the resulting `cf_clearance` cookie.
#[tauri::command]
pub async fn open_verify_window(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    if let Some(existing) = app.get_webview_window(VERIFY_WINDOW_LABEL) {
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }
    state.shared.verify_solved.store(false, Ordering::SeqCst);
    let external = tauri::Url::parse(state.shared.base()?.as_str())
        .map_err(|_| AppError::invalid("站点地址格式不正确，无法打开验证窗口。"))?;
    let window = tauri::WebviewWindowBuilder::new(
        &app,
        VERIFY_WINDOW_LABEL,
        tauri::WebviewUrl::External(external),
    )
    .title("Cloudflare 验证 - Hanime1")
    .inner_size(1040.0, 820.0)
    .min_inner_size(480.0, 560.0)
    .center()
    .user_agent(USER_AGENT)
    .build()
    .map_err(|e| AppError::internal(format!("无法打开验证窗口：{e}")))?;
    let _ = window.show();
    let _ = window.set_focus();
    Ok(())
}

/// Polled by the frontend while the verification window is open. As soon as the WebView holds
/// a `cf_clearance` cookie for the site, copy all site cookies into the reqwest jar, check
/// whether the site accepts them, and close the window on success.
#[tauri::command]
pub async fn check_verify_window(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<VerifyCheck, AppError> {
    let Some(window) = app.get_webview_window(VERIFY_WINDOW_LABEL) else {
        return Ok(VerifyCheck {
            open: false,
            verified: state.shared.verify_solved.load(Ordering::SeqCst),
        });
    };
    let host = state
        .shared
        .base()
        .ok()
        .and_then(|url| url.host_str().map(|h| h.to_ascii_lowercase()))
        .unwrap_or_default();
    let cookies = window.cookies().unwrap_or_default();
    let clearance = cookies.iter().find(|cookie| {
        if cookie.name() != "cf_clearance" {
            return false;
        }
        let domain = cookie
            .domain()
            .unwrap_or("")
            .trim_start_matches('.')
            .to_ascii_lowercase();
        domain.is_empty() || domain == host || host.ends_with(&format!(".{domain}"))
    });
    let Some(clearance) = clearance else {
        return Ok(VerifyCheck {
            open: true,
            verified: false,
        });
    };
    *state.shared.cf_clearance.write().unwrap() = Some(clearance.value().to_string());
    crate::import_cookies(&state.shared, cookies);

    match refresh_session(&state.shared, &state.api).await {
        Ok(session) => {
            state.shared.verify_solved.store(true, Ordering::SeqCst);
            emit_session(&app, &session);
            let _ = window.destroy();
            Ok(VerifyCheck {
                open: false,
                verified: true,
            })
        }
        Err(err) => {
            eprintln!(
                "[hanime1] cookies imported after verification, but the site still refused the request: {err}"
            );
            Ok(VerifyCheck {
                open: true,
                verified: false,
            })
        }
    }
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Settings {
    state.shared.store.settings()
}

#[tauri::command]
pub async fn save_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: Settings,
) -> Result<Settings, AppError> {
    let previous_base = state.shared.origin();
    let saved = state.shared.store.save_settings(settings)?;
    *state.shared.base_url.write().unwrap() = saved.base_url.clone();
    if saved.base_url != previous_base {
        // A different site means a different account/session.
        let reset = SessionInfo::default();
        state.shared.set_session(reset.clone());
        emit_session(&app, &reset);
        match refresh_session(&state.shared, &state.api).await {
            Ok(session) => emit_session(&app, &session),
            Err(err) => eprintln!("[hanime1] session refresh after base url change failed: {err}"),
        }
    }
    Ok(saved)
}

// ---------------------------------------------------------------------------------------------
// Account: my lists / playlists / watch history / account page
// ---------------------------------------------------------------------------------------------

#[tauri::command]
pub async fn get_my_list(
    state: State<'_, AppState>,
    kind: String,
    page: Option<u32>,
) -> Result<MyListResult, AppError> {
    let session = current_session(&state).await?;
    let user_id = session
        .user_id
        .clone()
        .ok_or_else(|| AppError::auth("请先登录 Hanime1 账号。"))?;
    let kind = match kind.as_str() {
        "likes" | "favorites" | "fav" => "likes",
        "saves" | "watch_later" | "watchLater" => "saves",
        _ => return Err(AppError::invalid("未知的列表类型。")),
    };
    let page = page.unwrap_or(1).max(1);
    let mut url = join(&state.shared.base()?, &format!("user/{user_id}/{kind}"))?;
    url.query_pairs_mut().append_pair("page", &page.to_string());
    let (html, final_url) = fetch_page(&state, url).await?;
    if is_login_url(&final_url) {
        return Err(AppError::auth("登录状态已过期，请重新登录。"));
    }
    let mut result = parser::parse_my_list(&html, final_url.as_str());
    proxify_cards(&state.shared.media, &mut result.items);
    Ok(result)
}

#[tauri::command]
pub async fn get_online_history(
    state: State<'_, AppState>,
    page: Option<u32>,
    sort: Option<String>,
) -> Result<MyListResult, AppError> {
    let session = current_session(&state).await?;
    let user_id = session
        .user_id
        .clone()
        .ok_or_else(|| AppError::auth("请先登录 Hanime1 账号。"))?;
    let sort = match sort.as_deref() {
        Some("popular") => "popular",
        Some("oldest") => "oldest",
        _ => "latest",
    };
    let page = page.unwrap_or(1).max(1);
    let mut url = join(&state.shared.base()?, &format!("user/{user_id}/histories"))?;
    {
        let mut pairs = url.query_pairs_mut();
        pairs.append_pair("sort", sort);
        pairs.append_pair("page", &page.to_string());
    }
    let (html, final_url) = fetch_page(&state, url).await?;
    if is_login_url(&final_url) {
        return Err(AppError::auth("登录状态已过期，请重新登录。"));
    }
    let mut result = parser::parse_my_list(&html, final_url.as_str());
    proxify_cards(&state.shared.media, &mut result.items);
    Ok(result)
}

#[tauri::command]
pub async fn get_playlist(
    state: State<'_, AppState>,
    list_code: String,
    page: Option<u32>,
) -> Result<MyListResult, AppError> {
    let page = page.unwrap_or(1).max(1);
    let mut url = join(&state.shared.base()?, "playlist")?;
    {
        let mut pairs = url.query_pairs_mut();
        pairs.append_pair("list", list_code.trim());
        pairs.append_pair("page", &page.to_string());
    }
    let (html, final_url) = fetch_page(&state, url).await?;
    if is_login_url(&final_url) {
        return Err(AppError::auth("登录状态已过期，请重新登录。"));
    }
    let mut result = parser::parse_playlist_page(&html, final_url.as_str());
    proxify_cards(&state.shared.media, &mut result.items);
    Ok(result)
}

#[tauri::command]
pub async fn get_playlists(
    state: State<'_, AppState>,
    page: Option<u32>,
) -> Result<PlaylistsResult, AppError> {
    let session = current_session(&state).await?;
    let user_id = session
        .user_id
        .clone()
        .ok_or_else(|| AppError::auth("请先登录 Hanime1 账号。"))?;
    let page = page.unwrap_or(1).max(1);
    let mut url = join(&state.shared.base()?, &format!("user/{user_id}/playlists"))?;
    url.query_pairs_mut().append_pair("page", &page.to_string());
    let (html, final_url) = fetch_page(&state, url).await?;
    if is_login_url(&final_url) {
        return Err(AppError::auth("登录状态已过期，请重新登录。"));
    }
    let mut result = parser::parse_playlist_summaries(&html, final_url.as_str());
    for playlist in &mut result.playlists {
        playlist.cover_url = playlist
            .cover_url
            .as_deref()
            .map(|cover| proxify_url(&state.shared.media, cover));
    }
    Ok(result)
}

#[tauri::command]
pub async fn get_user_account(state: State<'_, AppState>) -> Result<UserAccount, AppError> {
    let session = current_session(&state).await?;
    let user_id = session
        .user_id
        .clone()
        .ok_or_else(|| AppError::auth("请先登录 Hanime1 账号。"))?;
    let url = join(&state.shared.base()?, &format!("user/{user_id}/edit"))?;
    let (html, final_url) = fetch_page(&state, url).await?;
    if is_login_url(&final_url) {
        return Err(AppError::auth("登录状态已过期，请重新登录。"));
    }
    let mut account = parser::parse_user_account(&html, final_url.as_str())?;
    account.avatar_url = proxify_url(&state.shared.media, &account.avatar_url);
    Ok(account)
}

#[tauri::command]
pub async fn get_user(
    state: State<'_, AppState>,
    user_id: String,
    page: Option<u32>,
    section: Option<String>,
    sort: Option<String>,
    sub: Option<String>,
) -> Result<UserPage, AppError> {
    let raw = user_id.trim();
    let id = if raw.chars().all(|c| c.is_ascii_digit()) && !raw.is_empty() {
        raw.to_string()
    } else {
        parser::user_id_from_href(raw)
            .ok_or_else(|| AppError::invalid("无效的用户 ID。"))?
    };
    let page = page.unwrap_or(1).max(1);
    let section = section.as_deref().unwrap_or("home");
    let path = match section {
        "home" => format!("user/{id}"),
        "videos" => format!("user/{id}/uploaded"),
        "playlists" => format!("user/{id}/playlists"),
        "histories" => format!("user/{id}/histories"),
        "saves" => format!("user/{id}/saves"),
        "likes" => format!("user/{id}/likes"),
        "comments" => format!("user/{id}/comments"),
        _ => return Err(AppError::invalid("未知的用户主页分区。")),
    };
    let mut url = join(&state.shared.base()?, &path)?;
    {
        let mut pairs = url.query_pairs_mut();
        if section != "home" {
            let sort = match sort.as_deref() {
                Some("popular") => "popular",
                Some("oldest") => "oldest",
                _ => "latest",
            };
            pairs.append_pair("sort", sort);
        }
        if matches!(section, "likes" | "comments") {
            let sub = match sub.as_deref() {
                Some("video") => "video",
                Some("comment") => "comment",
                Some("reply") => "reply",
                _ => "all",
            };
            if section == "comments" || sub != "all" {
                pairs.append_pair("sub", sub);
            }
        }
        pairs.append_pair("page", &page.to_string());
    }
    let (html, final_url) = fetch_page(&state, url).await?;
    if is_login_url(&final_url) {
        return Err(AppError::auth("请先登录后再查看该用户主页。"));
    }
    let mut result = parser::parse_user_page(&html, final_url.as_str(), page)?;
    let media = &state.shared.media;
    result.avatar_url = proxify_url(media, &result.avatar_url);
    proxify_cards(media, &mut result.videos);
    for activity in &mut result.activities {
        activity.cover_url = proxify_url(media, &activity.cover_url);
    }
    for playlist in &mut result.playlists {
        playlist.cover_url = playlist
            .cover_url
            .as_deref()
            .map(|cover| proxify_url(media, cover));
    }
    Ok(result)
}

#[tauri::command]
pub async fn set_subscribe(
    state: State<'_, AppState>,
    user_id: String,
    artist_id: String,
    subscribe: bool,
    csrf_token: String,
) -> Result<(), AppError> {
    let user_id = user_id.trim();
    let artist_id = artist_id.trim();
    if user_id.is_empty()
        || !user_id.chars().all(|c| c.is_ascii_digit())
        || artist_id.is_empty()
    {
        return Err(AppError::invalid("当前无法订阅该用户。"));
    }
    let fields = [
        ("_token", csrf_token.trim().to_string()),
        ("subscribe-user-id", user_id.to_string()),
        ("subscribe-artist-id", artist_id.to_string()),
        ("subscribe-status", if subscribe { "" } else { "1" }.to_string()),
    ];
    submit_form(&state, "subscribe", &csrf_token, &fields, false).await?;
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------------------------

/// POST a form the way the Laravel site expects (X-CSRF-TOKEN header + `_token` field).
/// Returns the response body on success.
async fn submit_form(
    state: &AppState,
    path: &str,
    csrf_token: &str,
    fields: &[(&str, String)],
    allow_500: bool,
) -> Result<String, AppError> {
    let csrf = csrf_token.trim();
    if csrf.is_empty() {
        return Err(AppError::auth("登录状态已过期，请重新登录。"));
    }
    let url = join(&state.shared.base()?, path)?;
    let response = state
        .api
        .post(url)
        .header("X-CSRF-TOKEN", csrf)
        .header(
            reqwest::header::ACCEPT,
            "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
        )
        .header(reqwest::header::REFERER, format!("{}/", state.shared.origin()))
        .form(fields)
        .send()
        .await
        .map_err(|e| AppError::network(format!("操作请求失败：{e}")))?;
    let status = response.status();
    let final_url = response.url().clone();
    if is_login_url(&final_url) || matches!(status.as_u16(), 401 | 419) {
        return Err(AppError::auth("登录状态已过期，请重新登录。"));
    }
    if status.as_u16() == 403 {
        return Err(AppError::blocked(
            "站点拒绝了本次操作（HTTP 403），可能触发了访问限制，请稍后再试。",
        ));
    }
    if !status.is_success() && !(allow_500 && status.as_u16() == 500) {
        return Err(AppError::network(format!(
            "操作失败（HTTP {}）。",
            status.as_u16()
        )));
    }
    let text = response.text().await.unwrap_or_default();
    if let Some(message) = parser::extract_error_message(&text) {
        return Err(AppError::invalid(message));
    }
    Ok(text)
}

/// DELETE a resource. `accept_json` expects `{"success": true}` in the response body.
async fn submit_delete(
    state: &AppState,
    path: &str,
    csrf_token: &str,
    fields: Option<&[(&str, String)]>,
    accept_json: bool,
) -> Result<(), AppError> {
    let csrf = csrf_token.trim();
    if csrf.is_empty() {
        return Err(AppError::auth("登录状态已过期，请重新登录。"));
    }
    let url = join(&state.shared.base()?, path)?;
    let mut request = state
        .api
        .delete(url)
        .header("X-CSRF-TOKEN", csrf)
        .header(reqwest::header::REFERER, format!("{}/", state.shared.origin()))
        .header(
            reqwest::header::ACCEPT,
            if accept_json {
                "application/json"
            } else {
                "*/*"
            },
        );
    if let Some(fields) = fields {
        request = request.form(fields);
    }
    let response = request
        .send()
        .await
        .map_err(|e| AppError::network(format!("操作请求失败：{e}")))?;
    let status = response.status();
    let final_url = response.url().clone();
    if is_login_url(&final_url) || matches!(status.as_u16(), 401 | 419) {
        return Err(AppError::auth("登录状态已过期，请重新登录。"));
    }
    if !status.is_success() {
        return Err(AppError::network(format!(
            "操作失败（HTTP {}）。",
            status.as_u16()
        )));
    }
    if accept_json {
        let text = response.text().await.unwrap_or_default();
        let success = serde_json::from_str::<Value>(&text)
            .ok()
            .and_then(|value| value.get("success").and_then(Value::as_bool))
            .unwrap_or(false);
        if !success {
            return Err(AppError::network("服务器未确认删除操作，请稍后重试。"));
        }
    }
    Ok(())
}

/// Favorite toggle. The site's `/like` endpoint toggles based on the *current* state:
/// pass `is_fav = true` to remove the favorite, `false` to add it (reference behaviour).
#[tauri::command]
pub async fn set_favorite(
    state: State<'_, AppState>,
    video_code: String,
    is_fav: bool,
    csrf_token: String,
    user_id: Option<String>,
) -> Result<(), AppError> {
    let code = parser::video_code_from(&video_code).unwrap_or(video_code);
    let fields = [
        ("like-foreign-id", code),
        ("like-status", if is_fav { "1" } else { "" }.to_string()),
        ("_token", csrf_token.trim().to_string()),
        ("like-user-id", user_id.unwrap_or_default()),
        ("like-is-positive", "1".to_string()),
    ];
    submit_form(&state, "like", &csrf_token, &fields, false).await?;
    Ok(())
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn set_my_list(
    state: State<'_, AppState>,
    list_code: String,
    video_code: String,
    checked: bool,
    csrf_token: String,
) -> Result<(), AppError> {
    let fields = [
        ("_token", csrf_token.trim().to_string()),
        ("input_id", list_code),
        ("video_id", video_code),
        ("is_checked", checked.to_string()),
        ("user_id", String::new()),
    ];
    submit_form(&state, "save", &csrf_token, &fields, false).await?;
    Ok(())
}

#[tauri::command]
pub async fn create_playlist(
    state: State<'_, AppState>,
    video_code: String,
    title: String,
    description: String,
    csrf_token: String,
) -> Result<(), AppError> {
    let title = title.trim();
    if title.is_empty() {
        return Err(AppError::invalid("播放列表名称不能为空。"));
    }
    let fields = [
        ("_token", csrf_token.trim().to_string()),
        ("create-playlist-video-id", video_code),
        ("playlist-title", title.to_string()),
        ("playlist-description", description.trim().to_string()),
    ];
    // The reference treats HTTP 500 as success here (the site returns it after creating).
    submit_form(&state, "createPlaylist", &csrf_token, &fields, true).await?;
    Ok(())
}

#[tauri::command]
pub async fn delete_playlist_item(
    state: State<'_, AppState>,
    item_id: String,
    csrf_token: String,
) -> Result<(), AppError> {
    let item = item_id.trim();
    if item.is_empty() || item.contains('/') || item.contains('?') {
        return Err(AppError::invalid("无效的列表项 ID。"));
    }
    submit_delete(
        &state,
        &format!("playlist/items/{item}"),
        &csrf_token,
        None,
        true,
    )
    .await
}

#[tauri::command]
pub async fn delete_online_history(
    state: State<'_, AppState>,
    video_code: String,
    csrf_token: String,
) -> Result<(), AppError> {
    let code = parser::video_code_from(&video_code).unwrap_or(video_code);
    if code.is_empty() || code.contains('/') {
        return Err(AppError::invalid("无效的视频代码。"));
    }
    let fields = [("tab", "histories".to_string())];
    submit_delete(
        &state,
        &format!("user/tab-item/{code}"),
        &csrf_token,
        Some(&fields),
        false,
    )
    .await
}

// ---------------------------------------------------------------------------------------------
// Local watch history
// ---------------------------------------------------------------------------------------------

#[tauri::command]
pub fn get_history(state: State<'_, AppState>) -> Vec<HistoryEntry> {
    let mut history = state.shared.store.history();
    for entry in &mut history {
        entry.cover_url = proxify_url(&state.shared.media, &entry.cover_url);
    }
    history
}

#[tauri::command]
pub fn save_history(
    state: State<'_, AppState>,
    mut entry: HistoryInput,
) -> Result<Vec<HistoryEntry>, AppError> {
    entry.cover_url = state.shared.media.deproxify(&entry.cover_url);
    let mut history = state.shared.store.save_history(entry)?;
    for item in &mut history {
        item.cover_url = proxify_url(&state.shared.media, &item.cover_url);
    }
    Ok(history)
}

#[tauri::command]
pub fn remove_history(
    state: State<'_, AppState>,
    video_code: String,
) -> Result<Vec<HistoryEntry>, AppError> {
    let mut history = state.shared.store.remove_history(&video_code)?;
    for entry in &mut history {
        entry.cover_url = proxify_url(&state.shared.media, &entry.cover_url);
    }
    Ok(history)
}

#[tauri::command]
pub fn clear_history(state: State<'_, AppState>) -> Result<(), AppError> {
    state.shared.store.clear_history()
}
