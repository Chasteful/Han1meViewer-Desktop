//! Pure parser tests driven by hand-written HTML fixtures that mirror the
//! structure the hanime1.me pages expose (selectors are ported from the
//! Android reference implementation's `Parser.kt`).

use han1me_viewer_lib::parser::{
    absolute_url, extract_error_message, extract_token_from_login_page, parse_home, parse_my_list,
    parse_playlist_page, parse_playlist_summaries, parse_search, parse_user_account, parse_user_page,
    parse_video, user_id_from_href, video_code_from,
};
use han1me_viewer_lib::store::normalize_base_url;

const BASE: &str = "https://hanime1.me";

// ---------------------------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------------------------

fn card(code: &str, title: &str) -> String {
    format!(
        r#"<div class="horizontal-card"><a href="/watch?v={code}"><div class="thumb-container"><img src="/img/{code}.jpg" alt=""><div class="duration">12:34</div><div class="stat-item">4.5</div><div class="stat-item">1.2K views</div></div></a><div class="title">{title}</div><div class="subtitle">Artist {code} • 2025-01-02</div><div class="stats-container"><div class="stat-item">7</div></div></div>"#
    )
}

fn home_fixture() -> String {
    let mut rows = String::new();
    for i in 0..14u32 {
        let inner = match i {
            0 | 1 | 2 | 3 | 5 | 6 | 7 | 8 | 10 | 11 | 13 => card(&format!("{}", 1000 + i), &format!("Card {i}")),
            12 => r#"<a class="home-rows-videos-div" href="/watch?v=9001"><img src="/img/9001.jpg" alt=""><div class="home-rows-videos-title">Trailer One</div><div class="video-card-inner"><div class="hidden-xs">2025-02-01</div></div></a>"#.to_string(),
            _ => String::new(),
        };
        rows.push_str(&format!("<div class=\"home-row\">{inner}</div>"));
    }
    format!(
        r#"<!doctype html><html><body>
<form><input type="hidden" name="_token" value="tok123"></form>
<div id="user-modal-dp-wrapper"><img src="/images/avatar.png"><span id="user-modal-name">Tester</span></div>
<a id="user-modal-trigger" href="/user/4242">profile</a>
<div class="banner-prev"><img src="/images/banner.jpg" alt="Banner Title"></div>
<div id="home-banner-wrapper"><h4>Banner desc</h4><script>var banner = '/watch?v=555';</script></div>
<div id="home-rows-wrapper">{rows}</div>
</body></html>"#
    )
}

fn video_fixture() -> String {
    r#"<!doctype html><html><body>
<input type="hidden" name="_token" value="csrf-video">
<input type="hidden" name="like-user-id" value="4242">
<input type="hidden" name="like-status" value="1">
<input type="hidden" name="likes-count" value="1234">
<input type="hidden" name="unlikes-count" value="7">
<h4 id="shareBtn-title">Video Title JP</h4>
<video id="player" poster="/covers/777.jpg">
  <source src="/media/777-1080p.mp4" size="1080" type="video/mp4">
  <source src="/media/777-720p.mp4" size="720" type="video/mp4">
  <source src="/media/777-unknown.mp4" type="video/mp4">
</video>
<div class="video-details-wrapper">
  <div class="top"><div class="inner"><div class="views-line">觀看次數：1.2萬次 2025-01-02</div></div></div>
  <div class="detail-line"><p class="caption-title">Chinese Title</p><div class="video-caption-text">Introduction text</div></div>
  <div class="artist-row"><a href="/artist/9"><div><img src="/avatars/artist.jpg" style="position: absolute; border-radius: 50%;"></div></a></div>
  <div class="artist-block"><a id="video-artist-name" href="/artist/9">Artist Name</a><p>Action</p></div>
</div>
<div class="tag-block">
  <div class="single-video-tag"><a href="/search?tags%5B%5D=romance">#Romance (1)</a></div>
  <div class="single-video-tag"><a href="/search?tags%5B%5D=action">#Action</a></div>
  <div class="single-video-tag"><span>No link</span></div>
</div>
<label id="playlist-save-checkbox"><input type="checkbox" checked> Watch Later</label>
<div class="playlist-checkbox-wrapper"><span>My List A</span><input id="listA" type="checkbox" checked></div>
<div class="playlist-checkbox-wrapper"><span>My List B</span><input id="listB" type="checkbox"></div>
<div class="video-playlist-wrapper">
  <div id="playlist-top-block"><h4><a href="/playlist?list=pl1">Playlist Name</a></h4></div>
  <div id="playlist-scroll">
    <div class="playlist-hover-wrap videos-scroll" data-href="/watch?v=8001">
      <div class="thumb-container"><img class="main-thumb" src="/img/8001.jpg"><div class="duration">10:00</div><div class="stat-item">4.8</div><div class="stat-item">5K views</div></div>
      <h4 class="video-title"><a href="/watch?v=8001">Playlist Item 1</a></h4>
      <div class="meta-author"><a href="/artist/1">Artist P</a></div>
      <div class="meta-stats"><a href="/genre/action">Action</a><span>2025-01-01</span></div>
    </div>
    <div class="playlist-hover-wrap videos-scroll" data-href="/watch?v=8002">
      <div class="thumb-container"><img class="main-thumb" src="/img/8002.jpg"><div class="duration">09:00</div><div class="stat-item">4.1</div><div class="stat-item">2K views</div></div>
      <h4 class="video-title"><a href="/watch?v=8002">Playlist Item 2</a></h4>
      <div class="meta-author"><a href="/artist/2">Artist Q</a></div>
      <div class="meta-stats"><a href="/genre/drama">Drama</a><span>2025-01-02</span></div>
    </div>
  </div>
</div>
<div id="variation-switcher-bar">
  <button type="button" data-var-key="v2" class="active">Version 2</button>
  <button type="button" data-var-key="v1">Version 1</button>
</div>
<div id="related-tabcontent"><div>
  <div class="horizontal-card"><a href="/watch?v=8101"><div class="thumb-container"><img src="/img/8101.jpg"><div class="duration">11:00</div><div class="stat-item">4.0</div><div class="stat-item">1K views</div></div></a><div class="title">Related One</div><div class="subtitle">Artist R • 2025-01-03</div></div>
</div></div>
<a class="video-comic-btn" href="https://comic.example/1">Comic</a>
<span id="tab-comments-count">42</span>
<script>
var playbackVersions = [
  {"key":"v1","title":"Version 1","duration_text":"12:00","qualities":{"1080p":"/v/1-1080.mp4","720p":"/v/1-720.mp4"}},
  {"key":"v2","title":"Version 2","duration_text":"10:00","sd":"/v/2-480p.mp4"}
];
var activeKey = "v2";
</script>
</body></html>"#
        .to_string()
}

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------

#[test]
fn absolute_url_resolves_site_relative_paths() {
    assert_eq!(
        absolute_url(BASE, "/watch?v=1"),
        "https://hanime1.me/watch?v=1"
    );
    assert_eq!(
        absolute_url(BASE, "images/a.jpg"),
        "https://hanime1.me/images/a.jpg"
    );
    assert_eq!(
        absolute_url("https://hanime1.me/", "https://cdn.example/x.jpg"),
        "https://cdn.example/x.jpg"
    );
    assert_eq!(absolute_url(BASE, "data:image/png;base64,AAA"), "data:image/png;base64,AAA");
    assert_eq!(absolute_url(BASE, "   "), "");
    assert_eq!(absolute_url("not a url", "/x"), "/x");
}

#[test]
fn video_code_is_extracted_from_watch_urls() {
    assert_eq!(video_code_from("https://hanime1.me/watch?v=12345").as_deref(), Some("12345"));
    assert_eq!(video_code_from("/watch?v=777").as_deref(), Some("777"));
    assert_eq!(video_code_from("https://hanime1.me/watch?t=1&v=99").as_deref(), Some("99"));
    assert_eq!(video_code_from("https://hanime1.me/search?query=x"), None);
    assert_eq!(video_code_from(""), None);
}

#[test]
fn login_token_and_form_errors_are_extracted() {
    let login = r#"<html><body><form><input type="hidden" name="_token" value="abc123"></form></body></html>"#;
    assert_eq!(extract_token_from_login_page(login).as_deref(), Some("abc123"));
    assert_eq!(extract_token_from_login_page("<html><body><input name=\"_token\" value=\"\"></body></html>"), None);
    assert_eq!(extract_token_from_login_page("<html><body>nothing</body></html>"), None);

    assert_eq!(
        extract_error_message(r#"<div class="alert-danger">  Bad   credentials </div>"#).as_deref(),
        Some("Bad credentials")
    );
    assert_eq!(extract_error_message(""), None);
    assert_eq!(extract_error_message("<div>ok</div>"), None);
}

#[test]
fn base_url_normalisation() {
    assert_eq!(normalize_base_url("hanime1.me/").unwrap(), "https://hanime1.me");
    assert_eq!(
        normalize_base_url("https://hanime1.me/?x=1#frag").unwrap(),
        "https://hanime1.me"
    );
    assert_eq!(
        normalize_base_url("http://127.0.0.1:8080/").unwrap(),
        "http://127.0.0.1:8080"
    );
    assert!(normalize_base_url("   ").is_err());
    assert!(normalize_base_url("ftp://example.com").is_err());
}

// ---------------------------------------------------------------------------------------------
// Home
// ---------------------------------------------------------------------------------------------

#[test]
fn parse_home_extracts_account_banner_and_all_rows() {
    let home = parse_home(&home_fixture(), BASE);

    assert_eq!(home.csrf_token.as_deref(), Some("tok123"));
    assert_eq!(home.username.as_deref(), Some("Tester"));
    assert_eq!(home.user_id.as_deref(), Some("4242"));
    assert_eq!(
        home.avatar_url.as_deref(),
        Some("https://hanime1.me/images/avatar.png")
    );

    let banner = home.banner.expect("banner should be parsed");
    assert_eq!(banner.title, "Banner Title");
    assert_eq!(banner.description.as_deref(), Some("Banner desc"));
    assert_eq!(banner.pic_url, "https://hanime1.me/images/banner.jpg");
    assert_eq!(banner.video_code.as_deref(), Some("555"));

    assert_eq!(home.latest_release[0].video_code, "1000");
    assert_eq!(home.latest_hanime[0].video_code, "1001");
    assert_eq!(home.ecchi_anime[0].video_code, "1002");
    assert_eq!(home.short_episode_anime[0].video_code, "1003");
    assert_eq!(home.motion_anime[0].video_code, "1005");
    assert_eq!(home.three_dcg[0].video_code, "1006");
    assert_eq!(home.two_point_five_d_anime[0].video_code, "1007");
    assert_eq!(home.two_d_anime[0].video_code, "1008");
    assert_eq!(home.ai_generated[0].video_code, "1010");
    assert_eq!(home.mmd[0].video_code, "1011");
    assert_eq!(home.watching_now[0].video_code, "1013");
    assert!(home.cosplay.is_empty());

    let first = &home.latest_release[0];
    assert_eq!(first.title, "Card 0");
    assert_eq!(first.cover_url, "https://hanime1.me/img/1000.jpg");
    assert_eq!(first.item_type, 0);
    assert_eq!(first.duration.as_deref(), Some("12:34"));
    assert_eq!(first.views.as_deref(), Some("1.2K views"));
    assert_eq!(first.current_artist.as_deref(), Some("Artist 1000"));
    assert_eq!(first.upload_time.as_deref(), Some("2025-01-02"));
    assert_eq!(first.reviews.as_deref(), Some("7"));
    assert_eq!(first.like_rate, None);

    assert_eq!(home.new_anime_trailer.len(), 1);
    let trailer = &home.new_anime_trailer[0];
    assert_eq!(trailer.video_code, "9001");
    assert_eq!(trailer.title, "Trailer One");
    assert_eq!(trailer.item_type, 1);
    assert_eq!(trailer.cover_url, "https://hanime1.me/img/9001.jpg");
    assert_eq!(trailer.upload_time.as_deref(), Some("2025-02-01"));
}

#[test]
fn parse_home_without_content_is_empty_and_does_not_panic() {
    let home = parse_home("<html><body><div id=\"home-rows-wrapper\"></div></body></html>", BASE);
    assert!(home.username.is_none());
    assert!(home.banner.is_none());
    assert!(home.latest_release.is_empty());
    assert!(home.new_anime_trailer.is_empty());
}

// ---------------------------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------------------------

#[test]
fn parse_search_reads_normal_cards_and_max_page() {
    let html = format!(
        r#"<html><body><input id="skip-page-input" oninput="validateNumberInput(this, 1, 7)"><div class="content-padding-new">{}{}</div></body></html>"#,
        card("2001", "One"),
        card("2002", "Two")
    );
    let result = parse_search(&html, BASE, 3);
    assert_eq!(result.items.len(), 2);
    assert_eq!(result.total_pages, 7);
    assert_eq!(result.page, 3);
    assert_eq!(result.items[0].video_code, "2001");
    assert_eq!(result.items[1].title, "Two");
}

#[test]
fn parse_search_reads_simplified_cards() {
    let html = r#"<html><body><div class="home-rows-videos-wrapper">
<a class="home-rows-videos-div" href="/watch?v=2101"><img src="/i/1.jpg"><div class="home-rows-videos-title">S1</div></a>
<a class="home-rows-videos-div" href="/watch?v=2102"><img src="/i/2.jpg"><div class="home-rows-videos-title">S2</div></a>
</div></body></html>"#;
    let result = parse_search(html, BASE, 1);
    assert_eq!(result.items.len(), 2);
    assert_eq!(result.total_pages, 1);
    assert_eq!(result.items[0].item_type, 1);
    assert_eq!(result.items[0].video_code, "2101");
    assert_eq!(result.items[1].video_code, "2102");
    assert_eq!(result.items[1].title, "S2");
}

#[test]
fn parse_like_rate_from_card_and_playlist_stats() {
    let html = r#"<html><body><div class="content-padding-new">
<div class="horizontal-card">
  <a href="/watch?v=2201"><div class="thumb-container"><img src="/img/2201.jpg" alt="">
    <div class="duration">09:33</div>
    <div class="stat-item"><span class="material-symbols-rounded">thumb_up</span> 99%</div>
    <div class="stat-item">6.2万次</div>
  </div></a>
  <div class="title">KarinChan</div>
  <div class="subtitle">Kalluu • 5天前</div>
</div>
<div class="horizontal-card">
  <a href="/watch?v=2202"><div class="thumb-container"><img src="/img/2202.jpg" alt="">
    <div class="duration">08:00</div>
    <div class="stat-item">4.5</div>
    <div class="stat-item">1.2K views</div>
  </div></a>
  <div class="title">Old Card</div>
  <div class="subtitle">Artist Old • 2025-01-02</div>
</div>
</div></body></html>"#;
    let result = parse_search(html, BASE, 1);
    assert_eq!(result.items.len(), 2);
    let first = &result.items[0];
    assert_eq!(first.like_rate.as_deref(), Some("99%"));
    assert_eq!(first.views.as_deref(), Some("6.2万次"));
    assert_eq!(first.upload_time.as_deref(), Some("5天前"));
    assert_eq!(result.items[1].like_rate, None);
    assert_eq!(result.items[1].reviews, None);

    let video_html = video_fixture().replace(
        r#"<div class="thumb-container"><img class="main-thumb" src="/img/8001.jpg"><div class="duration">10:00</div><div class="stat-item">4.8</div><div class="stat-item">5K views</div></div>"#,
        r#"<div class="thumb-container"><img class="main-thumb" src="/img/8001.jpg"><div class="duration">10:00</div><div class="stat-item"><span class="material-symbols-rounded">thumb_up</span> 97%</div><div class="stat-item">5K views</div></div>"#,
    );
    let video = parse_video(&video_html, BASE).expect("video should parse");
    let playlist = video.playlist.expect("playlist should parse");
    assert_eq!(playlist.video[0].like_rate.as_deref(), Some("97%"));
    assert_eq!(playlist.video[1].like_rate, None);
}

// ---------------------------------------------------------------------------------------------
// Lists / playlists
// ---------------------------------------------------------------------------------------------

#[test]
fn parse_my_list_keeps_playlist_item_ids() {
    let item = card("3001", "Liked One")
        .replace("class=\"horizontal-card\"", "class=\"user-tab-item-wrapper\" id=\"playlist-item-501\"");
    let html = format!(
        r#"<html><body><input type="hidden" name="_token" value="tok-my"><div id="playlist-show-description">My liked list</div><div class="horizontal-row">{item}</div><input id="skip-page-input" oninput="validateNumberInput(this, 1, 4)"></body></html>"#
    );
    let result = parse_my_list(&html, BASE);
    assert_eq!(result.items.len(), 1);
    assert_eq!(result.items[0].video_code, "3001");
    assert_eq!(result.items[0].playlist_item_id.as_deref(), Some("501"));
    assert_eq!(result.description.as_deref(), Some("My liked list"));
    assert_eq!(result.csrf_token.as_deref(), Some("tok-my"));
    assert_eq!(result.max_page, 4);
}

#[test]
fn parse_playlist_page_uses_playlist_description_and_pagination() {
    let item = card("3101", "Custom One")
        .replace("class=\"horizontal-card\"", "class=\"user-tab-item-wrapper\" id=\"playlist-item-88\"");
    let html = format!(
        r#"<html><body><input type="hidden" name="_token" value="tok-pl"><p class="playlist-description">Custom list</p><div class="playlist-video-list">{item}</div><ul class="pagination"><li><a class="page-link" href="/playlist?list=abc&amp;page=3">3</a></li></ul></body></html>"#
    );
    let result = parse_playlist_page(&html, BASE);
    assert_eq!(result.items.len(), 1);
    assert_eq!(result.items[0].playlist_item_id.as_deref(), Some("88"));
    assert_eq!(result.description.as_deref(), Some("Custom list"));
    assert_eq!(result.max_page, 3);
}

#[test]
fn parse_playlist_summaries_reads_codes_titles_and_totals() {
    let html = r#"<html><body><input type="hidden" name="_token" value="tok-lists"><div class="user-tab-item-wrapper"><a class="video-link" href="/playlist?list=abc123&amp;page=1"><img class="main-thumb" src="/img/pl.jpg"></a><div class="title">My Playlist</div><div class="stat-item">12 videos</div></div></body></html>"#;
    let result = parse_playlist_summaries(html, BASE);
    assert_eq!(result.playlists.len(), 1);
    let p = &result.playlists[0];
    assert_eq!(p.list_code, "abc123");
    assert_eq!(p.title, "My Playlist");
    assert_eq!(p.total, 12);
    assert_eq!(p.cover_url.as_deref(), Some("https://hanime1.me/img/pl.jpg"));
    assert_eq!(result.csrf_token.as_deref(), Some("tok-lists"));
    assert_eq!(result.max_page, 1);
}

#[test]
fn parse_playlist_summaries_reads_home_horizontal_card_previews() {
    let html = r#"<html><body>
<div class="home-rows-videos-wrapper horizontal-row">
  <div title="test" class="video-item-container">
    <div class="horizontal-card">
      <a href="/playlist?list=1138171" class="video-link"><img class="main-thumb" src="/img/pl.jpg"></a>
      <div class="title">test</div>
      <div class="stat-item">1 个视频</div>
    </div>
  </div>
  <div title="video" class="video-item-container">
    <div class="horizontal-card">
      <a href="/watch?v=100" class="video-link"><img class="main-thumb" src="/img/v.jpg"></a>
      <div class="title">a video</div>
    </div>
  </div>
</div>
</body></html>"#;
    let result = parse_playlist_summaries(html, BASE);
    assert_eq!(result.playlists.len(), 1);
    let p = &result.playlists[0];
    assert_eq!(p.list_code, "1138171");
    assert_eq!(p.title, "test");
    assert_eq!(p.total, 1);
    assert_eq!(p.cover_url.as_deref(), Some("https://hanime1.me/img/pl.jpg"));
}

// ---------------------------------------------------------------------------------------------
// User account
// ---------------------------------------------------------------------------------------------

#[test]
fn parse_user_account_extracts_profile_fields() {
    let html = r#"<html><head><meta name="csrf-token" content="meta-token"></head><body>
<img id="playlist-avatar" src="/avatars/me.png">
<input name="name" value="Tester">
<input id="email" name="email" value="tester@example.com">
<div class="profile-sub-stats-id">ID: 4242</div>
<span id="user-modal-created">2024-01-01</span>
<div class="profile-sub-stats-new-line">10 subscribers 20 videos</div>
</body></html>"#;
    let account = parse_user_account(html, BASE).expect("account should parse");
    assert_eq!(account.csrf_token.as_deref(), Some("meta-token"));
    assert_eq!(account.avatar_url, "https://hanime1.me/avatars/me.png");
    assert_eq!(account.username, "Tester");
    assert_eq!(account.email, "tester@example.com");
    assert_eq!(account.user_id, "4242");
    assert_eq!(account.joined_label.as_deref(), Some("2024-01-01"));
    assert_eq!(account.subscriber_count, 10);
    assert_eq!(account.video_count, 20);
    assert!(account.email_editable);

    let disabled = html.replace(r#"<input id="email" name="email" value="tester@example.com">"#, r#"<input id="email" name="email" value="tester@example.com" disabled>"#);
    let account = parse_user_account(&disabled, BASE).unwrap();
    assert!(!account.email_editable);
}

#[test]
fn parse_user_account_surfaces_form_errors() {
    let err = parse_user_account(r#"<html><body><div class="alert-danger"> Invalid credentials </div></body></html>"#, BASE)
        .expect_err("form error should be reported");
    assert_eq!(err.code, "invalid");
    assert_eq!(err.message, "Invalid credentials");

    let err = parse_user_account("<html><body>empty</body></html>", BASE).unwrap_err();
    assert_eq!(err.code, "parse");
}

#[test]
fn parse_user_page_extracts_profile_home_and_playlists() {
    let item = card("9001", "Uploaded One").replace(
        "class=\"horizontal-card\"",
        "class=\"video-item-container\"",
    );
    let html = format!(
        r#"<html><head><meta name="csrf-token" content="meta-token"></head><body>
        <h1 class="profile-display-name">Uploader Name</h1>
        <div class="profile-sub-stats-id">ID : 12345</div>
        <div class="profile-avatar-wrapper"><img src="/avatars/user.jpg"></div>
        <div class="profile-sub-stats-new-line">1,234 位订阅者 56 个视频</div>
        <a class="horizontal-row-title" href="/user/12345/likes">点赞的视频</a>
        <div class="horizontal-row">{item}</div>
        <div class="user-tab-item-wrapper"><a class="video-link" href="/playlist?list=pl42&amp;page=1"><img class="main-thumb" src="/img/pl.jpg"></a><div class="title">My Playlist</div><div class="stat-item">3 videos</div></div>
        <form id="user-subscribe-form"><input type="hidden" name="_token" value="form-token"><input type="hidden" name="subscribe-artist-id" value="77"><input type="hidden" name="subscribe-status" value=""></form>
        </body></html>"#
    );
    let page = parse_user_page(&html, BASE, 1).expect("user page should parse");
    assert_eq!(page.user_id, "12345");
    assert_eq!(page.name, "Uploader Name");
    assert_eq!(page.avatar_url, "https://hanime1.me/avatars/user.jpg");
    assert_eq!(page.subscriber_count, 1234);
    assert_eq!(page.video_count, 56);
    assert_eq!(page.likes.len(), 1);
    assert_eq!(page.likes[0].video_code, "9001");
    assert!(page.videos.is_empty());
    assert_eq!(page.playlists.len(), 1);
    assert_eq!(page.playlists[0].list_code, "pl42");
    assert_eq!(page.playlists[0].title, "My Playlist");
    assert!(page.can_subscribe);
    assert!(!page.is_subscribed);
    assert_eq!(page.subscribe_artist_id.as_deref(), Some("77"));
    assert_eq!(page.csrf_token.as_deref(), Some("form-token"));
    assert_eq!(page.total_pages, 1);
}

#[test]
fn parse_user_page_extracts_activity_rows_and_pagination() {
    let html = r#"<html><body>
        <h1 class="profile-display-name">Uploader</h1>
        <div class="user-activity-row" id="user-comments-reply-1">
          <div class="playlist-video-card">
            <div class="video-thumb-container"><a href="/watch?v=555"><img class="main-thumb" src="/covers/555.jpg"></a></div>
            <h4 class="video-title"><a href="/watch?v=555">Reply text</a></h4>
          </div>
          <div class="meta-author"><a>Alice</a></div>
          <div class="meta-stats"><span>2 赞</span><span>回复</span><span>刚刚</span></div>
        </div>
        <ul class="pagination"><li><a class="page-link" href="/user/1/comments?page=3">3</a></li></ul>
        </body></html>"#;
    let page = parse_user_page(html, BASE, 1).expect("activity page should parse");
    assert_eq!(page.activities.len(), 1);
    let activity = &page.activities[0];
    assert_eq!(activity.video_code, "555");
    assert_eq!(activity.label, "Alice");
    assert_eq!(activity.content, "Reply text");
    assert_eq!(activity.likes_text, "2 赞");
    assert_eq!(activity.time_text, "刚刚");
    assert!(activity.is_reply);
    assert_eq!(activity.target_url, "https://hanime1.me/watch?v=555");
    assert_eq!(page.total_pages, 3);
}

#[test]
fn user_id_is_extracted_from_profile_links() {
    assert_eq!(user_id_from_href("/user/67890").as_deref(), Some("67890"));
    assert_eq!(
        user_id_from_href("https://hanime1.me/user/67890?tab=video").as_deref(),
        Some("67890")
    );
    assert_eq!(user_id_from_href("/artist/9"), None);
}

// ---------------------------------------------------------------------------------------------
// Video
// ---------------------------------------------------------------------------------------------

#[test]
fn parse_video_extracts_full_detail() {
    let video = parse_video(&video_fixture(), BASE).expect("video page should parse");

    assert_eq!(video.title, "Video Title JP");
    assert_eq!(video.cover_url, "https://hanime1.me/covers/777.jpg");
    assert_eq!(video.chinese_title.as_deref(), Some("Chinese Title"));
    assert_eq!(video.introduction.as_deref(), Some("Introduction text"));
    assert_eq!(video.upload_time.as_deref(), Some("2025-01-02"));
    assert_eq!(video.views.as_deref(), Some("1.2萬次"));
    assert_eq!(video.csrf_token.as_deref(), Some("csrf-video"));
    assert_eq!(video.current_user_id.as_deref(), Some("4242"));
    assert!(video.is_fav);
    assert!(!video.is_unlike);
    assert_eq!(video.fav_times, Some(1234));
    assert_eq!(video.unlikes_count, Some(7));

    // Direct <video><source> children with explicit resolutions, Unknown last.
    let qualities: Vec<&str> = video.video_urls.iter().map(|s| s.quality.as_str()).collect();
    assert_eq!(qualities, vec!["1080P", "720P", "Unknown"]);
    assert_eq!(video.video_urls[0].link, "https://hanime1.me/media/777-1080p.mp4");
    assert_eq!(video.video_urls[0].subtype.as_deref(), Some("mp4"));
    assert_eq!(video.video_urls[2].link, "https://hanime1.me/media/777-unknown.mp4");

    assert_eq!(video.tags, vec!["Romance", "Action"]);
    assert!(video.my_list.is_watch_later);
    assert_eq!(video.my_list.my_list_info.len(), 2);
    assert_eq!(video.my_list.my_list_info[0].code, "listA");
    assert_eq!(video.my_list.my_list_info[0].title, "My List A");
    assert!(video.my_list.my_list_info[0].is_selected);
    assert_eq!(video.my_list.my_list_info[1].code, "listB");
    assert!(!video.my_list.my_list_info[1].is_selected);

    // Playlist (new hover-wrap layout).
    let playlist = video.playlist.expect("playlist should parse");
    assert_eq!(playlist.playlist_name.as_deref(), Some("Playlist Name"));
    assert_eq!(playlist.video.len(), 2);
    let first = &playlist.video[0];
    assert_eq!(first.video_code, "8001");
    assert_eq!(first.title, "Playlist Item 1");
    assert!(first.is_playing);
    assert_eq!(first.duration.as_deref(), Some("10:00"));
    assert_eq!(first.views.as_deref(), Some("5K views"));
    assert_eq!(first.reviews.as_deref(), Some("4.8"));
    assert_eq!(first.current_artist.as_deref(), Some("Artist P"));
    assert_eq!(first.genre.as_deref(), Some("Action"));
    assert_eq!(first.upload_time.as_deref(), Some("2025-01-01"));
    assert_eq!(first.cover_url, "https://hanime1.me/img/8001.jpg");
    assert!(playlist.video[1].is_playing);

    // Related videos.
    assert_eq!(video.related_hanimes.len(), 1);
    assert_eq!(video.related_hanimes[0].video_code, "8101");
    assert_eq!(video.related_hanimes[0].title, "Related One");

    // Artist.
    let artist = video.artist.expect("artist should parse");
    assert_eq!(artist.name, "Artist Name");
    assert_eq!(artist.avatar_url.as_deref(), Some("https://hanime1.me/avatars/artist.jpg"));
    assert_eq!(artist.genre.as_deref(), Some("Action"));

    assert_eq!(video.original_comic.as_deref(), Some("https://comic.example/1"));
    assert_eq!(video.comment_count, Some(42));

    // Versions: ordered by the switcher bar; active key from the script.
    assert_eq!(video.versions.len(), 2);
    assert_eq!(video.versions[0].key, "v2");
    assert_eq!(video.versions[1].key, "v1");
    assert_eq!(video.current_version_key.as_deref(), Some("v2"));
    assert_eq!(video.versions[0].title, "Version 2");
    assert_eq!(video.versions[0].duration_text.as_deref(), Some("10:00"));
    assert_eq!(video.versions[0].video_urls.len(), 1);
    assert_eq!(video.versions[0].video_urls[0].quality, "480P");
    let v1_qualities: Vec<&str> = video.versions[1]
        .video_urls
        .iter()
        .map(|s| s.quality.as_str())
        .collect();
    assert_eq!(v1_qualities, vec!["1080P", "720P"]);
    assert_eq!(video.versions[1].video_urls[0].link, "/v/1-1080.mp4");
}

#[test]
fn parse_video_prefers_source_data_src_and_falls_back_to_src() {
    let html = r#"<!doctype html><html><body>
<h4 id="shareBtn-title">Video Title</h4>
<video id="player" poster="/covers/1.jpg">
  <source data-src="/media/1080-from-data.mp4" src="/media/1080-from-src.mp4" size="1080" type="video/mp4">
  <source data-src="/media/720-from-data.mp4" size="720" type="video/mp4">
  <source data-src="" src="/media/480-from-src.mp4" size="480" type="video/mp4">
  <source src="/media/360-from-src.mp4" size="360" type="video/mp4">
</video>
</body></html>"#;
    let video = parse_video(html, BASE).expect("video page should parse");
    let links: Vec<&str> = video.video_urls.iter().map(|s| s.link.as_str()).collect();
    assert_eq!(
        links,
        vec![
            "https://hanime1.me/media/1080-from-data.mp4",
            "https://hanime1.me/media/720-from-data.mp4",
            "https://hanime1.me/media/480-from-src.mp4",
            "https://hanime1.me/media/360-from-src.mp4",
        ]
    );
}

#[test]
fn parse_video_reports_missing_page_title() {
    let err = parse_video("<html><body><p>blocked</p></body></html>", BASE).unwrap_err();
    assert_eq!(err.code, "parse");
}

#[test]
fn parse_video_preserves_caption_line_breaks() {
    let html = video_fixture().replace(
        r#"<div class="video-caption-text">Introduction text</div>"#,
        r#"<div class="video-caption-text">
            Title / タイトル: First   Title
            <br>
            Brand / ブランド: Some Brand<br/>
            <div>Release / 販売日: 2026/07/03</div>
            <p>  Support the Author by purchasing HERE!  </p>
            https://example.com/work
        </div>"#,
    );
    let video = parse_video(&html, BASE).expect("video page should parse");
    assert_eq!(
        video.introduction.as_deref(),
        Some(
            "Title / タイトル: First Title\n\
             Brand / ブランド: Some Brand\n\
             Release / 販売日: 2026/07/03\n\
             Support the Author by purchasing HERE!\n\
             https://example.com/work"
        )
    );
}
