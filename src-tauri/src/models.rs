use serde::{Deserialize, Serialize};

pub const DEFAULT_BASE_URL: &str = "https://hanime1.me";

/// A video card / list item. `itemType`: 0 = normal card, 1 = simplified (cover + title only).
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct HanimeInfo {
    pub title: String,
    pub cover_url: String,
    pub video_code: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub views: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub upload_time: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub genre: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current_artist: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reviews: Option<String>,
    /// Positive rating shown in the site's card overlay, e.g. "99%" (the thumb_up stat).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub like_rate: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub playlist_item_id: Option<String>,
    pub item_type: u8,
    pub is_playing: bool,
}

impl HanimeInfo {
    pub fn normal(title: String, cover_url: String, video_code: String) -> Self {
        Self {
            title,
            cover_url,
            video_code,
            item_type: 0,
            ..Default::default()
        }
    }

    pub fn simplified(title: String, cover_url: String, video_code: String) -> Self {
        Self {
            title,
            cover_url,
            video_code,
            item_type: 1,
            ..Default::default()
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Banner {
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub pic_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub video_code: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct HomePage {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub csrf_token: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avatar_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub banner: Option<Banner>,
    pub latest_hanime: Vec<HanimeInfo>,
    pub latest_release: Vec<HanimeInfo>,
    pub ecchi_anime: Vec<HanimeInfo>,
    pub short_episode_anime: Vec<HanimeInfo>,
    pub two_point_five_d_anime: Vec<HanimeInfo>,
    pub three_dcg: Vec<HanimeInfo>,
    pub motion_anime: Vec<HanimeInfo>,
    pub two_d_anime: Vec<HanimeInfo>,
    pub ai_generated: Vec<HanimeInfo>,
    pub mmd: Vec<HanimeInfo>,
    pub cosplay: Vec<HanimeInfo>,
    pub watching_now: Vec<HanimeInfo>,
    pub new_anime_trailer: Vec<HanimeInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct VideoSource {
    /// Display label such as "1080P", "4K", "Unknown".
    pub quality: String,
    pub link: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtype: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct VideoVersion {
    pub key: String,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_text: Option<String>,
    pub video_urls: Vec<VideoSource>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct MyListInfo {
    pub code: String,
    pub title: String,
    pub is_selected: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct MyListState {
    pub is_watch_later: bool,
    pub my_list_info: Vec<MyListInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Playlist {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub playlist_name: Option<String>,
    pub video: Vec<HanimeInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Artist {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avatar_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub genre: Option<String>,
    /// Numeric uploader id from the avatar anchor (`/user/<id>`); opens the uploader homepage.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct HanimeVideo {
    pub title: String,
    pub cover_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chinese_title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub introduction: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub upload_time: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub views: Option<String>,
    pub video_urls: Vec<VideoSource>,
    pub tags: Vec<String>,
    pub my_list: MyListState,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub playlist: Option<Playlist>,
    pub related_hanimes: Vec<HanimeInfo>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub artist: Option<Artist>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fav_times: Option<i64>,
    pub is_fav: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unlikes_count: Option<i64>,
    pub is_unlike: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub csrf_token: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current_user_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub original_comic: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub comment_count: Option<i64>,
    pub versions: Vec<VideoVersion>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current_version_key: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SearchParams {
    pub page: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub query: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub genre: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sort: Option<String>,
    pub broad: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub date: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration: Option<String>,
    pub tags: Vec<String>,
    pub brands: Vec<String>,
}

impl Default for SearchParams {
    fn default() -> Self {
        Self {
            page: 1,
            query: None,
            genre: None,
            sort: None,
            broad: false,
            date: None,
            duration: None,
            tags: Vec::new(),
            brands: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SearchResult {
    pub items: Vec<HanimeInfo>,
    pub total_pages: u32,
    pub page: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct MyListResult {
    pub items: Vec<HanimeInfo>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub csrf_token: Option<String>,
    pub max_page: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct PlaylistSummary {
    pub list_code: String,
    pub title: String,
    pub total: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cover_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct PlaylistsResult {
    pub playlists: Vec<PlaylistSummary>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub csrf_token: Option<String>,
    pub max_page: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct UserAccount {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub csrf_token: Option<String>,
    pub avatar_url: String,
    pub username: String,
    pub email: String,
    pub user_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub joined_label: Option<String>,
    pub subscriber_count: i64,
    pub video_count: i64,
    pub email_editable: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct SessionInfo {
    pub logged_in: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avatar_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub base_url: String,
    /// "system" | "light" | "dark"
    pub theme: String,
    pub disable_blur: bool,
    pub remember_progress: bool,
    /// "auto" (highest available) | "1080P" | "720P" | "480P" | "4K"
    pub preferred_quality: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            base_url: DEFAULT_BASE_URL.to_string(),
            theme: "system".to_string(),
            disable_blur: false,
            remember_progress: true,
            preferred_quality: "auto".to_string(),
        }
    }
}

#[cfg(test)]
mod settings_tests {
    use super::Settings;

    #[test]
    fn legacy_settings_keep_blur_enabled() {
        let legacy = r#"{
            "baseUrl": "https://hanime1.me",
            "theme": "dark",
            "rememberProgress": false,
            "preferredQuality": "720P"
        }"#;
        let settings: Settings = serde_json::from_str(legacy).unwrap();
        assert!(!settings.disable_blur);
    }

    #[test]
    fn disable_blur_round_trips_in_settings() {
        let settings = Settings {
            disable_blur: true,
            ..Settings::default()
        };
        let json = serde_json::to_string(&settings).unwrap();
        assert!(json.contains(r#""disableBlur":true"#));
        let restored: Settings = serde_json::from_str(&json).unwrap();
        assert!(restored.disable_blur);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct UserActivityItem {
    pub video_code: String,
    pub cover_url: String,
    pub label: String,
    pub content: String,
    pub likes_text: String,
    pub time_text: String,
    pub target_url: String,
    pub is_reply: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct UserPage {
    pub user_id: String,
    pub name: String,
    pub avatar_url: String,
    pub subscriber_count: i64,
    pub video_count: i64,
    pub videos: Vec<HanimeInfo>,
    pub playlists: Vec<PlaylistSummary>,
    pub histories: Vec<HanimeInfo>,
    pub saves: Vec<HanimeInfo>,
    pub likes: Vec<HanimeInfo>,
    pub activities: Vec<UserActivityItem>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub csrf_token: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subscribe_artist_id: Option<String>,
    pub can_subscribe: bool,
    pub is_subscribed: bool,
    pub total_pages: u32,
    pub page: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct HistoryEntry {
    pub video_code: String,
    pub title: String,
    pub cover_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub artist: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration: Option<String>,
    /// Seconds watched in the last session.
    pub position_secs: f64,
    /// Total duration in seconds (0 when unknown).
    pub duration_secs: f64,
    /// Unix epoch milliseconds.
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct HistoryInput {
    pub video_code: String,
    pub title: String,
    pub cover_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub artist: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration: Option<String>,
    pub position_secs: f64,
    pub duration_secs: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LoginCheck {
    pub open: bool,
    pub session: SessionInfo,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct CommentReaction {
    /// The identifier posted back to /commentLike (not the top-level comment ID).
    pub foreign_id: String,
    pub is_positive: bool,
    pub likes_count: i64,
    pub likes_sum: i64,
    pub liked: bool,
    pub disliked: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub liked_options: Option<Vec<CommentOption>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct CommentOption {
    pub label: String,
    pub value: String,
    pub image: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct VideoComment {
    pub key: String,
    /// The explicit comment ID, when present. Legacy replies may only expose an action ID.
    pub id: Option<String>,
    /// ID accepted by the reply/replies endpoints. Prefer the action ID, falling back to the explicit card ID.
    pub reply_target_id: Option<String>,
    pub avatar_url: String,
    pub username: String,
    pub date: String,
    pub content: String,
    pub is_reply: bool,
    pub reply_count: u32,
    pub has_more_replies: bool,
    pub action: Option<CommentReaction>,
    pub replies: Option<Vec<VideoComment>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct CommentPage {
    pub items: Vec<VideoComment>,
    pub csrf_token: Option<String>,
    pub user_id: Option<String>,
    pub has_more: bool,
    pub next_offset: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total_count: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct CommentPosted {
    pub comment: Option<VideoComment>,
    pub parent_id: Option<String>,
    pub comment_count: Option<u32>,
    pub csrf_token: Option<String>,
    pub user_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}
