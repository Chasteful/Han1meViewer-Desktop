//! Comment mutations. All requests share the persisted site session and stay server-side.

use crate::{describe_reqwest_error, AppState};
use crate::error::AppError;
use crate::models::{CommentPosted, CommentReaction};
use crate::parser;
use reqwest::header::{HeaderMap, HeaderValue, ACCEPT, ACCEPT_LANGUAGE, CONTENT_TYPE};
use serde_json::{json, Value};

pub const MAX_TEXT_CHARS: usize = 1000;

fn ensure_page_session(state: &AppState, csrf_token: &str, expected_user: Option<&str>) -> Result<String, AppError> {
    let session = state.shared.session();
    let token = csrf(csrf_token)?;
    if !session.logged_in || session.user_id.is_none() {
        return Err(AppError::auth("登录状态已过期，请重新登录。"));
    }
    if expected_user.is_some_and(|user| session.user_id.as_deref() != Some(user)) {
        return Err(AppError::auth("账号或评论会话已变化，请刷新评论后重试。"));
    }
    Ok(token)
}

#[tauri::command]
pub async fn get_comments(
    state: tauri::State<'_, AppState>, video_code: String, offset: Option<u32>,
) -> Result<crate::models::CommentPage, AppError> {
    let code = parser::comment_code(&video_code)?;
    let offset = offset.map(|value| {
        if value == 0 { None } else { Some(value.to_string()) }
    }).unwrap_or_default();
    let mut query = vec![("type", "video".to_string()), ("id", code)];
    if let Some(offset) = offset { query.push(("offset", offset)); }
    let origin = state.shared.origin();
    let endpoint = comment_url(&state, "loadComment")?;
    let response = state.api.get(endpoint).headers(comment_headers(false)).header(ACCEPT, "application/json")
        .header(reqwest::header::REFERER, format!("{origin}/")).query(&query)
        .send().await.map_err(describe_reqwest_error)?;
    let final_url = response.url().clone();
    if final_url.path().trim_end_matches('/').ends_with("/login") {
        return Err(AppError::auth("请先登录后查看评论。"));
    }
    crate::check_http_status(&response)?;
    let body = response.text().await.map_err(describe_reqwest_error)?;
    let mut result = parser::parse_comment_page(&body)?;
    for comment in &mut result.items { comment.avatar_url = proxy_avatar(&state.shared.media, &comment.avatar_url); }
    Ok(result)
}

fn proxy_avatar(media: &crate::media::MediaState, url: &str) -> String {
    if url.is_empty() { String::new() } else { media.proxify_str(url) }
}

#[tauri::command]
pub async fn get_comment_replies(
    state: tauri::State<'_, AppState>, parent_id: String,
) -> Result<Vec<crate::models::VideoComment>, AppError> {
    if !is_positive_id(&parent_id) { return Err(AppError::invalid("无法识别要查看回复的评论。")); }
    if state.shared.session().logged_in && state.shared.session().user_id.is_none() {
        return Err(AppError::auth("登录状态已过期，请重新登录后查看回复。"));
    }
    let origin = state.shared.origin();
    let endpoint = comment_url(&state, "loadReplies")?;
    let response = state.api.get(endpoint).headers(comment_headers(false)).header(ACCEPT, "application/json")
        .header(reqwest::header::REFERER, format!("{origin}/")).query(&[("id", parent_id)])
        .send().await.map_err(describe_reqwest_error)?;
    if response.url().path().trim_end_matches('/').ends_with("/login") {
        return Err(AppError::auth("请先登录后查看回复。"));
    }
    crate::check_http_status(&response)?;
    let body = response.text().await.map_err(describe_reqwest_error)?;
    if body.trim_start().starts_with('<') {
        return Err(AppError::auth(parser::extract_api_error(&body).unwrap_or_else(|| "评论会话已失效，请重新登录后查看回复。".into())));
    }
    let mut replies = parser::parse_comment_replies(&body)?;
    for reply in &mut replies { reply.avatar_url = proxy_avatar(&state.shared.media, &reply.avatar_url); }
    Ok(replies)
}

fn is_positive_id(value: &str) -> bool {
    !value.is_empty() && value.len() <= 128 && value.chars().all(|c| c.is_ascii_digit())
}

fn comment_text(text: &str, required: bool) -> Result<&str, AppError> {
    let text = text.trim();
    let length = text.chars().count();
    if (required && length == 0) || length > MAX_TEXT_CHARS {
        return Err(AppError::invalid(if length == 0 {
            "评论内容不能为空。"
        } else {
            "评论内容不能超过 1000 个字符。"
        }));
    }
    Ok(text)
}

fn csrf(token: &str) -> Result<String, AppError> {
    let token = token.trim();
    if token.is_empty() || token.len() > 2048 || !token.bytes().all(|b| b.is_ascii_graphic()) {
        return Err(AppError::auth("评论会话已失效，请刷新评论后重试。"));
    }
    Ok(token.to_string())
}

fn comment_url(state: &AppState, path: &str) -> Result<reqwest::Url, AppError> {
    let mut base = state.shared.base()?;
    let prefix = base.path().trim_end_matches('/');
    base.set_path(&format!("{prefix}/{path}"));
    Ok(base)
}

fn comment_headers(form: bool) -> HeaderMap {
    let mut headers = HeaderMap::new();
    if form {
        headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/x-www-form-urlencoded; charset=UTF-8"));
    }
    headers.insert(ACCEPT_LANGUAGE, HeaderValue::from_static("zh-CN,zh;q=0.9,zh-TW;q=0.8"));
    headers
}

async fn post_comment_action(
    state: &AppState, path: &str, csrf_token: &str, fields: Vec<(&str, String)>,
) -> Result<Value, AppError> {
    let token = ensure_page_session(state, &csrf_token, None)?;
    let origin = state.shared.origin();
    let url = comment_url(state, path)?;
    let response = state.api.post(url).headers(comment_headers(true))
        .header("X-CSRF-TOKEN", &token)
        .header(ACCEPT, "application/json")
        .header(reqwest::header::REFERER, format!("{origin}/"))
        .header(reqwest::header::ORIGIN, origin)
        .form(&fields)
        .send().await.map_err(describe_reqwest_error)?;
    let status = response.status();
    let final_url = response.url().clone();
    if matches!(status.as_u16(), 401 | 419) || final_url.path().trim_end_matches('/').ends_with("/login") {
        return Err(AppError::auth("登录状态已过期，请重新登录。"));
    }
    if matches!(status.as_u16(), 404 | 405) {
        return Err(AppError::parse("评论接口已变化，请稍后重试。"));
    }
    if status.as_u16() == 422 {
        let text = response.text().await.map_err(describe_reqwest_error)?;
        return Err(AppError::invalid(parser::extract_api_error(&text).unwrap_or_else(|| "站点未能完成这次评论操作，请稍后重试。".into())));
    }
    crate::check_http_status(&response)?;
    let text = response.text().await.map_err(describe_reqwest_error)?;
    if status.is_success() && serde_json::from_str::<Value>(&text).is_err() {
        if let Some(reason) = parser::extract_api_error(&text) { return Err(AppError::invalid(reason)); }
    }
    let payload: Value = serde_json::from_str(&text).map_err(|_| AppError::parse("评论服务没有返回可确认的结果，请刷新后重试。"))?;
    if payload.get("success").is_some_and(|value| value.as_bool() == Some(false) || value.as_i64() == Some(0)) {
        return Err(AppError::invalid("站点未能完成这次评论操作，请稍后重试。"));
    }
    if payload.get("success").is_none() && payload.get("error").is_some() {
        return Err(AppError::invalid("站点未能完成这次评论操作，请稍后重试。"));
    }
    Ok(payload)
}

#[tauri::command]
pub async fn post_comment(
    state: tauri::State<'_, AppState>, video_code: String, csrf_token: String, user_id: String, text: String,
) -> Result<CommentPosted, AppError> {
    let text = comment_text(&text, true)?;
    let code = parser::comment_code(&video_code)?;
    let user_id = user_id.trim();
    if !is_positive_id(user_id) { return Err(AppError::invalid("当前登录用户与评论会话不匹配，请重新加载评论。")); }
    let csrf = ensure_page_session(&state, &csrf_token, Some(user_id))?;
    let payload = post_comment_action(&state, "createComment", &csrf, vec![
        ("_token", csrf.clone()), ("comment-user-id", user_id.to_string()), ("comment-type", "video".into()),
        ("comment-foreign-id", code), ("comment-text", text.to_string()), ("comment-count", "1".into()),
    ]).await?;
    let result = parse_created(&state, &payload, false)?;
    Ok(result)
}

#[tauri::command]
pub async fn reply_comment(
    state: tauri::State<'_, AppState>, parent_id: String, csrf_token: String, text: String,
) -> Result<CommentPosted, AppError> {
    let text = comment_text(&text, true)?;
    if !is_positive_id(parent_id.trim()) { return Err(AppError::invalid("无法识别要回复的评论。")); }
    let csrf = csrf(&csrf_token)?;
    let payload = post_comment_action(&state, "replyComment", &csrf, vec![
        ("_token", csrf.clone()), ("reply-comment-id", parent_id.trim().to_string()), ("reply-comment-text", text.to_string()),
    ]).await?;
    let mut result = parse_created(&state, &payload, true)?;
    if result.parent_id.is_none() {
        result.parent_id = Some(parent_id.trim().to_string());
    } else if result.parent_id.as_deref() != Some(parent_id.trim()) {
        // Mutation is committed. Never put the new reply under an unrelated card.
        result.comment = None;
        result.parent_id = Some(parent_id.trim().to_string());
    }
    if let Some(reply) = result.comment.as_mut() { reply.avatar_url = proxy_avatar(&state.shared.media, &reply.avatar_url); }
    Ok(result)
}

fn parse_created(state: &AppState, payload: &Value, reply: bool) -> Result<CommentPosted, AppError> {
    if !payload.is_object() {
        return Err(AppError::parse("评论服务没有返回可确认的结果，请刷新评论后重试。"));
    }
    if payload.get("error").is_some_and(|value| !value.is_null()) || payload.get("success").is_some_and(|value| value.as_bool() == Some(false) || value.as_i64() == Some(0)) {
        return Err(AppError::invalid(if reply { "站点未能确认回复已发送，请刷新评论后重试。" } else { "站点未能确认评论已发送，请刷新评论后重试。" }));
    }
    let mut result = parser::parse_posted_comment(&payload.to_string(), reply);
    if reply && result.comment.as_ref().is_some_and(|card| card.id.is_none() && card.reply_target_id.is_none()) {
        // Without a server ID a partial reply cannot be placed confidently in the paginated list.
        result.comment = None;
    }
    if result.comment.is_none() {
        let key = if reply { "replies" } else { "single_video_comment" };
        for field in ["html", "comment_html", "single_video_comment", "reply", "comment"] {
            let Some(html) = payload.get(field).and_then(Value::as_str) else { continue; };
            let wrapped = json!({ key: html });
            if let Value::Object(mut obj) = payload.clone() {
                obj.insert(key.into(), wrapped[key].clone());
                let parsed = parser::parse_posted_comment(&Value::Object(obj).to_string(), reply);
                let identified = parsed.comment.as_ref().is_some_and(|card| !reply || card.id.is_some() || card.reply_target_id.is_some());
                if identified { result = parsed; break; }
            }
        }
    }
    if result.comment.is_none() && result.comment_count.is_none() && payload.get("success").and_then(Value::as_bool) != Some(true) {
        return Err(AppError::invalid(if reply { "站点未能确认回复已发送，请刷新评论后重试。" } else { "站点未能确认评论已发送，请刷新评论后重试。" }));
    }
    if let Some(comment) = result.comment.as_mut() {
        comment.avatar_url = proxy_avatar(&state.shared.media, &comment.avatar_url);
    }
    Ok(result)
}

pub(crate) fn next_reaction(action: &CommentReaction, is_positive: bool) -> CommentReaction {
    let mut next = action.clone();
    // is_positive is the rating the user just clicked, not the previous state.
    // liked/disliked are the actual state, and the server allows switching sides.
    next.is_positive = is_positive;
    if is_positive {
        if next.liked {
            next.liked = false;
            next.likes_count = (next.likes_count - 1).max(0);
            next.likes_sum -= 1;
        } else if next.disliked {
            next.liked = true;
            next.disliked = false;
            next.likes_sum += 2;
        } else {
            next.liked = true;
            next.likes_count += 1;
            next.likes_sum += 1;
        }
    } else if next.disliked {
        next.disliked = false;
        next.likes_count = (next.likes_count - 1).max(0);
        next.likes_sum += 1;
    } else if next.liked {
        next.disliked = true;
        next.liked = false;
        next.likes_sum -= 2;
    } else {
        next.disliked = true;
        next.likes_count += 1;
        next.likes_sum -= 1;
    }
    next
}

#[tauri::command]
pub async fn like_comment(
    state: tauri::State<'_, AppState>, csrf_token: String, action: CommentReaction, is_positive: bool,
) -> Result<Value, AppError> {
    let csrf = ensure_page_session(&state, &csrf_token, None)?;
    if !is_positive_id(&action.foreign_id) || action.likes_sum < -1_000_000 || action.likes_sum > 1_000_000 {
        return Err(AppError::invalid("无法识别这条评论的评分，请重新加载评论。"));
    }
    let post = next_reaction(&action, is_positive);
    let _payload = post_comment_action(&state, "commentLike", &csrf, vec![
        ("_token", csrf.clone()), ("foreign_type", "comment".to_string()),
        ("foreign_id", action.foreign_id.clone()), ("is_positive", u8::from(is_positive).to_string()),
        ("comment-likes-count", action.likes_count.max(0).to_string()), ("comment-likes-sum", action.likes_sum.to_string()),
        ("like-comment-status", u8::from(action.liked).to_string()), ("unlike-comment-status", u8::from(action.disliked).to_string()),
    ]).await?;
    // `likes_count` is the total number of votes (likes plus dislikes), so switching sides
    // leaves it unchanged. The transition above mirrors the server's vote semantics; the
    // next comment refresh remains authoritative.
    Ok(json!({
        "success": true,
        "likesCount": post.likes_count.max(0),
        "likesSum": post.likes_sum,
        "liked": post.liked,
        "disliked": post.disliked,
    }))
}

// Keep tests of model behavior independent of Tauri or the live site.
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_limit_is_counted_in_characters_not_utf8_bytes() {
        let long = "评".repeat(MAX_TEXT_CHARS);
        assert_eq!(comment_text(&long, true).unwrap().chars().count(), MAX_TEXT_CHARS);
        assert!(comment_text(&format!("{long}评"), true).is_err());
        assert!(comment_text(&long, true).is_ok());
    }

    #[test]
    fn a_comment_is_rejected_if_blank_or_not_numeric() {
        assert!(comment_text(" \t\n", true).is_err());
        assert!(parser::comment_code("foo").is_err());
        assert!(parser::comment_code("../login").is_err());
        assert!(csrf("bad\r\nvalue").is_err());
        assert!(!is_positive_id(&"9".repeat(129)));
    }

    fn seeded(is_positive: bool) -> CommentReaction {
        CommentReaction { foreign_id: "19".into(), is_positive, likes_count: 3, likes_sum: 2, liked: false, disliked: false, liked_options: None }
    }

    #[test]
    fn toggling_preserves_foreign_id_and_correct_rating_count() {
        let up = next_reaction(&seeded(true), true);
        assert_eq!((up.likes_count, up.likes_sum, up.liked, up.disliked), (4, 3, true, false));
        let unliked = next_reaction(&up, true);
        assert_eq!((unliked.likes_count, unliked.likes_sum, unliked.liked, unliked.disliked), (3, 2, false, false));
        let down = next_reaction(&seeded(false), false);
        assert_eq!((down.likes_count, down.likes_sum, down.liked, down.disliked), (4, 1, false, true));
        let undisliked = next_reaction(&down, false);
        assert_eq!((undisliked.likes_count, undisliked.likes_sum, undisliked.liked, undisliked.disliked), (3, 2, false, false));
        let switched = next_reaction(&up, false);
        assert_eq!((switched.likes_count, switched.likes_sum, switched.liked, switched.disliked), (4, 1, false, true));
        let switched_back = next_reaction(&switched, true);
        assert_eq!((switched_back.likes_count, switched_back.likes_sum, switched_back.liked, switched_back.disliked), (4, 3, true, false));
        assert_eq!(switched_back.foreign_id, "19");
    }
}
