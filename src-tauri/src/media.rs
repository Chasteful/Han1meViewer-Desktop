//! Local media proxy.
//!
//! hanime1.me serves its videos from CDNs that require a `Referer` header and the site's
//! session cookies. A WebView `<video>` element (and hls.js) cannot attach those headers, so
//! every media URL is rewritten to this loopback-only HTTP server which fetches the upstream
//! resource with the right headers and streams it back. HLS playlists are rewritten as well
//! so that every segment, key and variant URI also goes through the proxy.

use crate::error::AppError;
use axum::body::Body;
use axum::extract::{Path, Query, State};
use axum::http::header::{
    ACCEPT_RANGES, ACCESS_CONTROL_ALLOW_HEADERS, ACCESS_CONTROL_ALLOW_METHODS,
    ACCESS_CONTROL_ALLOW_ORIGIN, ACCESS_CONTROL_EXPOSE_HEADERS, CACHE_CONTROL, CONTENT_LENGTH,
    CONTENT_RANGE, CONTENT_TYPE, ETAG, LAST_MODIFIED, RANGE,
};
use axum::http::{HeaderMap, HeaderName, StatusCode};
use axum::response::Response;
use axum::routing::get;
use axum::Router;
use serde::Deserialize;
use std::net::SocketAddr;
use std::sync::{Arc, RwLock};
use url::Url;

#[derive(Clone)]
pub struct MediaState {
    pub client: reqwest::Client,
    pub token: Arc<String>,
    pub base_url: Arc<RwLock<String>>,
    /// `http://127.0.0.1:{port}` — set once the listener is bound.
    pub origin: Arc<RwLock<String>>,
}

impl MediaState {
    /// Wrap an upstream URL into a loopback proxy URL.
    pub fn proxify(&self, upstream: &Url) -> String {
        let encoded: String = url::form_urlencoded::byte_serialize(upstream.as_str().as_bytes()).collect();
        format!("{}/p/{}?u={}", self.origin.read().unwrap(), self.token, encoded)
    }

    pub fn proxify_str(&self, upstream: &str) -> String {
        match Url::parse(upstream) {
            Ok(url) => self.proxify(&url),
            Err(_) => upstream.to_string(),
        }
    }

    /// Reverse of [`Self::proxify_str`]: return the original upstream URL for a loopback
    /// proxy URL, or the input unchanged when it is not a proxy URL. Used so that stored
    /// history never persists an ephemeral `127.0.0.1:{port}` address.
    pub fn deproxify(&self, url: &str) -> String {
        let token = self.token.clone();
        let origin = self.origin.read().unwrap().clone();
        let prefix = format!("{origin}/p/{token}");
        if !url.starts_with(&prefix) {
            return url.to_string();
        }
        let Ok(parsed) = Url::parse(url) else {
            return url.to_string();
        };
        parsed
            .query_pairs()
            .find_map(|(key, value)| (key == "u").then(|| value.into_owned()))
            .unwrap_or_else(|| url.to_string())
    }
}

#[derive(Debug, Deserialize)]
pub struct ProxyQuery {
    u: String,
}

fn cors(builder: axum::http::response::Builder) -> axum::http::response::Builder {
    builder
        .header(ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(ACCESS_CONTROL_EXPOSE_HEADERS, "Content-Length, Content-Range, Accept-Ranges")
}

fn error_response(status: StatusCode, message: &str) -> Response {
    cors(Response::builder().status(status))
        .header(CONTENT_TYPE, "text/plain; charset=utf-8")
        .body(Body::from(message.to_string()))
        .unwrap_or_else(|_| Response::new(Body::empty()))
}

pub fn start(
    client: reqwest::Client,
    token: String,
    base_url: Arc<RwLock<String>>,
) -> Result<(MediaState, SocketAddr), AppError> {
    let listener = std::net::TcpListener::bind("127.0.0.1:0")?;
    listener.set_nonblocking(true)?;
    let addr = listener.local_addr()?;

    let state = MediaState {
        client,
        token: Arc::new(token),
        base_url,
        origin: Arc::new(RwLock::new(format!("http://127.0.0.1:{}", addr.port()))),
    };

    let app = Router::new()
        .route("/p/{token}", get(proxy).options(proxy_options))
        .with_state(state.clone());

    tauri::async_runtime::spawn(async move {
        match tokio::net::TcpListener::from_std(listener) {
            Ok(listener) => {
                if let Err(err) = axum::serve(listener, app).await {
                    eprintln!("[hanime1] media proxy stopped: {err}");
                }
            }
            Err(err) => eprintln!("[hanime1] media proxy listener error: {err}"),
        }
    });

    Ok((state, addr))
}

async fn proxy_options() -> Response {
    cors(Response::builder().status(StatusCode::NO_CONTENT))
        .header(ACCESS_CONTROL_ALLOW_METHODS, "GET, HEAD, OPTIONS")
        .header(ACCESS_CONTROL_ALLOW_HEADERS, "Range, Content-Type")
        .body(Body::empty())
        .unwrap_or_else(|_| Response::new(Body::empty()))
}

async fn proxy(
    State(state): State<MediaState>,
    Path(token): Path<String>,
    Query(query): Query<ProxyQuery>,
    headers: HeaderMap,
) -> Response {
    if token != *state.token {
        return error_response(StatusCode::FORBIDDEN, "forbidden");
    }
    let Ok(target) = Url::parse(&query.u) else {
        return error_response(StatusCode::BAD_REQUEST, "invalid url");
    };
    if target.scheme() != "https" && target.scheme() != "http" {
        return error_response(StatusCode::BAD_REQUEST, "unsupported url scheme");
    }

    let referer = format!("{}/", state.base_url.read().unwrap());
    let mut request = state
        .client
        .get(target.clone())
        .header(reqwest::header::REFERER, referer)
        .header(reqwest::header::ACCEPT_ENCODING, "identity")
        .header(reqwest::header::ACCEPT, "*/*");
    if let Some(range) = headers.get(RANGE).and_then(|value| value.to_str().ok()) {
        request = request.header(reqwest::header::RANGE, range.to_string());
    }

    let upstream = match request.send().await {
        Ok(response) => response,
        Err(err) => {
            return error_response(StatusCode::BAD_GATEWAY, &format!("upstream request failed: {err}"));
        }
    };

    let status = upstream.status();
    let content_type = upstream
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    let final_url = upstream.url().clone();
    let path_lower = final_url.path().to_ascii_lowercase();
    let is_playlist = content_type.contains("mpegurl")
        || path_lower.ends_with(".m3u8")
        || content_type.contains("mpegurl");

    if is_playlist && status.is_success() {
        let body_text = match upstream.text().await {
            Ok(text) => text,
            Err(err) => {
                return error_response(StatusCode::BAD_GATEWAY, &format!("reading playlist failed: {err}"));
            }
        };
        let rewritten = rewrite_playlist(&body_text, &final_url, &state);
        let length = rewritten.len();
        return cors(Response::builder().status(StatusCode::OK))
            .header(CONTENT_TYPE, if content_type.is_empty() { "application/vnd.apple.mpegurl".to_string() } else { content_type })
            .header(CONTENT_LENGTH, length.to_string())
            .header(CACHE_CONTROL, "no-store")
            .body(Body::from(rewritten))
            .unwrap_or_else(|_| Response::new(Body::empty()));
    }

    let mut builder = cors(Response::builder().status(status));
    for name in [
        CONTENT_TYPE,
        CONTENT_LENGTH,
        CONTENT_RANGE,
        ACCEPT_RANGES,
        ETAG,
        LAST_MODIFIED,
        CACHE_CONTROL,
    ] {
        if let Some(value) = upstream.headers().get(&name) {
            builder = builder.header(HeaderName::from(name), value.clone());
        }
    }
    let body = Body::from_stream(upstream.bytes_stream());
    builder.body(body).unwrap_or_else(|_| Response::new(Body::empty()))
}

/// Rewrite every URI in an HLS playlist (segment lines, variant playlists, `URI="..."`
/// attributes for keys, init segments, media renditions, ...) to go through the proxy.
fn rewrite_playlist(body: &str, base_url: &Url, state: &MediaState) -> String {
    let mut out = String::with_capacity(body.len() + 256);
    for raw_line in body.lines() {
        let line = raw_line.trim_end_matches('\r');
        let trimmed = line.trim();
        if trimmed.is_empty() {
            out.push('\n');
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix('#') {
            if rest.starts_with("EXT") && trimmed.contains("URI=\"") {
                out.push_str(&rewrite_attributes(line, base_url, state));
            } else {
                out.push_str(line);
            }
            out.push('\n');
            continue;
        }
        match base_url.join(trimmed) {
            Ok(abs) => out.push_str(&state.proxify(&abs)),
            Err(_) => out.push_str(trimmed),
        }
        out.push('\n');
    }
    out
}

fn rewrite_attributes(line: &str, base_url: &Url, state: &MediaState) -> String {
    let mut result = String::with_capacity(line.len() + 128);
    let mut rest = line;
    while let Some(index) = rest.find("URI=\"") {
        let split_at = index + 5; // include `URI="`
        let (before, after) = rest.split_at(split_at);
        result.push_str(before);
        match after.find('"') {
            Some(end) => {
                let uri = &after[..end];
                let absolute = base_url.join(uri).ok();
                match absolute {
                    Some(abs) => result.push_str(&state.proxify(&abs)),
                    None => result.push_str(uri),
                }
                rest = &after[end..];
            }
            None => {
                rest = after;
            }
        }
    }
    result.push_str(rest);
    result
}
