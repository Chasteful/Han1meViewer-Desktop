//! Local persistence: settings, watch history, and a cookie jar that survives restarts.

use crate::error::AppError;
use crate::models::{HistoryEntry, HistoryInput, Settings};
use reqwest::cookie::{CookieStore, Jar};
use reqwest::header::HeaderValue;
use reqwest::Url;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{SystemTime, UNIX_EPOCH};

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Normalize a user supplied base URL: add https:// when no scheme is given, drop
/// query/fragment and trailing slashes.
pub fn normalize_base_url(raw: &str) -> Result<String, AppError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(AppError::invalid("站点地址不能为空"));
    }
    let with_scheme = if trimmed.contains("://") {
        trimmed.to_string()
    } else {
        format!("https://{trimmed}")
    };
    let mut url = Url::parse(&with_scheme).map_err(|_| AppError::invalid("站点地址格式不正确"))?;
    if url.scheme() != "https" && url.scheme() != "http" {
        return Err(AppError::invalid("站点地址必须以 http:// 或 https:// 开头"));
    }
    if url.host_str().is_none() {
        return Err(AppError::invalid("站点地址缺少域名"));
    }
    url.set_query(None);
    url.set_fragment(None);
    let mut normalized = url.to_string();
    while normalized.ends_with('/') {
        normalized.pop();
    }
    Ok(normalized)
}

fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), AppError> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let data = serde_json::to_vec_pretty(value)?;
    // Write to a temp file then rename so a crash cannot leave a truncated file behind.
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, data)?;
    if let Err(err) = std::fs::rename(&tmp, path) {
        // Windows can refuse to replace an existing file when it is briefly opened elsewhere.
        let _ = std::fs::remove_file(path);
        std::fs::rename(&tmp, path).map_err(|_| AppError::internal(format!("写入配置失败：{err}")))?;
    }
    Ok(())
}

fn read_json<T: for<'de> Deserialize<'de> + Default>(path: &Path) -> T {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<T>(&text).ok())
        .unwrap_or_default()
}

// ---------------------------------------------------------------------------------------------
// Cookie jar
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
struct CookieRecord {
    url: String,
    value: String,
}

/// A reqwest `CookieStore` that persists every `Set-Cookie` header it sees to a JSON file.
/// It keeps the raw header so the cookie attributes (expiry, path, secure, httpOnly) survive.
pub struct PersistedJar {
    jar: RwLock<Jar>,
    records: Mutex<Vec<CookieRecord>>,
    file: PathBuf,
}

fn cookie_host(url: &str) -> String {
    Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(|h| h.to_ascii_lowercase()))
        .unwrap_or_default()
}

fn cookie_name_and_path(raw: &str) -> (String, String) {
    let mut parts = raw.split(';');
    let name = parts
        .next()
        .unwrap_or("")
        .split('=')
        .next()
        .unwrap_or("")
        .trim()
        .to_string();
    let mut path = "/".to_string();
    for part in parts {
        if let Some((key, value)) = part.trim().split_once('=') {
            if key.trim().eq_ignore_ascii_case("path") {
                let value = value.trim();
                if value.starts_with('/') {
                    path = value.to_string();
                }
            }
        }
    }
    (name, path)
}

fn cookie_is_expired(raw: &str) -> bool {
    for part in raw.split(';').skip(1) {
        if let Some((key, value)) = part.trim().split_once('=') {
            if key.trim().eq_ignore_ascii_case("max-age") {
                if let Ok(seconds) = value.trim().parse::<i64>() {
                    if seconds <= 0 {
                        return true;
                    }
                }
            }
        }
    }
    false
}

fn upsert_record(records: &mut Vec<CookieRecord>, url: &str, raw: &str) {
    let host = cookie_host(url);
    let (name, path) = cookie_name_and_path(raw);
    records.retain(|record| {
        let (record_name, record_path) = cookie_name_and_path(&record.value);
        !(cookie_host(&record.url) == host && record_name == name && record_path == path)
    });
    if !cookie_is_expired(raw) {
        records.push(CookieRecord {
            url: url.to_string(),
            value: raw.to_string(),
        });
    }
}

impl PersistedJar {
    pub fn load(file: PathBuf) -> Arc<Self> {
        let records: Vec<CookieRecord> = read_json(&file);
        let jar = Jar::default();
        for record in &records {
            if let Ok(url) = Url::parse(&record.url) {
                jar.add_cookie_str(&record.value, &url);
            }
        }
        Arc::new(Self {
            jar: RwLock::new(jar),
            records: Mutex::new(records),
            file,
        })
    }

    fn persist_records(&self, records: &[CookieRecord]) {
        let _ = write_json(&self.file, &records);
    }

    /// Import a single `Set-Cookie` style header associated with `url`.
    pub fn import_cookie(&self, url: &str, set_cookie: &str) {
        let Ok(parsed_url) = Url::parse(url) else {
            return;
        };
        let value = set_cookie.trim();
        if value.is_empty() {
            return;
        }
        {
            let jar = self.jar.write().unwrap();
            jar.add_cookie_str(value, &parsed_url);
        }
        let mut records = self.records.lock().unwrap();
        upsert_record(&mut records, url, value);
        self.persist_records(&records);
    }

    /// Remove every stored cookie (used on logout).
    pub fn clear(&self) {
        {
            let mut jar = self.jar.write().unwrap();
            *jar = Jar::default();
        }
        let mut records = self.records.lock().unwrap();
        records.clear();
        self.persist_records(&records);
    }
}

impl CookieStore for PersistedJar {
    fn set_cookies(&self, cookie_headers: &mut dyn Iterator<Item = &HeaderValue>, url: &Url) {
        let headers: Vec<HeaderValue> = cookie_headers.cloned().collect();
        {
            let jar = self.jar.write().unwrap();
            let mut iter = headers.iter();
            jar.set_cookies(&mut iter, url);
        }
        let mut records = self.records.lock().unwrap();
        for header in &headers {
            if let Ok(value) = header.to_str() {
                upsert_record(&mut records, url.as_str(), value);
            }
        }
        self.persist_records(&records);
    }

    fn cookies(&self, url: &Url) -> Option<HeaderValue> {
        self.jar.read().unwrap().cookies(url)
    }
}

// ---------------------------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------------------------

const MAX_HISTORY_ENTRIES: usize = 500;

pub struct Store {
    settings: RwLock<Settings>,
    history: RwLock<Vec<HistoryEntry>>,
    settings_path: PathBuf,
    history_path: PathBuf,
}

impl Store {
    pub fn new(data_dir: &Path) -> Result<Self, AppError> {
        std::fs::create_dir_all(data_dir)?;
        let settings_path = data_dir.join("settings.json");
        let history_path = data_dir.join("history.json");

        let mut settings: Settings = read_json(&settings_path);
        settings.base_url = normalize_base_url(&settings.base_url)
            .unwrap_or_else(|_| Settings::default().base_url);
        if !matches!(settings.theme.as_str(), "system" | "light" | "dark") {
            settings.theme = "system".to_string();
        }
        if settings.preferred_quality.trim().is_empty() {
            settings.preferred_quality = "auto".to_string();
        }
        let mut history: Vec<HistoryEntry> = read_json(&history_path);
        history.retain(|entry| !entry.video_code.trim().is_empty());
        history.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
        history.truncate(MAX_HISTORY_ENTRIES);

        Ok(Self {
            settings: RwLock::new(settings),
            history: RwLock::new(history),
            settings_path,
            history_path,
        })
    }

    pub fn settings(&self) -> Settings {
        self.settings.read().unwrap().clone()
    }

    pub fn save_settings(&self, next: Settings) -> Result<Settings, AppError> {
        let base_url = normalize_base_url(&next.base_url)?;
        let theme = match next.theme.as_str() {
            "light" | "dark" => next.theme.clone(),
            _ => "system".to_string(),
        };
        let preferred_quality = if next.preferred_quality.trim().is_empty() {
            "auto".to_string()
        } else {
            next.preferred_quality.trim().to_string()
        };
        let normalized = Settings {
            base_url,
            theme,
            disable_blur: next.disable_blur,
            remember_progress: next.remember_progress,
            preferred_quality,
        };
        {
            let mut current = self.settings.write().unwrap();
            *current = normalized.clone();
            write_json(&self.settings_path, &*current)?;
        }
        Ok(normalized)
    }

    pub fn history(&self) -> Vec<HistoryEntry> {
        self.history.read().unwrap().clone()
    }

    /// Insert or update a history entry (keyed by video code), newest first.
    pub fn save_history(&self, input: HistoryInput) -> Result<Vec<HistoryEntry>, AppError> {
        let code = input.video_code.trim();
        if code.is_empty() {
            return Err(AppError::invalid("视频代码不能为空"));
        }
        let entry = HistoryEntry {
            video_code: code.to_string(),
            title: input.title,
            cover_url: input.cover_url,
            artist: input.artist.filter(|s| !s.trim().is_empty()),
            duration: input.duration.filter(|s| !s.trim().is_empty()),
            position_secs: if input.position_secs.is_finite() {
                input.position_secs.max(0.0)
            } else {
                0.0
            },
            duration_secs: if input.duration_secs.is_finite() {
                input.duration_secs.max(0.0)
            } else {
                0.0
            },
            updated_at: now_millis(),
        };
        let mut history = self.history.write().unwrap();
        history.retain(|existing| existing.video_code != entry.video_code);
        history.insert(0, entry);
        history.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
        history.truncate(MAX_HISTORY_ENTRIES);
        write_json(&self.history_path, &*history)?;
        Ok(history.clone())
    }

    pub fn remove_history(&self, video_code: &str) -> Result<Vec<HistoryEntry>, AppError> {
        let mut history = self.history.write().unwrap();
        history.retain(|entry| entry.video_code != video_code);
        write_json(&self.history_path, &*history)?;
        Ok(history.clone())
    }

    pub fn clear_history(&self) -> Result<(), AppError> {
        let mut history = self.history.write().unwrap();
        history.clear();
        write_json(&self.history_path, &*history)?;
        Ok(())
    }
}
