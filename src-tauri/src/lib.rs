//! Han1meViewer — Tauri 2 + Rust backend (WebView2 on Windows, WKWebView on macOS).
//!
//! The backend owns all network access: it scrapes the HTML of hanime1.me with `scraper`,
//! keeps the website session cookies in `reqwest`, and streams protected media through a
//! loopback proxy. The React frontend only talks to the backend through Tauri commands.

pub mod commands;
pub mod comments;
pub mod cookie_import;
pub mod error;
pub mod media;
pub mod models;
pub mod parser;
pub mod store;

use error::AppError;
use cookie_import::CookieInput;
use media::MediaState;
use models::{HomePage, SessionInfo};
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, RwLock};
use std::time::Duration;
use std::time::{SystemTime, UNIX_EPOCH};
use store::{PersistedJar, Store};
use tauri::Manager;
use url::Url;

/// User agent shared by the reqwest clients and the WebView windows. The login / verification
/// window and the HTTP client must send the exact same UA: Cloudflare binds `cf_clearance`
/// to the user agent, so a clearance obtained in the WebView is rejected if reqwest uses a
/// different platform string. Keep one constant per platform and apply it to both sides.
#[cfg(target_os = "windows")]
pub const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36 Edg/159.0.0.0";
/// macOS uses the native WKWebView (Safari engine), so advertise a matching Safari UA.
#[cfg(target_os = "macos")]
pub const USER_AGENT: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
/// Fallback for any other desktop target (e.g. Linux/WebKitGTK).
#[cfg(not(any(target_os = "windows", target_os = "macos")))]
pub const USER_AGENT: &str = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";

/// Label of the WebView window used for logging into hanime1.me. Must match the
/// `windows` list in `capabilities/default.json`.
pub const LOGIN_WINDOW_LABEL: &str = "login";

/// Label of the WebView window that solves the Cloudflare challenge ("Just a moment...").
/// The site returns HTTP 403 + `cf-mitigated: challenge` to plain HTTP clients; the WebView
/// can pass it and then hands the `cf_clearance` cookie over to the reqwest jar.
pub const VERIFY_WINDOW_LABEL: &str = "verify";

pub struct Shared {
    pub store: Store,
    pub jar: Arc<PersistedJar>,
    pub media: MediaState,
    pub base_url: Arc<RwLock<String>>,
    pub session: RwLock<SessionInfo>,
    /// Set once the verification window produced a working `cf_clearance` cookie.
    pub verify_solved: AtomicBool,
    /// Last `cf_clearance` value imported from the WebView, kept across logout like the
    /// reference app does (a new challenge is only needed when the cookie stops working).
    pub cf_clearance: RwLock<Option<String>>,
}

impl Shared {
    pub fn origin(&self) -> String {
        self.base_url.read().unwrap().clone()
    }

    /// Base URL guaranteed to end with a slash so `Url::join` treats it as a directory.
    pub fn base(&self) -> Result<Url, AppError> {
        Url::parse(&format!("{}/", self.origin()))
            .map_err(|_| AppError::invalid("站点地址格式不正确，请在设置中检查。"))
    }

    pub fn session(&self) -> SessionInfo {
        self.session.read().unwrap().clone()
    }

    /// Update the cached session; returns `true` when the value changed.
    pub fn set_session(&self, next: SessionInfo) -> bool {
        let mut guard = self.session.write().unwrap();
        let changed = *guard != next;
        *guard = next;
        changed
    }
}

pub struct AppState {
    pub shared: Arc<Shared>,
    pub api: reqwest::Client,
}

pub fn session_from_home(home: &HomePage) -> SessionInfo {
    if let Some(user_id) = &home.user_id {
        SessionInfo {
            logged_in: true,
            user_id: Some(user_id.clone()),
            username: home.username.clone(),
            avatar_url: home.avatar_url.clone(),
        }
    } else {
        SessionInfo::default()
    }
}

/// Fetch an HTML page with the shared cookie jar. Maps transport failures and
/// anti-bot responses to user-facing errors.
pub async fn fetch_html(
    api: &reqwest::Client,
    url: Url,
) -> Result<(String, Url), AppError> {
    let response = api
        .get(url)
        .header(
            reqwest::header::ACCEPT,
            "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        )
        .header(reqwest::header::ACCEPT_LANGUAGE, "zh-CN,zh;q=0.9,zh-TW;q=0.8")
        .send()
        .await
        .map_err(describe_reqwest_error)?;
    let final_url = response.url().clone();
    check_http_status(&response)?;
    let text = response
        .text()
        .await
        .map_err(describe_reqwest_error)?;
    Ok((text, final_url))
}

fn check_http_status(response: &reqwest::Response) -> Result<(), AppError> {
    let status = response.status();
    let cf_challenge = response
        .headers()
        .get("cf-mitigated")
        .and_then(|value| value.to_str().ok())
        .map(|value| value.eq_ignore_ascii_case("challenge"))
        .unwrap_or(false);
    if cf_challenge {
        return Err(AppError::new(
            "cloudflare",
            "站点要求完成 Cloudflare 人机验证，请在验证窗口中完成验证。",
        ));
    }
    if status.as_u16() == 403 || status.as_u16() == 429 {
        return Err(AppError::blocked(format!(
            "站点返回了 HTTP {}，可能触发了访问限制（Cloudflare / IP 限制）。请稍后再试，或在设置中更换站点地址。",
            status.as_u16()
        )));
    }
    if status.is_server_error() {
        return Err(AppError::network(format!(
            "站点服务器暂时不可用（HTTP {}），请稍后再试。",
            status.as_u16()
        )));
    }
    if !status.is_success() {
        return Err(AppError::network(format!(
            "请求失败（HTTP {}）。",
            status.as_u16()
        )));
    }
    Ok(())
}

pub(crate) fn describe_reqwest_error(err: reqwest::Error) -> AppError {
    if err.is_timeout() {
        AppError::network("请求超时，请检查网络连接后重试。")
    } else if err.is_connect() {
        AppError::network("无法连接到站点，请检查网络连接或设置中的站点地址。")
    } else if err.is_redirect() {
        AppError::network("站点重定向异常，请稍后重试。")
    } else {
        AppError::network(format!("网络请求失败：{err}"))
    }
}

/// Re-read the session state from the site's home page.
pub async fn refresh_session(
    shared: &Shared,
    api: &reqwest::Client,
) -> Result<SessionInfo, AppError> {
    let home = fetch_html(api, shared.base()?).await?;
    let page = parser::parse_home(&home.0, home.1.as_str());
    let mut session = session_from_home(&page);
    // Avatars are remote images too; route them through the media proxy so they carry the
    // site Referer/cookies like every other image shown by the app.
    session.avatar_url = session
        .avatar_url
        .as_deref()
        .map(|url| shared.media.proxify_str(url));
    shared.set_session(session.clone());
    Ok(session)
}

/// Copy cookies read from a WebView2 window into the reqwest jar. Only cookies that belong
/// to the configured site host are imported.
pub fn import_cookies(shared: &Shared, cookies: Vec<tauri::webview::cookie::Cookie<'static>>) {
    let origin = shared.origin();
    let host = Url::parse(&origin)
        .ok()
        .and_then(|url| url.host_str().map(|h| h.to_ascii_lowercase()))
        .unwrap_or_default();

    for cookie in cookies {
        if cookie.name() == "cf_clearance" {
            *shared.cf_clearance.write().unwrap() = Some(cookie.value().to_string());
        }
        let domain = cookie
            .domain()
            .unwrap_or("")
            .trim_start_matches('.')
            .to_ascii_lowercase();
        if !domain.is_empty() && domain != host && !host.ends_with(&format!(".{domain}")) {
            continue;
        }
        let mut header = format!("{}={}", cookie.name(), cookie.value());
        if let Some(path) = cookie.path() {
            header.push_str(&format!("; Path={path}"));
        }
        if let Some(cookie_domain) = cookie.domain() {
            header.push_str(&format!("; Domain={cookie_domain}"));
        }
        if cookie.secure().unwrap_or(false) {
            header.push_str("; Secure");
        }
        if cookie.http_only().unwrap_or(false) {
            header.push_str("; HttpOnly");
        }
        shared.jar.import_cookie(&origin, &header);
    }
}

/// Import cookies pasted by the user (raw `Cookie` header or JSON export) into the reqwest jar.
/// Mirrors `CookieJar::import_cookie_input` from Han1meViewer-WinUI3: only cookies for the
/// configured site host are imported, and a `cf_clearance` cookie is also remembered so logout
/// can keep the Cloudflare clearance.
pub fn import_cookie_inputs(shared: &Shared, cookies: &[CookieInput]) {
    let origin = shared.origin();
    let host = Url::parse(&origin)
        .ok()
        .and_then(|url| url.host_str().map(|h| h.to_ascii_lowercase()))
        .unwrap_or_default();
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);

    for cookie in cookies {
        let name = cookie.name.trim();
        if name.is_empty() {
            continue;
        }
        let domain = cookie_import::normalize_domain(&cookie.domain);
        if !domain.is_empty() && domain != host && !host.ends_with(&format!(".{domain}")) {
            continue;
        }
        if name == "cf_clearance" {
            *shared.cf_clearance.write().unwrap() = Some(cookie.value.clone());
        }
        let mut header = format!("{name}={}", cookie.value);
        header.push_str(&format!(
            "; Path={}",
            cookie_import::normalize_path(&cookie.path)
        ));
        if !domain.is_empty() {
            header.push_str(&format!("; Domain={domain}"));
        }
        if cookie.secure {
            header.push_str("; Secure");
        }
        if cookie.http_only {
            header.push_str("; HttpOnly");
        }
        if cookie.expires > 0 {
            header.push_str(&format!("; Max-Age={}", (cookie.expires - now).max(0)));
        }
        shared.jar.import_cookie(&format!("https://{host}/"), &header);
    }
}

/// Import cookies read from the login WebView into the reqwest jar and refresh the session.
///
/// The WebView shares nothing with reqwest, so after the user has finished signing in on the
/// website we copy the cookies and then close the window. Returns the refreshed session.
pub async fn finalize_login(
    shared: &Shared,
    api: &reqwest::Client,
    cookies: Vec<tauri::webview::cookie::Cookie<'static>>,
) -> Result<SessionInfo, AppError> {
    import_cookies(shared, cookies);

    match refresh_session(shared, api).await {
        Ok(session) => Ok(session),
        Err(err) => {
            eprintln!("[hanime1] session refresh after login failed: {err}");
            Ok(shared.session())
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| AppError::internal(format!("无法定位应用数据目录：{e}")))?;
            let store = Store::new(&data_dir)?;
            let jar = PersistedJar::load(data_dir.join("cookies.json"));

            let api = reqwest::Client::builder()
                .cookie_provider(jar.clone())
                .user_agent(USER_AGENT)
                .connect_timeout(Duration::from_secs(15))
                .timeout(Duration::from_secs(40))
                .redirect(reqwest::redirect::Policy::limited(10))
                .build()
                .map_err(|e| AppError::internal(format!("初始化网络客户端失败：{e}")))?;

            // Media downloads can take longer than any fixed timeout (large files, slow CDN).
            let media_client = reqwest::Client::builder()
                .cookie_provider(jar.clone())
                .user_agent(USER_AGENT)
                .connect_timeout(Duration::from_secs(20))
                .redirect(reqwest::redirect::Policy::limited(10))
                .build()
                .map_err(|e| AppError::internal(format!("初始化媒体客户端失败：{e}")))?;

            let base_url = Arc::new(RwLock::new(store.settings().base_url.clone()));
            let (media, _addr) = media::start(
                media_client,
                uuid::Uuid::new_v4().to_string(),
                base_url.clone(),
            )?;

            let shared = Arc::new(Shared {
                store,
                jar,
                media,
                base_url,
                session: RwLock::new(SessionInfo::default()),
                verify_solved: AtomicBool::new(false),
                cf_clearance: RwLock::new(None),
            });
            app.manage(AppState {
                shared: shared.clone(),
                api,
            });

            // Learn whether the persisted cookies still represent a signed-in user.
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let state = handle.state::<AppState>();
                match refresh_session(&state.shared, &state.api).await {
                    Ok(session) => {
                        use tauri::Emitter;
                        let _ = handle.emit("session-changed", &session);
                    }
                    Err(err) => eprintln!("[hanime1] initial session refresh failed: {err}"),
                }
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != LOGIN_WINDOW_LABEL {
                return;
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // The user closed the login window manually. Grab the cookies before the
                // WebView disappears, import them, and refresh the session.
                api.prevent_close();
                let handle = window.app_handle().clone();
                let label = window.label().to_string();
                tauri::async_runtime::spawn(async move {
                    let Some(webview) = handle.get_webview_window(&label) else {
                        return;
                    };
                    let cookies = webview.cookies().unwrap_or_default();
                    let state = handle.state::<AppState>();
                    match finalize_login(&state.shared, &state.api, cookies).await {
                        Ok(session) => {
                            use tauri::Emitter;
                            let _ = handle.emit("session-changed", &session);
                        }
                        Err(err) => eprintln!("[hanime1] failed to import login cookies: {err}"),
                    }
                    let _ = webview.destroy();
                });
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_home,
            commands::search,
            commands::get_video,
            commands::get_search_options,
            commands::get_session,
            commands::login_with_cookies,
            commands::open_login_window,
            commands::check_login_window,
            commands::open_verify_window,
            commands::check_verify_window,
            commands::logout,
            commands::get_settings,
            commands::save_settings,
            commands::get_my_list,
            commands::get_online_history,
            commands::get_playlist,
            commands::get_playlists,
            commands::get_user_account,
            commands::get_user,
            commands::set_subscribe,
            commands::set_favorite,
            commands::set_my_list,
            commands::create_playlist,
            commands::delete_playlist_item,
            commands::delete_online_history,
            commands::get_history,
            commands::save_history,
            commands::remove_history,
            commands::clear_history,
            comments::get_comments,
            comments::get_comment_replies,
            comments::post_comment,
            comments::reply_comment,
            comments::like_comment,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Han1meViewer");
}
