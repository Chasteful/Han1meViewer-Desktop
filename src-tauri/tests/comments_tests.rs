//! Offline regression tests for the comment API's HTML and JSON projections.

use han1me_viewer_lib::parser::parse_comment_page;
use serde_json::json;

const FUNCTION: &str = r#"<div id="comment-like-form-wrapper"><input type="hidden" name="_token" value="csrf"><input type="hidden" name="foreign_type" value="comment"><input type="hidden" name="foreign_id" value="901"><input type="hidden" name="is_positive" value="1"><input type="hidden" name="comment-likes-count" value="3"><input type="hidden" name="comment-likes-sum" value="2"><input type="hidden" name="like-comment-status" value="0"><input type="hidden" name="unlike-comment-status" value="0"></div>"#;

fn card(id: &str, body: &str) -> String {
    format!(r#"<div class="comment-item-block" data-comment-id="{id}"><div class="comment-index-text"><a>Alice</a><span>2小時前</span></div><div><span class="comment-index-text">{body}</span><span class="comment-index-text">Alias</span></div>{FUNCTION}<div class="load-replies-btn"><div class="load-replies-btn-text">查看 2 則回覆</div></div></div>"#)
}

#[test]
fn pages_project_raw_card_content_and_allow_reply_ids() {
    let html = format!(r#"<input type="hidden" name="comment-user-id" value="42"><div id="comment-scroll-sentinel" data-has-more="1" data-next-offset="100"></div>{}"#, card("701", "first &lt;b&gt;literal&lt;/b&gt;<br>second\nline"));
    let page = parse_comment_page(&json!({"items_html": html}).to_string()).unwrap();
    assert_eq!(page.user_id.as_deref(), Some("42"));
    assert_eq!(page.csrf_token.as_deref(), Some("csrf"));
    assert!(page.has_more);
    assert_eq!(page.next_offset, Some(100));
    assert_eq!(page.items.len(), 1);
    let comment = &page.items[0];
    assert_eq!((comment.id.as_deref(), comment.key.as_str()), (Some("701"), "701"));
    assert_eq!(comment.reply_target_id.as_deref(), Some("901"));
    assert_eq!(comment.content, "first <b>literal</b>\nsecond\nline");
    assert_eq!((comment.username.as_str(), comment.date.as_str(), comment.reply_count), ("Alice", "2小時前", 2));
    assert!(comment.has_more_replies);
    let action = comment.action.as_ref().unwrap();
    assert_eq!((action.foreign_id.as_str(), action.is_positive, action.likes_count, action.likes_sum, action.liked), ("901", true, 3, 2, false));
    assert!(parse_comment_page("{}").is_err());
    assert!(parse_comment_page(&json!({"has_more": true, "items_html": ""}).to_string()).is_err());
    assert!(parse_comment_page(r#"{"has_more":false,"items_html":"<div class='comment-item-block'></div>"}"#).is_err());
    let empty = parse_comment_page(r#"{"has_more":false,"items_html":"","comment_count":0}"#).unwrap();
    assert!(empty.items.is_empty());
    assert_eq!(empty.total_count, Some(0));
    let anonymous = parse_comment_page(r#"{"has_more":false,"items_html":"<div class='comment-item-block' data-comment-id='702'><div class='comment-index-text'><a>Bob</a><span>刚刚</span></div><span class='comment-index-text'>only reading</span></div>"}"#).unwrap();
    assert_eq!(anonymous.items.len(), 1);
    assert_eq!((anonymous.items[0].id.as_deref(), anonymous.items[0].content.as_str()), (Some("702"), "only reading"));
    assert!(anonymous.items[0].action.is_none());
}
