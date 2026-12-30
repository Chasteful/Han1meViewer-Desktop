//! HTML parsers ported from the Android reference project (Han1meViewer `Parser.kt`).
//! All functions are pure: they take HTML text and the site base URL, and return models.

use crate::error::AppError;
use crate::models::*;
use regex::Regex;
use scraper::node::Node;
use scraper::{Element, ElementRef, Html, Selector};
use serde_json::Value;
use std::collections::BTreeMap;
use std::sync::LazyLock;
use url::Url;

// ---------------------------------------------------------------------------------------------
// Small DOM helpers
// ---------------------------------------------------------------------------------------------

fn css(selector: &str) -> Selector {
    Selector::parse(selector).unwrap_or_else(|err| panic!("invalid css selector {selector:?}: {err:?}"))
}

fn select_first<'a>(root: ElementRef<'a>, selector: &str) -> Option<ElementRef<'a>> {
    root.select(&css(selector)).next()
}

fn select_all<'a>(root: ElementRef<'a>, selector: &str) -> Vec<ElementRef<'a>> {
    root.select(&css(selector)).collect()
}

fn select_by_class<'a>(root: ElementRef<'a>, class: &str) -> Vec<ElementRef<'a>> {
    select_all(root, &format!(".{}", class.replace(' ', ".")))
}

fn norm_ws(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Equivalent of Jsoup `Element.text()` for the cases we need: all descendant text,
/// with whitespace collapsed.
fn text_of(el: ElementRef<'_>) -> String {
    norm_ws(&el.text().collect::<String>())
}

/// Equivalent of Jsoup `Element.ownText()`: only the element's own text nodes.
fn own_text(el: ElementRef<'_>) -> String {
    let mut out = String::new();
    let mut current = el.first_child();
    while let Some(node) = current {
        if let Node::Text(t) = node.value() {
            out.push_str(&t.text);
        }
        current = node.next_sibling();
    }
    norm_ws(&out)
}

/// Port of WinUI3 `like_rate_from_stat`: the positive rating is the stat item whose own text
/// contains `%` (the item with the `thumb_up` icon), e.g. `99%`.
fn like_rate_from_stat(stat: Option<ElementRef<'_>>) -> Option<String> {
    let stat = stat?;
    let own = own_text(stat);
    let full = text_of(stat);
    if !own.contains('%') && !full.contains("thumb_up") {
        return None;
    }
    if !own.is_empty() {
        return Some(own);
    }
    if let Some(rest) = full.strip_prefix("thumb_up") {
        return non_blank(rest.to_string());
    }
    non_blank(full)
}

/// Extract the video caption while keeping its source line structure. The website renders the
/// caption with `pre-line` once expanded, so `<br>` tags and literal newlines inside text nodes
/// separate fields. Whitespace within a line is collapsed and blank lines are dropped.
fn line_preserving_text(el: ElementRef<'_>) -> String {
    let mut raw = String::new();
    let mut current = el.first_child();
    while let Some(node) = current {
        match node.value() {
            Node::Text(text) => raw.push_str(&text.text),
            Node::Element(element) => {
                let name = element.name();
                if name == "br" {
                    raw.push('\n');
                } else if name != "script" && name != "style" {
                    if let Some(child) = ElementRef::wrap(node) {
                        raw.push('\n');
                        raw.push_str(&child.text().collect::<String>());
                        raw.push('\n');
                    }
                }
            }
            _ => {}
        }
        current = node.next_sibling();
    }

    raw.split('\n')
        .map(norm_ws)
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

fn attr(el: ElementRef<'_>, name: &str) -> Option<String> {
    el.value().attr(name).map(|value| value.trim().to_string())
}

fn non_blank(value: String) -> Option<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    }
}

/// Resolve `raw` against the site base URL. Mirrors Jsoup `Element.absUrl`.
pub fn absolute_url(base: &str, raw: &str) -> String {
    let raw = raw.trim();
    if raw.is_empty() {
        return String::new();
    }
    if raw.starts_with("data:") || raw.starts_with("blob:") {
        return raw.to_string();
    }
    let normalized_base = if base.ends_with('/') {
        base.to_string()
    } else {
        format!("{base}/")
    };
    match Url::parse(&normalized_base).and_then(|b| b.join(raw)) {
        Ok(url) => url.to_string(),
        Err(_) => raw.to_string(),
    }
}

fn abs_attr(el: ElementRef<'_>, name: &str, base: &str) -> String {
    el.value()
        .attr(name)
        .map(|raw| absolute_url(base, raw))
        .unwrap_or_default()
}

/// Extract the numeric video code (`v=...`) from a watch URL. Port of `String.toVideoCode()`.
pub fn video_code_from(raw: &str) -> Option<String> {
    static RE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
            r#"(?:(?:https?:)?//[^\s"'<>/]+|(?:hanime(?:1|one)|javchu)\.(?:com|me))?(?:/[^/?#\s"'<>]+)*/watch\?(?:[^#\s"'<>]*&)?v=(\d+)"#,
        )
        .expect("valid video code regex")
    });
    RE.captures(raw.trim())
        .and_then(|caps| caps.get(1))
        .map(|m| m.as_str().to_string())
}

/// Extract the numeric uploader id from a `/user/<id>` link (also accepts full URLs).
pub fn user_id_from_href(raw: &str) -> Option<String> {
    static RE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"/user/(\d+)(?:[/?#]|$)").expect("valid user id regex")
    });
    RE.captures(raw.trim())
        .and_then(|caps| caps.get(1))
        .map(|m| m.as_str().to_string())
}

fn user_id_from_anchor_ancestors(el: ElementRef<'_>) -> Option<String> {
    el.ancestors()
        .filter_map(ElementRef::wrap)
        .filter(|node| node.value().name() == "a")
        .filter_map(|anchor| attr(anchor, "href"))
        .find_map(|href| user_id_from_href(&href))
}

fn script_texts(body: ElementRef<'_>) -> Vec<String> {
    body.select(&css("script"))
        .map(|script| script.text().collect::<String>())
        .collect()
}

// ---------------------------------------------------------------------------------------------
// Resolution / video sources
// ---------------------------------------------------------------------------------------------

const RES_4K: &str = "4K";
const RES_8K: &str = "8K";
const RES_UNKNOWN: &str = "Unknown";

/// Normalize a resolution string such as `2160`, `2160P`, `4K` or `Unknown` to a pixel height.
fn parse_height(res: Option<&str>) -> Option<i64> {
    let upper = res?.trim().to_uppercase();
    let normalized = upper.trim_end_matches('P').trim();
    if normalized.is_empty() {
        return None;
    }
    match normalized {
        "4K" | "UHD" => Some(2160),
        "8K" => Some(4320),
        _ => {
            let digits: String = normalized.chars().take_while(|c| c.is_ascii_digit()).collect();
            digits.parse::<i64>().ok().filter(|height| *height > 0)
        }
    }
}

fn quality_label(height: i64) -> String {
    match height {
        2160 => RES_4K.to_string(),
        4320 => RES_8K.to_string(),
        other => format!("{other}P"),
    }
}

fn media_subtype(mime: &str) -> Option<String> {
    let mut parts = mime.split('/');
    let major = parts.next()?.trim();
    let subtype = parts.next()?.trim();
    if major.eq_ignore_ascii_case("video") && !subtype.is_empty() {
        Some(subtype.to_ascii_lowercase())
    } else {
        None
    }
}

/// Resolution map matching `HanimeResolution`: unique by height, descending, unknown last.
#[derive(Default)]
struct ResolutionCollector {
    by_height: BTreeMap<i64, VideoSource>,
    unknown: Option<VideoSource>,
}

impl ResolutionCollector {
    fn insert(&mut self, resolution: Option<&str>, link: String, mime_type: Option<&str>) {
        let link = link.trim().to_string();
        if link.is_empty() {
            return;
        }
        let subtype = mime_type.and_then(media_subtype);
        match parse_height(resolution) {
            Some(height) => {
                let label = quality_label(height);
                self.by_height.insert(
                    height,
                    VideoSource {
                        quality: label,
                        link,
                        subtype,
                    },
                );
            }
            None => {
                self.unknown = Some(VideoSource {
                    quality: RES_UNKNOWN.to_string(),
                    link,
                    subtype,
                });
            }
        }
    }

    fn into_sources(self) -> Vec<VideoSource> {
        let mut sources: Vec<VideoSource> = self
            .by_height
            .into_iter()
            .rev()
            .map(|(_, source)| source)
            .collect();
        if let Some(unknown) = self.unknown {
            sources.push(unknown);
        }
        sources
    }
}

// ---------------------------------------------------------------------------------------------
// Login token
// ---------------------------------------------------------------------------------------------

pub fn extract_token_from_login_page(html: &str) -> Option<String> {
    let doc = Html::parse_document(html);
    let body = doc.root_element();
    first_input_value(body, "input[name=_token]")
}

fn first_input_value(body: ElementRef<'_>, selector: &str) -> Option<String> {
    select_first(body, selector)
        .and_then(|input| input.value().attr("value"))
        .map(|value| value.to_string())
        .filter(|value| !value.trim().is_empty())
}

// ---------------------------------------------------------------------------------------------
// Cards
// ---------------------------------------------------------------------------------------------

/// Port of `hanimeNormalItemVer2`.
fn parse_normal_card(card: ElementRef<'_>, base: &str) -> Option<HanimeInfo> {
    let title = select_first(card, "div.title, h4.video-title").map(text_of)?;
    let cover_url = card
        .select(&css("img"))
        .next()
        .map(|img| abs_attr(img, "src", base))
        .unwrap_or_default();
    let first_anchor = card.select(&css("a")).next()?;
    let raw_href = first_anchor.value().attr("href").unwrap_or("");
    let resolved_href = absolute_url(base, raw_href);
    let video_code = video_code_from(&resolved_href)?;

    let thumb_containers: Vec<ElementRef<'_>> = select_all(card, "div[class^=thumb-container]");
    let mut duration: Option<String> = None;
    let mut stat_items: Vec<ElementRef<'_>> = Vec::new();
    for thumb in &thumb_containers {
        if duration.is_none() {
            duration = select_first(*thumb, "div[class^=duration]").map(text_of);
        }
        stat_items.extend(select_all(*thumb, "div[class^=stat-item]"));
    }
    let like_rate = like_rate_from_stat(stat_items.first().copied());
    let views = stat_items.get(1).map(|el| text_of(*el));
    // Containers exist but no duration element -> empty string (as in the reference).
    if duration.is_none() && !thumb_containers.is_empty() {
        duration = Some(String::new());
    }

    let subtitle = select_first(card, "div.subtitle, div.video-meta-data");
    let mut artist: Option<String> = None;
    let mut upload_time: Option<String> = None;
    if let Some(subtitle) = subtitle {
        let combined = text_of(subtitle);
        if combined.contains('•') {
            let mut parts = combined.split('•').map(|part| part.trim().to_string());
            artist = non_blank(parts.next().unwrap_or_default());
            upload_time = non_blank(parts.next().unwrap_or_default());
        } else {
            artist = select_first(subtitle, "a").and_then(|el| non_blank(text_of(el)));
            upload_time = select_first(subtitle, "span.subtitle-time, span")
                .and_then(|el| non_blank(text_of(el)));
        }
    }

    let reviews = select_first(card, ".stats-container .stat-item").map(own_text);
    let playlist_item_id = card
        .value()
        .attr("id")
        .and_then(|id| id.strip_prefix("playlist-item-"))
        .map(|id| id.to_string());

    Some(HanimeInfo {
        title,
        cover_url,
        video_code,
        duration,
        views,
        upload_time,
        genre: None,
        current_artist: artist,
        reviews,
        like_rate,
        playlist_item_id,
        item_type: 0,
        is_playing: false,
    })
}

fn extract_normal_cards(root: ElementRef<'_>, selector: &str, base: &str) -> Vec<HanimeInfo> {
    root.select(&css(selector))
        .filter_map(|card| parse_normal_card(card, base))
        .collect()
}

/// Port of `hanimeSimplifiedItem` (used by search results for new anime trailers and
/// related/simplified home rows). Covers are resolved to absolute URLs for the desktop UI.
fn parse_simplified_anchor(anchor: ElementRef<'_>, base: &str) -> Option<HanimeInfo> {
    let raw_href = anchor.value().attr("href").unwrap_or("");
    let video_code = video_code_from(raw_href)?;
    let cover_url = select_first(anchor, "img")
        .map(|img| abs_attr(img, "src", base))
        .unwrap_or_default();
    if cover_url.is_empty() {
        return None;
    }
    let title = select_first(anchor, "div[class=home-rows-videos-title]").map(text_of)?;
    let upload_time = select_first(anchor, "div.video-card-inner > div.hidden-xs")
        .and_then(|el| non_blank(text_of(el)));
    Some(HanimeInfo {
        title,
        cover_url,
        video_code,
        upload_time,
        item_type: 1,
        ..Default::default()
    })
}

// ---------------------------------------------------------------------------------------------
// Home page
// ---------------------------------------------------------------------------------------------

/// Port of `homePageVer2`.
pub fn parse_home(html: &str, base: &str) -> HomePage {
    let doc = Html::parse_document(html);
    let body = doc.root_element();

    let csrf_token = first_input_value(body, "input[name=_token]");
    let user_info = select_first(body, "div[id=user-modal-dp-wrapper]");
    let avatar_url = user_info
        .and_then(|info| select_first(info, "img"))
        .map(|img| abs_attr(img, "src", base))
        .filter(|url| !url.is_empty());
    let username = user_info
        .and_then(|info| select_first(info, "#user-modal-name"))
        .map(text_of)
        .filter(|name| !name.is_empty());
    let user_home_link = select_first(body, "#user-modal-trigger")
        .and_then(|el| el.value().attr("href"))
        .unwrap_or("")
        .to_string();
    let user_id = Regex::new(r"/user/(\d+)")
        .ok()
        .and_then(|re| re.captures(&user_home_link))
        .and_then(|caps| caps.get(1))
        .map(|m| m.as_str().to_string());

    // Banner
    let banner_wrapper = select_first(body, "div[id=home-banner-wrapper]");
    let banner_prev = banner_wrapper.and_then(|wrapper| wrapper.prev_sibling_element());
    let banner_title = banner_prev
        .and_then(|prev| select_first(prev, "img"))
        .and_then(|img| img.value().attr("alt"))
        .map(|alt| alt.trim().to_string());
    let banner_pic = banner_prev.and_then(|prev| {
        let images = select_all(prev, "img");
        images
            .iter()
            .rev()
            .find_map(|img| non_blank(absolute_url(base, img.value().attr("src").unwrap_or(""))))
    });
    let banner_desc = banner_wrapper
        .and_then(|wrapper| select_first(wrapper, "h4"))
        .map(own_text)
        .filter(|text| !text.is_empty());

    // Video code of the banner: prefer the first inline script that contains `watch?v=`,
    // fall back to HTML comments inside the banner wrapper.
    let scripts = script_texts(body);
    let mut banner_video_code = scripts
        .iter()
        .find(|script| script.contains("watch?v="))
        .and_then(|script| {
            static RE: LazyLock<Regex> =
                LazyLock::new(|| Regex::new(r"watch\?v=(\d+)").expect("valid banner regex"));
            RE.captures(script)
                .and_then(|caps| caps.get(1))
                .map(|m| m.as_str().to_string())
        });
    if banner_video_code.is_none() {
        if let Some(wrapper) = banner_wrapper {
            for node in wrapper.descendants() {
                if let Node::Comment(comment) = node.value() {
                    let text = comment.comment.to_string();
                    if let Some(code) = video_code_from(&text) {
                        banner_video_code = Some(code);
                        break;
                    }
                }
            }
        }
    }
    let banner = match (banner_title, banner_pic) {
        (Some(title), Some(pic_url)) if !pic_url.is_empty() => Some(Banner {
            title,
            description: banner_desc,
            pic_url,
            video_code: banner_video_code,
        }),
        _ => None,
    };

    // Sections: direct children of #home-rows-wrapper, in a fixed order.
    let rows: Vec<ElementRef<'_>> = select_all(body, "div[id=home-rows-wrapper] > div");
    let row = |index: usize| -> Option<ElementRef<'_>> { rows.get(index).copied() };
    let normal = |index: usize| -> Vec<HanimeInfo> {
        row(index)
            .map(|section| {
                extract_normal_cards(section, "div[class^=horizontal-card]", base)
            })
            .unwrap_or_default()
    };

    let latest_release = normal(0);
    let latest_hanime = normal(1);
    let ecchi_anime = normal(2);
    let short_episode_anime = normal(3);
    let motion_anime = normal(5);
    let three_dcg = normal(6);
    let two_point_five_d_anime = normal(7);
    let two_d_anime = normal(8);
    let ai_generated = normal(10);
    let mmd = normal(11);
    let cosplay = normal(12);
    let watching_now = normal(13);

    // "New anime trailer" section is index 12 on the regular site: anchors with simplified cards.
    let mut new_anime_trailer = Vec::new();
    if let Some(trailer_section) = row(12) {
        for anchor in trailer_section.select(&css("a")) {
            if let Some(item) = parse_simplified_anchor(anchor, base) {
                new_anime_trailer.push(item);
            }
        }
    }

    HomePage {
        csrf_token,
        username,
        avatar_url,
        user_id,
        banner,
        latest_hanime,
        latest_release,
        ecchi_anime,
        short_episode_anime,
        two_point_five_d_anime,
        three_dcg,
        motion_anime,
        two_d_anime,
        ai_generated,
        mmd,
        cosplay,
        watching_now,
        new_anime_trailer,
    }
}

// ---------------------------------------------------------------------------------------------
// Pagination helpers
// ---------------------------------------------------------------------------------------------

fn parse_pagination_max(body: ElementRef<'_>) -> u32 {
    static RE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"[?&]page=(\d+)").expect("valid pagination regex"));
    let Some(last) = body.select(&css("ul.pagination")).last() else {
        return 1;
    };
    last.select(&css("a.page-link[href]"))
        .filter_map(|a| RE.captures(a.value().attr("href")?).and_then(|c| c.get(1)))
        .filter_map(|m| m.as_str().parse::<u32>().ok())
        .max()
        .unwrap_or(1)
}

fn parse_search_max_page(body: ElementRef<'_>) -> u32 {
    static RE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"validateNumberInput\(this,\s*\d+,\s*(\d+)\)").expect("valid max page regex")
    });
    let Some(input) = select_first(body, "input#skip-page-input") else {
        return 1;
    };
    input
        .value()
        .attr("oninput")
        .and_then(|oninput| RE.captures(oninput))
        .and_then(|caps| caps.get(1))
        .and_then(|m| m.as_str().parse::<u32>().ok())
        .unwrap_or(1)
}

fn parse_list_max_page(body: ElementRef<'_>) -> u32 {
    let search_max = parse_search_max_page(body);
    if search_max > 1 {
        search_max
    } else {
        parse_pagination_max(body)
    }
}

// ---------------------------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------------------------

/// Port of `hanimeSearch` / `hanimeSearchNormalVer2` / `hanimeSearchSimplified`.
pub fn parse_search(html: &str, base: &str, page: u32) -> SearchResult {
    let doc = Html::parse_document(html);
    let body = doc.root_element();
    let total_pages = parse_search_max_page(body);

    let mut items = Vec::new();
    if let Some(normal_root) = select_first(body, ".content-padding-new") {
        items = extract_normal_cards(normal_root, "div[class^=horizontal-card]", base);
    } else if let Some(simplified_root) = select_first(body, ".home-rows-videos-wrapper") {
        for child in simplified_root.children().filter_map(ElementRef::wrap) {
            if let Some(item) = parse_simplified_anchor(child, base) {
                items.push(item);
            }
        }
    }

    SearchResult {
        items,
        total_pages: total_pages.max(1),
        page,
    }
}

// ---------------------------------------------------------------------------------------------
// My lists / playlists
// ---------------------------------------------------------------------------------------------

/// Port of `myListItems` (likes / watch-later lists and online history pages).
pub fn parse_my_list(html: &str, base: &str) -> MyListResult {
    let doc = Html::parse_document(html);
    let body = doc.root_element();
    let csrf_token = first_input_value(body, "input[name=_token]");
    let description = select_first(body, "#playlist-show-description")
        .map(own_text)
        .filter(|text| !text.is_empty());
    let items = select_first(body, ".horizontal-row")
        .map(|root| extract_normal_cards(root, "div[class^=user-tab-item-wrapper]", base))
        .unwrap_or_default();
    let max_page = parse_list_max_page(body);
    MyListResult {
        items,
        description,
        csrf_token,
        max_page,
    }
}

/// Port of `myPlayListItems` (custom playlist pages, `/playlist?list=<code>&page=<n>`).
pub fn parse_playlist_page(html: &str, base: &str) -> MyListResult {
    let doc = Html::parse_document(html);
    let body = doc.root_element();
    let csrf_token = first_input_value(body, "input[name=_token]");
    let description = select_first(body, "p.playlist-description")
        .map(text_of)
        .filter(|text| !text.is_empty());
    let items = select_first(body, ".playlist-video-list")
        .map(|root| extract_normal_cards(root, "div[class^=user-tab-item-wrapper]", base))
        .unwrap_or_default();
    let max_page = parse_list_max_page(body);
    MyListResult {
        items,
        description,
        csrf_token,
        max_page,
    }
}

/// Port of `playlists`.
pub fn parse_playlist_summaries(html: &str, base: &str) -> PlaylistsResult {
    let doc = Html::parse_document(html);
    let body = doc.root_element();
    let csrf_token = first_input_value(body, "input[name=_token]");
    let mut playlists = Vec::new();
    // The home tab renders playlist previews with the same `horizontal-card` markup as video
    // cards (without a `user-tab-item-wrapper`), while the 播放清单 tab still wraps each card
    // in that container. Collect the cards from both shapes.
    let mut cards: Vec<_> = select_by_class(body, "horizontal-card").into_iter().collect();
    for wrapper in select_by_class(body, "user-tab-item-wrapper") {
        if select_first(wrapper, "div[class=horizontal-card]").is_none() {
            cards.push(wrapper);
        }
    }
    for wrapper in cards {
        let Some(link) = select_first(wrapper, "a[class=video-link]")
            .or_else(|| select_first(wrapper, "a"))
        else {
            continue;
        };
        let resolved = abs_attr(link, "href", base);
        // Skip video cards; only playlist links carry a list code.
        if !resolved.contains("/playlist") {
            continue;
        }
        let list_code = Url::parse(&resolved)
            .ok()
            .and_then(|url| {
                url.query_pairs()
                    .find(|(key, _)| key == "list")
                    .map(|(_, value)| value.to_string())
            })
            .or_else(|| resolved.split_once("list=").map(|(_, rest)| rest.to_string()))
            .or_else(|| resolved.split_once('=').map(|(_, rest)| rest.to_string()))
            .map(|code| code.split('&').next().unwrap_or("").to_string());
        let Some(list_code) = list_code.filter(|code| !code.is_empty()) else {
            continue;
        };
        let title = select_first(wrapper, "div[class=title]")
            .map(own_text)
            .unwrap_or_default();
        let total = select_first(wrapper, "div[class=stat-item]")
            .map(text_of)
            .map(|text| {
                let digits: String = text.chars().filter(|c| c.is_ascii_digit()).collect();
                digits.parse::<i64>().unwrap_or(-1)
            })
            .unwrap_or(-1);
        let cover_url = select_first(wrapper, "img[class=main-thumb]")
            .map(|img| abs_attr(img, "src", base))
            .filter(|url| !url.is_empty());
        playlists.push(PlaylistSummary {
            list_code,
            title,
            total,
            cover_url,
        });
    }
    PlaylistsResult {
        playlists,
        csrf_token,
        max_page: parse_list_max_page(body),
    }
}

// ---------------------------------------------------------------------------------------------
// User account page
// ---------------------------------------------------------------------------------------------

fn parse_activity_row(row: ElementRef<'_>, base: &str) -> Option<UserActivityItem> {
    let info = select_first(row, "div.playlist-video-card").unwrap_or(row);
    let thumb = select_first(info, "div.video-thumb-container")
        .or_else(|| select_first(row, "div.video-thumb-container"))
        .unwrap_or(info);
    let title_link = select_first(info, "h4.video-title a")
        .or_else(|| select_first(row, "h4.video-title a"));
    let link = title_link
        .or_else(|| select_first(info, "div.video-thumb-container a"))
        .or_else(|| select_first(thumb, "a"));
    let href = attr(link?, "href")?;
    let target_url = absolute_url(base, &href);
    let video_code = video_code_from(&target_url).or_else(|| video_code_from(&href))?;
    let cover_el = select_first(info, "img.main-thumb")
        .or_else(|| select_first(row, "img.main-thumb"))
        .or_else(|| select_first(row, "img"));
    let cover_url = cover_el
        .and_then(|img| {
            attr(img, "data-src")
                .filter(|s| !s.is_empty())
                .or_else(|| attr(img, "src"))
        })
        .map(|raw| absolute_url(base, &raw))
        .unwrap_or_default();
    let label = select_first(row, "div.meta-author a")
        .map(text_of)
        .filter(|text| !text.is_empty())
        .or_else(|| select_first(row, "div.meta-author").map(text_of))
        .unwrap_or_default();
    let content = link
        .map(text_of)
        .or_else(|| title_link.map(text_of))
        .unwrap_or_default();
    if label.is_empty() && content.is_empty() {
        return None;
    }
    let mut likes_text = String::new();
    let mut time_text = String::new();
    let mut is_reply = attr(row, "id")
        .map(|id| id.contains("-comments-reply-") || id.contains("-likes-reply-"))
        .unwrap_or(false);
    for span in select_all(row, "div.meta-stats span") {
        let text = text_of(span);
        if text.contains('赞') {
            if likes_text.is_empty() {
                likes_text = text;
            }
        } else if text == "回复" || text == "点赞的回复" {
            is_reply = true;
        } else if text != "评论" && time_text.is_empty() {
            time_text = text;
        }
    }
    Some(UserActivityItem {
        video_code,
        cover_url,
        label,
        content,
        likes_text,
        time_text,
        target_url,
        is_reply,
    })
}

/// Port of WinUI3 `parse_user_page`: profile header, home preview sections, standalone video /
/// playlist lists, comment/reply activity rows and subscribe form data.
pub fn parse_user_page(html: &str, base: &str, page: u32) -> Result<UserPage, AppError> {
    let doc = Html::parse_document(html);
    let body = doc.root_element();
    if let Some(message) = extract_form_error(body) {
        return Err(AppError::invalid(message));
    }

    let name = select_first(body, "h1.profile-display-name")
        .map(text_of)
        .unwrap_or_default();
    let user_id = select_first(body, "div.profile-sub-stats-id")
        .map(text_of)
        .map(|text| {
            text.chars()
                .filter(char::is_ascii_digit)
                .collect::<String>()
        })
        .unwrap_or_default();
    if name.is_empty() && user_id.is_empty() {
        return Err(AppError::parse(
            "无法解析用户主页（页面结构可能已变化，或该用户不存在）。",
        ));
    }
    let avatar_url = select_first(body, "div.profile-avatar-wrapper img")
        .or_else(|| select_first(body, "img#video-user-avatar"))
        .and_then(|img| {
            attr(img, "data-src")
                .filter(|s| !s.is_empty())
                .or_else(|| attr(img, "src"))
        })
        .map(|raw| absolute_url(base, &raw))
        .unwrap_or_default();
    let stats_text = select_first(body, "div.profile-sub-stats-new-line")
        .map(text_of)
        .unwrap_or_default()
        .replace(',', "");
    let stat_numbers: Vec<i64> = Regex::new(r"\d+")
        .expect("valid stat digits regex")
        .find_iter(&stats_text)
        .filter_map(|m| m.as_str().parse::<i64>().ok())
        .collect();
    let subscriber_count = stat_numbers.first().copied().unwrap_or(0);
    let video_count = stat_numbers.get(1).copied().unwrap_or(0);

    let home_layout = select_first(body, "a.horizontal-row-title").is_some();
    let mut videos = Vec::new();
    let mut histories = Vec::new();
    let mut saves = Vec::new();
    let mut likes = Vec::new();
    let mut activities = Vec::new();

    if home_layout {
        for anchor in select_all(body, "a.horizontal-row-title") {
            let href = attr(anchor, "href").unwrap_or_default();
            let Some(section) = anchor.next_sibling_element() else {
                continue;
            };
            let cards = extract_normal_cards(section, "div.video-item-container", base);
            if href.contains("/histories") {
                histories.extend(cards);
            } else if href.contains("/saves") {
                saves.extend(cards);
            } else if href.contains("/likes") {
                likes.extend(cards);
            } else {
                videos.extend(cards);
            }
        }
    } else {
        videos = extract_normal_cards(
            body,
            "div.horizontal-row div[class^=user-tab-item-wrapper]",
            base,
        );
        activities = select_by_class(body, "user-activity-row")
            .into_iter()
            .filter_map(|row| parse_activity_row(row, base))
            .collect();
        if activities.is_empty() && videos.is_empty() {
            videos = extract_normal_cards(body, "div[class^=horizontal-card]", base);
        }
    }

    let playlist_result = parse_playlist_summaries(html, base);
    let profile_csrf = select_first(body, "meta[name=csrf-token]")
        .and_then(|meta| attr(meta, "content"))
        .filter(|value| !value.is_empty())
        .or_else(|| first_input_value(body, "input[name=_token]"));
    let subscribe_form = select_first(body, "#user-subscribe-form");
    let can_subscribe = subscribe_form.is_some();
    let subscribe_artist_id = subscribe_form.and_then(|form| {
        first_input_value(form, "input[name=subscribe-artist-id]")
            .or_else(|| first_input_value(form, "input[name=subscribe-user-id]"))
    });
    let is_subscribed = subscribe_form
        .map(|form| {
            first_input_value(form, "input[name=subscribe-status]").as_deref() == Some("1")
                || select_first(form, "#user-subscribe-btn")
                    .or_else(|| select_first(form, "button[type=submit]"))
                    .map(text_of)
                    .map(|text| text.contains('已'))
                    .unwrap_or(false)
        })
        .unwrap_or(false);
    let csrf_token = subscribe_form
        .and_then(|form| first_input_value(form, "input[name=_token]"))
        .or(profile_csrf);

    Ok(UserPage {
        user_id,
        name,
        avatar_url,
        subscriber_count,
        video_count,
        videos,
        playlists: playlist_result.playlists,
        histories,
        saves,
        likes,
        activities,
        csrf_token,
        subscribe_artist_id,
        can_subscribe,
        is_subscribed,
        total_pages: parse_list_max_page(body).max(page).max(1),
        page,
    })
}

fn extract_form_error(body: ElementRef<'_>) -> Option<String> {
    for selector in [
        ".alert-danger",
        ".invalid-feedback",
        ".text-danger",
        ".help-block",
        ".error-message",
    ] {
        if let Some(text) = select_all(body, selector)
            .into_iter()
            .map(text_of)
            .find(|text| !text.trim().is_empty())
        {
            return Some(text);
        }
    }
    None
}

/// Extract a human-readable validation error from an HTML fragment or page returned by a
/// form POST (Laravel validation responses, etc.).
pub fn extract_error_message(html: &str) -> Option<String> {
    if html.trim().is_empty() {
        return None;
    }
    let doc = Html::parse_document(html);
    let body = doc.root_element();
    let message = extract_form_error(body)?;
    let cleaned = message.split_whitespace().collect::<Vec<_>>().join(" ");
    (!cleaned.is_empty()).then_some(cleaned)
}

/// Port of `userAccountPage`.
pub fn parse_user_account(html: &str, base: &str) -> Result<UserAccount, AppError> {
    let doc = Html::parse_document(html);
    let body = doc.root_element();
    if let Some(message) = extract_form_error(body) {
        return Err(AppError::new("invalid", message));
    }
    let csrf_token = select_first(body, "meta[name=csrf-token]")
        .and_then(|meta| meta.value().attr("content").map(|s| s.trim().to_string()))
        .filter(|value| !value.is_empty())
        .or_else(|| first_input_value(body, "input[name=_token]"));

    let avatar_el = select_first(body, "img#playlist-avatar")
        .ok_or_else(|| AppError::parse("无法解析账号资料：缺少头像"))?;
    let mut avatar_url = abs_attr(avatar_el, "src", base);
    if avatar_url.is_empty() {
        avatar_url = attr(avatar_el, "src").unwrap_or_default();
    }
    let username = select_first(body, "input[name=name]")
        .and_then(|input| input.value().attr("value").map(|v| v.trim().to_string()))
        .ok_or_else(|| AppError::parse("无法解析账号资料：缺少用户名"))?;
    let email_input = select_first(body, "#email")
        .or_else(|| select_first(body, "input[name=email]"))
        .ok_or_else(|| AppError::parse("无法解析账号资料：缺少邮箱"))?;
    let email = email_input
        .value()
        .attr("value")
        .map(|value| value.trim().to_string())
        .unwrap_or_default();
    let email_editable = email_input.value().attr("disabled").is_none();
    let user_id_text = select_first(body, "div.profile-sub-stats-id")
        .map(text_of)
        .ok_or_else(|| AppError::parse("无法解析账号资料：缺少用户 ID"))?;
    static DIGITS_RE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"\d+").expect("valid digits regex"));
    let user_id = DIGITS_RE
        .find(&user_id_text)
        .map(|m| m.as_str().to_string())
        .ok_or_else(|| AppError::parse("无法解析账号资料：缺少用户 ID"))?;
    let joined_label = select_first(body, "#user-modal-created")
        .map(text_of)
        .filter(|text| !text.is_empty());
    let stats_text = select_first(body, "div.profile-sub-stats-new-line")
        .map(text_of)
        .unwrap_or_default();
    let stats: Vec<i64> = DIGITS_RE
        .find_iter(&stats_text)
        .filter_map(|m| m.as_str().parse::<i64>().ok())
        .collect();

    Ok(UserAccount {
        csrf_token,
        avatar_url,
        username,
        email,
        user_id,
        joined_label,
        subscriber_count: stats.first().copied().unwrap_or(0),
        video_count: stats.get(1).copied().unwrap_or(0),
        email_editable,
    })
}

// ---------------------------------------------------------------------------------------------
// Video page
// ---------------------------------------------------------------------------------------------

/// Port of `parseVideoVersions` / `parseVersionVideoUrls`.
fn parse_video_versions(body: ElementRef<'_>) -> (Vec<VideoVersion>, Option<String>) {
    static RE_PLAYBACK: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?s)\bvar\s+playbackVersions\s*=\s*(\[.*?\])\s*;").expect("valid playback regex")
    });
    static RE_ACTIVE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"\bvar\s+activeKey\s*=\s*"([^"]*)""#).expect("valid active key regex")
    });
    static RE_RES_IN_URL: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"-(\d+)p\.").expect("valid resolution regex"));

    let scripts = script_texts(body);
    let Some(script) = scripts.iter().find(|script| script.contains("playbackVersions")) else {
        return (Vec::new(), None);
    };
    let Some(versions_json) = RE_PLAYBACK
        .captures(script)
        .and_then(|caps| caps.get(1))
        .map(|m| m.as_str().to_string())
    else {
        return (Vec::new(), None);
    };

    let mut versions: Vec<VideoVersion> = Vec::new();
    if let Ok(serde_json::Value::Array(array)) = serde_json::from_str::<serde_json::Value>(&versions_json) {
        for item in &array {
            let Some(object) = item.as_object() else {
                continue;
            };
            let key = object
                .get("key")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            let Some(key) = key else {
                continue;
            };
            let mut collector = ResolutionCollector::default();
            let mut used = false;
            if let Some(qualities) = object.get("qualities").and_then(|v| v.as_object()) {
                for (quality, link) in qualities {
                    let Some(link) = link.as_str().filter(|s| !s.trim().is_empty()) else {
                        continue;
                    };
                    collector.insert(Some(quality.as_str()), link.to_string(), None);
                    used = true;
                }
            }
            if !used {
                if let Some(sd) = object.get("sd").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty()) {
                    let height = RE_RES_IN_URL
                        .captures(sd)
                        .and_then(|caps| caps.get(1))
                        .map(|m| m.as_str().to_string())
                        .unwrap_or_else(|| "720".to_string());
                    collector.insert(Some(height.as_str()), sd.to_string(), None);
                }
            }
            let video_urls = collector.into_sources();
            if video_urls.is_empty() {
                continue;
            }
            let title = object
                .get("title")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| key.clone());
            let duration_text = object
                .get("duration_text")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            versions.push(VideoVersion {
                key,
                title,
                duration_text,
                video_urls,
            });
        }
    }
    if versions.is_empty() {
        return (Vec::new(), None);
    }

    let bar = select_first(body, "#variation-switcher-bar");
    let bar_buttons: Vec<ElementRef<'_>> = bar
        .map(|b| select_all(b, "button[data-var-key]"))
        .unwrap_or_default();
    let button_keys: Vec<String> = bar_buttons
        .iter()
        .filter_map(|button| button.value().attr("data-var-key").map(|s| s.to_string()))
        .collect();
    let known = |key: &str| versions.iter().any(|v| v.key == key);
    let mut ordered_keys: Vec<String> = button_keys
        .iter()
        .filter(|key| known(key))
        .cloned()
        .collect();
    if ordered_keys.is_empty() {
        ordered_keys = versions.iter().map(|v| v.key.clone()).collect();
    }

    let active_from_script = RE_ACTIVE
        .captures(script)
        .and_then(|caps| caps.get(1))
        .map(|m| m.as_str().to_string());
    let active_from_bar = bar_buttons
        .iter()
        .find(|button| button.value().has_class("active", scraper::CaseSensitivity::CaseSensitive))
        .and_then(|button| button.value().attr("data-var-key").map(|s| s.to_string()));
    let active_key = active_from_script.or(active_from_bar);

    let ordered_versions: Vec<VideoVersion> = ordered_keys
        .iter()
        .filter_map(|key| versions.iter().find(|v| &v.key == key).cloned())
        .collect();
    if ordered_versions.len() <= 1 {
        return (Vec::new(), None);
    }
    let active = active_key.filter(|key| ordered_versions.iter().any(|v| &v.key == key));
    (ordered_versions, active)
}

/// Port of the playlist section of `hanimeVideoVer2` (new "hover wrap" layout + legacy).
fn parse_playlist(body: ElementRef<'_>, base: &str) -> Option<Playlist> {
    let wrapper = select_first(body, "div.video-playlist-wrapper")
        .or_else(|| select_first(body, "div[id=video-playlist-wrapper]"))?;
    let scroll = select_first(wrapper, "#playlist-scroll")?;
    let children: Vec<ElementRef<'_>> = scroll.children().filter_map(ElementRef::wrap).collect();
    if children.is_empty() {
        return None;
    }
    let mut videos = Vec::new();
    let is_new_layout = children[0]
        .value()
        .has_class("playlist-hover-wrap", scraper::CaseSensitivity::CaseSensitive);
    let playlist_name;
    if is_new_layout {
        playlist_name = select_first(wrapper, "#playlist-top-block h4 a")
            .map(text_of)
            .filter(|name| !name.is_empty());
        for child in &children {
            let Some(code) = video_code_from(child.value().attr("data-href").unwrap_or("")) else {
                continue;
            };
            let thumb = select_first(*child, ".thumb-container");
            let cover_url = thumb
                .and_then(|t| select_first(t, "img.main-thumb"))
                .map(|img| abs_attr(img, "src", base))
                .unwrap_or_default();
            let Some(title) = select_first(*child, "h4.video-title a").map(text_of) else {
                continue;
            };
            let duration = thumb
                .and_then(|t| select_first(t, ".duration"))
                .and_then(|el| non_blank(text_of(el)));
            let stat_items: Vec<ElementRef<'_>> = thumb
                .map(|t| select_all(t, ".stat-item"))
                .unwrap_or_default();
            let reviews = stat_items.first().map(|el| own_text(*el)).filter(|s| !s.is_empty());
            let like_rate = like_rate_from_stat(stat_items.first().copied());
            let views = stat_items.get(1).and_then(|el| non_blank(text_of(*el)));
            let is_playing = child
                .value()
                .has_class("videos-scroll", scraper::CaseSensitivity::CaseSensitive);
            let artist = select_first(*child, ".meta-author a").and_then(|el| non_blank(text_of(el)));
            let genre = select_first(*child, ".meta-stats a").and_then(|el| non_blank(text_of(el)));
            let upload_time = select_first(*child, ".meta-stats span").and_then(|el| non_blank(text_of(el)));
            videos.push(HanimeInfo {
                title,
                cover_url,
                video_code: code,
                duration,
                views,
                upload_time,
                genre,
                current_artist: artist,
                reviews,
                like_rate,
                playlist_item_id: None,
                item_type: 0,
                is_playing,
            });
        }
    } else {
        playlist_name = select_first(wrapper, "div > div > h4")
            .map(text_of)
            .filter(|name| !name.is_empty());
        for parent in &children {
            if parent.value().name() == "a" {
                continue;
            }
            let Some(video_code) = select_first(*parent, "div > a")
                .map(|a| abs_attr(a, "href", base))
                .and_then(|href| video_code_from(&href))
            else {
                continue;
            };
            let Some(panel) = select_first(*parent, "div[class^=card-mobile-panel]") else {
                continue;
            };
            let Some(cover_img) = select_all(panel, "div > div > div > img").get(1).copied() else {
                continue;
            };
            let cover_url = abs_attr(cover_img, "src", base);
            let title = cover_img.value().attr("alt").unwrap_or("").trim().to_string();
            if cover_url.is_empty() || title.is_empty() {
                continue;
            }
            let is_playing = select_all(panel, "div > div > div > div")
                .first()
                .map(|el| text_of(*el).contains("播放"))
                .unwrap_or(false);
            let durations = select_all(panel, "div[class*=card-mobile-duration]");
            let duration = durations.first().and_then(|el| non_blank(text_of(*el)));
            let views = durations.get(2).and_then(|el| non_blank(text_of(*el)));
            let artist = select_first(panel, "a.card-mobile-user").and_then(|el| non_blank(text_of(el)));
            let reviews = select_all(panel, "div.card-mobile-duration.card-playlist-large")
                .first()
                .map(|el| own_text(*el))
                .filter(|s| !s.is_empty());
            videos.push(HanimeInfo {
                title,
                cover_url,
                video_code,
                duration,
                views,
                upload_time: None,
                genre: None,
                current_artist: artist,
                reviews,
                like_rate: None,
                playlist_item_id: None,
                item_type: 0,
                is_playing,
            });
        }
    }
    Some(Playlist {
        playlist_name,
        video: videos,
    })
}

fn parse_related(body: ElementRef<'_>, base: &str) -> Vec<HanimeInfo> {
    let Some(tab) = select_first(body, "#related-tabcontent") else {
        return Vec::new();
    };
    // Reference logic: look at the children of the tab's first child.
    let first_child = tab.children().filter_map(ElementRef::wrap).next();
    let children: Vec<ElementRef<'_>> = first_child
        .map(|c| c.children().filter_map(ElementRef::wrap).collect())
        .unwrap_or_default();
    let is_simplified = children
        .first()
        .and_then(|child| select_first(*child, "a"))
        .map(|anchor| select_first(anchor, ".home-rows-videos-div").is_some())
        .unwrap_or(false);
    let mut related = Vec::new();
    if is_simplified {
        for child in &children {
            let Some(anchor) = select_first(*child, "a") else {
                continue;
            };
            let Some(card) = select_first(anchor, ".home-rows-videos-div") else {
                continue;
            };
            let Some(code) = video_code_from(&abs_attr(anchor, "href", base)) else {
                continue;
            };
            let cover_url = select_first(card, "img")
                .map(|img| abs_attr(img, "src", base))
                .unwrap_or_default();
            let Some(title) = select_first(card, "div[class$=title]").map(text_of) else {
                continue;
            };
            related.push(HanimeInfo::simplified(title, cover_url, code));
        }
    } else {
        related = extract_normal_cards(tab, "div[class^=horizontal-card]", base);
    }
    related
}

/// Port of `hanimeVideoVer2`.
pub fn parse_video(html: &str, base: &str) -> Result<HanimeVideo, AppError> {
    static RE_VIEW_TIME: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(觀看次數|观看次数)：(.+次) *(\d{4}-\d{2}-\d{2})").expect("valid view regex")
    });

    let doc = Html::parse_document(html);
    let body = doc.root_element();

    let title = select_first(body, "#shareBtn-title")
        .map(text_of)
        .filter(|title| !title.is_empty())
        .ok_or_else(|| {
            AppError::parse("无法解析视频页面（页面结构可能已变化，或站点要求完成人机验证）")
        })?;

    let csrf_token = first_input_value(body, "input[name=_token]");
    let current_user_id = first_input_value(body, "input[name=like-user-id]");
    let is_fav = select_first(body, "[name=like-status]")
        .and_then(|el| attr(el, "value"))
        .map(|value| !value.is_empty())
        .unwrap_or(false);
    let is_unlike = select_first(body, "[name=unlike-status]")
        .and_then(|el| attr(el, "value"))
        .map(|value| !value.is_empty())
        .unwrap_or(false);
    let parse_count = |selector: &str| -> Option<i64> {
        first_input_value(body, selector).and_then(|v| v.parse::<i64>().ok())
    };
    let fav_times = parse_count("input[name=likes-count]");
    let unlikes_count = parse_count("input[name=unlikes-count]");

    let details = select_first(body, "div[class=video-details-wrapper]");
    let caption = details.and_then(|d| select_first(d, "div[class^=video-caption-text]"));
    let chinese_title = caption
        .and_then(|c| c.prev_sibling_element())
        .map(own_text)
        .filter(|text| !text.is_empty());
    let introduction = caption
        .map(line_preserving_text)
        .filter(|text| !text.is_empty());

    let upload_time_and_views = details
        .and_then(|d| select_first(d, "div > div > div"))
        .map(text_of)
        .unwrap_or_default();
    let view_caps = RE_VIEW_TIME.captures(&upload_time_and_views);
    let upload_time = view_caps
        .as_ref()
        .and_then(|c| c.get(3))
        .map(|m| m.as_str().to_string());
    let views = view_caps
        .as_ref()
        .and_then(|c| c.get(2))
        .map(|m| m.as_str().to_string());

    let mut tags = Vec::new();
    for tag in select_by_class(body, "single-video-tag") {
        let Some(child) = tag.children().filter_map(ElementRef::wrap).next() else {
            continue;
        };
        if child.value().attr("href").is_none() {
            continue;
        }
        let raw = text_of(child);
        let cleaned = raw
            .split(" (")
            .next()
            .unwrap_or("")
            .trim_start_matches('#')
            .trim()
            .to_string();
        if !cleaned.is_empty() {
            tags.push(cleaned);
        }
    }

    // Watch-later checkbox + playlist checkboxes
    let mut my_list_info = Vec::new();
    for wrapper in select_by_class(body, "playlist-checkbox-wrapper") {
        let Some(list_title) = select_first(wrapper, "span").map(own_text) else {
            continue;
        };
        let Some(input) = select_first(wrapper, "input") else {
            continue;
        };
        let Some(list_code) = attr(input, "id") else {
            continue;
        };
        my_list_info.push(MyListInfo {
            code: list_code,
            title: list_title,
            is_selected: input.value().attr("checked").is_some(),
        });
    }
    let is_watch_later = select_first(body, "#playlist-save-checkbox")
        .and_then(|el| select_first(el, "input"))
        .map(|input| input.value().attr("checked").is_some())
        .unwrap_or(false);
    let my_list = MyListState {
        is_watch_later,
        my_list_info,
    };

    let playlist = parse_playlist(body, base);
    let related_hanimes = parse_related(body, base);

    // Video sources
    let mut collector = ResolutionCollector::default();
    let player = select_first(body, "video[id=player]");
    let cover_url = player.map(|p| abs_attr(p, "poster", base)).unwrap_or_default();
    if let Some(player) = player {
        let sources: Vec<ElementRef<'_>> = player.children().filter_map(ElementRef::wrap).collect();
        if !sources.is_empty() {
            for source in sources {
                let resolution_attr = attr(source, "size")
                    .filter(|s| !s.is_empty())
                    .or_else(|| attr(source, "label"))
                    .filter(|s| !s.is_empty());
                let src = attr(source, "data-src")
                    .filter(|s| !s.is_empty())
                    .or_else(|| attr(source, "src").filter(|s| !s.is_empty()))
                    .map(|raw| absolute_url(base, &raw))
                    .unwrap_or_default();
                let video_type = attr(source, "type");
                collector.insert(resolution_attr.as_deref(), src, video_type.as_deref());
            }
        } else if let Some(wrapper) = select_first(body, "div[id=player-div-wrapper]") {
            static RE_SOURCE: LazyLock<Regex> = LazyLock::new(|| {
                Regex::new(r"const source = '(.+)'").expect("valid source regex")
            });
            for script in wrapper.select(&css("script")) {
                let data = script.text().collect::<String>();
                if data.trim().is_empty() {
                    continue;
                }
                if let Some(url) = RE_SOURCE
                    .captures(&data)
                    .and_then(|caps| caps.get(1))
                    .map(|m| m.as_str().to_string())
                {
                    collector.insert(None, url, None);
                    break;
                }
            }
        }
    }
    let video_urls = collector.into_sources();

    let (versions, current_version_key) = parse_video_versions(body);

    // Artist block
    let artist_avatar_el = select_first(
        body,
        "div.video-details-wrapper > div > a > div > img[style*='position: absolute'][style*='border-radius: 50%']",
    );
    let artist_avatar = artist_avatar_el.clone().map(|img| {
        let raw = img.value().attr("src").unwrap_or("");
        absolute_url(base, raw)
    })
    .filter(|url| !url.is_empty());
    // The round avatar (and the name) sit inside an anchor pointing at `/user/<id>`.
    let artist_user_id = artist_avatar_el
        .and_then(|img| user_id_from_anchor_ancestors(img))
        .or_else(|| {
            select_first(body, "#video-artist-name")
                .and_then(|name_el| {
                    name_el
                        .ancestors()
                        .filter_map(ElementRef::wrap)
                        .find(|el| el.value().name() == "a")
                        .and_then(|anchor| attr(anchor, "href"))
                })
                .and_then(|href| user_id_from_href(&href))
        });
    let artist = select_first(body, "#video-artist-name").and_then(|name_el| {
        let name = text_of(name_el);
        if name.is_empty() {
            return None;
        }
        let genre = name_el.next_sibling_element().map(text_of).filter(|g| !g.is_empty());
        Some(Artist {
            name,
            avatar_url: artist_avatar,
            genre,
            user_id: artist_user_id,
        })
    });

    let original_comic = select_first(body, "a.video-comic-btn")
        .and_then(|a| attr(a, "href"))
        .filter(|href| !href.is_empty());
    let comment_count = select_first(body, "#tab-comments-count")
        .map(text_of)
        .and_then(|text| text.parse::<i64>().ok());

    Ok(HanimeVideo {
        title,
        cover_url,
        chinese_title,
        introduction,
        upload_time,
        views,
        video_urls,
        tags,
        my_list,
        playlist,
        related_hanimes,
        artist,
        fav_times,
        is_fav,
        unlikes_count,
        is_unlike,
        csrf_token,
        current_user_id,
        original_comic,
        comment_count,
        versions,
        current_version_key,
    })
}

// ---------------------------------------------------------------------------------------------
// Video comments: endpoint payloads contain HTML rendered by the site
// ---------------------------------------------------------------------------------------------

pub(crate) fn comment_code(raw: &str) -> Result<String, AppError> {
    non_blank(raw.to_string())
        .filter(|s| s.chars().all(|c| c.is_ascii_digit()))
        .ok_or_else(|| AppError::invalid("无法识别该影片的评论地址。"))
}

fn comment_collection(raw: Option<&Value>) -> Option<&str> {
    raw?.as_str()
}

/// The server renders raw comment text. Never turn it into HTML when projecting it into the UI.
fn comment_text(el: ElementRef<'_>) -> String {
    let mut text = String::new();
    for node in el.children() {
        if let Node::Text(t) = node.value() {
            text.push_str(&t.text);
        } else if let Node::Element(e) = node.value() {
            if e.name() != "script" && e.name() != "style" {
                let breaks = matches!(e.name(), "p" | "div" | "br");
                if breaks && !text.is_empty() && !text.ends_with('\n') { text.push('\n'); }
                if let Some(child) = ElementRef::wrap(node) {
                    let spans = select_by_class(child, "comment-index-text");
                    if e.name() == "span" && spans.len() > 1 && e.attrs().any(|(k, _)| matches!(k, "data-comment-id" | "id")) {
                        let body = spans.into_iter().skip(1).map(comment_text).filter(|s| !s.is_empty()).collect::<Vec<_>>().join("\n");
                        text.push_str(&body);
                    } else {
                        text.push_str(&comment_text(child));
                    }
                }
                if breaks && !text.is_empty() && !text.ends_with('\n') { text.push('\n'); }
            }
        }
    }
    text.lines()
        .map(|line| line.split_whitespace().collect::<Vec<_>>().join(" "))
        .collect::<Vec<_>>()
        .join("\n")
        .trim()
        .to_string()
}

fn comment_author(block: ElementRef<'_>) -> Option<(String, String)> {
    let header = select_by_class(block, "comment-index-text").into_iter().next()?;
    let name = select_all(header, "a").into_iter().map(own_text).find(|name| !name.is_empty())?;
    let date = select_all(header, "span").into_iter().map(own_text).find(|date| !date.is_empty())?;
    Some((name, date))
}

fn comment_reaction(form: ElementRef<'_>) -> Option<CommentReaction> {
    let field = |name: &str| select_first(form, &format!("input[name='{name}']"));
    let flags = |name: &str| field(name).map(|input| attr(input, "value").as_deref() == Some("1"));
    let number = |name: &str| field(name).and_then(|el| attr(el, "value")).and_then(|n| n.trim().parse::<i64>().ok());
    Some(CommentReaction {
        foreign_id: field("foreign_id").and_then(|el| attr(el, "value")).and_then(non_blank)?,
        is_positive: field("is_positive").map(|el| attr(el, "value").as_deref() != Some("0")).unwrap_or(true),
        // Replies can render the action form without these optional hidden counters.
        // Missing counters fall back to zero, as in the reference client; the visible
        // count below still takes precedence when the site includes one.
        likes_count: number("comment-likes-count").unwrap_or(0),
        likes_sum: number("comment-likes-sum").unwrap_or(0),
        liked: flags("like-comment-status").unwrap_or(false),
        disliked: flags("unlike-comment-status").unwrap_or(false),
        liked_options: None,
    })
}

fn reaction_in(scope: ElementRef<'_>) -> Option<CommentReaction> {
    let form = scope.descendants().filter_map(ElementRef::wrap)
        .find(|el| el.attr("id") == Some("comment-like-form-wrapper"))
        .or_else(|| {
            // Reply action forms are not guaranteed to carry the top-level wrapper ID.
            // Anchor on the foreign_id field they all need to submit instead.
            let input = select_first(scope, "input[name='foreign_id']")?;
            Some(input.ancestors().filter_map(ElementRef::wrap)
                .find(|el| el.value().name() == "form")
                .unwrap_or(scope))
        })?;
    let thumb = select_all(form, "span[style]").into_iter().find_map(|el| parse_nonnegative_int(&text_of(el)));
    let count = select_all(form, "span[id$='-count']").into_iter().find_map(|el| {
        let digits = text_of(el).chars().filter(char::is_ascii_digit).collect::<String>();
        digits.parse().ok()
    });
    let mut action = comment_reaction(form)?;
    if let Some(n) = thumb.or(count) { action.likes_count = n; }
    Some(action)
}

fn parse_nonnegative_int(text: &str) -> Option<i64> {
    text.trim().parse::<i64>().ok().filter(|n| *n >= 0)
}

fn parse_comment_blocks(html: &str) -> Result<Vec<VideoComment>, AppError> {
    let doc = Html::parse_document(html);
    let blocks = select_by_class(doc.root_element(), "comment-item-block");
    if !blocks.is_empty() {
        let mut comments = Vec::new();
        for block in blocks {
            let Some(comment) = parse_comment_block(block) else { return Err(AppError::parse("评论缺少可识别的用户或正文，请稍后重试。")); };
            comments.push(comment);
        }
        return Ok(comments);
    }
    let body = select_first(doc.root_element(), "body").unwrap_or_else(|| doc.root_element());
    let start = select_first(body, "#comment-start");
    let Some(start) = start else { return Ok(Vec::new()); };
    let mut comments = Vec::new();
    for group in start.children().filter_map(ElementRef::wrap).collect::<Vec<_>>().chunks(4) {
        // Parse a temporary wrapper only to reuse the same card projection for legacy siblings.
        let fragment = group.iter().map(|node| node.html()).collect::<String>();
        let wrapped = format!("<div class=\"comment-item-block\">{fragment}</div>");
        let doc = Html::parse_fragment(&wrapped);
        let block = select_by_class(doc.root_element(), "comment-item-block").into_iter().next().expect("wrapped card");
        if let Some(mut comment) = parse_comment_block(block) {
            if let Some(id) = legacy_comment_id(group) {
                comment.key = id.clone();
                comment.id = Some(id);
            }
            comments.push(comment);
        }
    }
    Ok(comments)
}

fn legacy_comment_id(group: &[ElementRef<'_>]) -> Option<String> {
    group.first().and_then(|el| attr(*el, "id")).and_then(|id| non_blank(id.strip_prefix("comment-").unwrap_or_default().to_string()))
        .or_else(|| group.iter().find_map(|el| attr(*el, "data-comment-id")).and_then(non_blank))
        .or_else(|| group.iter().find_map(|el| attr(*el, "id")).filter(|id| !id.is_empty() && id.chars().all(|c| c.is_ascii_digit())))
}

fn parse_comment_block(block: ElementRef<'_>) -> Option<VideoComment> {
    let id = attr(block, "data-comment-id").and_then(non_blank)
        .or_else(|| select_all(block, "div[id^='reply-section-wrapper-']").into_iter().find_map(|el| attr(el, "id").and_then(|id| id.strip_prefix("reply-section-wrapper-").map(str::to_string)).and_then(non_blank)));
    let action = reaction_in(block);
    let (username, date) = comment_author(block).or_else(|| {
        let text = select_by_class(block, "comment-index-text").into_iter().next().map(text_of)?;
        Some((text, String::new()))
    }).unwrap_or_default();
    let content = select_by_class(block, "comment-index-text").into_iter().nth(1).map(comment_text).unwrap_or_default();
    if content.is_empty() { return None; }
    let reply_target_id = action.as_ref().map(|value| value.foreign_id.clone()).or_else(|| id.clone());
    let id = id.or_else(|| action.as_ref().map(|value| value.foreign_id.clone()));
    let avatar_url = select_first(block, "img").and_then(|img| attr(img, "data-src").filter(|s| !s.is_empty()).or_else(|| attr(img, "src"))).unwrap_or_default();
    let mut reply_count = None;
    for header in select_all(block, "div.load-replies-btn") {
        let text = text_of(header);
        if text.contains("回覆") || text.contains("回复") {
            let digits = text.split(|c: char| !c.is_ascii_digit()).filter(|part| !part.is_empty()).collect::<String>();
            if let Ok(count) = digits.parse::<i64>() { reply_count = Some(count); break; }
        }
    }
    let has_more_replies = select_first(block, "div.load-replies-btn div[class^='load-replies-btn']").is_some();
    Some(VideoComment {
        key: id.clone().unwrap_or_else(|| format!("{username}|{date}|{content}")), id, reply_target_id, avatar_url, username, date, content, is_reply: false,
        reply_count: reply_count.unwrap_or(0).clamp(0, u32::MAX as i64) as u32,
        has_more_replies, action, replies: None,
    })
}

/// Project the self-contained comment blocks out of either the first or subsequent POST response.
pub fn parse_comment_page(body: &str) -> Result<CommentPage, AppError> {
    let payload: Value = serde_json::from_str(body).map_err(|_| AppError::parse("评论服务返回了无法识别的数据，请稍后重试。"))?;
    let fragment = comment_collection(payload.get("items_html").or_else(|| payload.get("comments")))
        .map(str::to_string)
        .or_else(|| payload.get("items_html").and_then(collect_comment_html))
        .or_else(|| payload.get("comment").and_then(collect_comment_html));
    let has_more = payload.get("has_more").and_then(Value::as_bool)
        .or_else(|| payload.get("hasMore").and_then(Value::as_bool));
    let next_offset = payload.get("next_offset").and_then(Value::as_u64)
        .and_then(|n| u32::try_from(n).ok())
        .or_else(|| payload.get("nextOffset").and_then(Value::as_u64).and_then(|n| u32::try_from(n).ok()));
    let doc = fragment.as_deref().map(Html::parse_document);
    let root = doc.as_ref().map(|doc| select_first(doc.root_element(), "body").unwrap_or_else(|| doc.root_element()));
    let csrf_token = root.and_then(|root| select_first(root, "input[name='_token']")).and_then(|e| attr(e, "value")).and_then(non_blank).or_else(|| payload.get("csrf_token").and_then(Value::as_str).and_then(|s| non_blank(s.to_string())));
    let user_id = root.and_then(|root| select_first(root, "input[name='comment-user-id']")).and_then(|e| attr(e, "value")).and_then(non_blank).or_else(|| payload.get("user_id").and_then(Value::as_str).and_then(|s| non_blank(s.to_string())));
    let sentinel = root.and_then(|root| select_first(root, "#comment-scroll-sentinel"));
    let has_more = has_more.or_else(|| sentinel.and_then(|el| attr(el, "data-has-more")).map(|s| s == "1")).unwrap_or(false);
    let next_offset = next_offset.or_else(|| sentinel.and_then(|el| attr(el, "data-next-offset")).and_then(|n| n.parse().ok()));
    let items = fragment.as_deref().map(parse_comment_blocks).transpose()?.unwrap_or_default();
    if items.is_empty() && fragment.as_deref().is_some_and(|html| html.contains("comment-item-block") || html.contains("comment-index-text") || html.contains("comment-like-form-wrapper")) {
        return Err(AppError::parse("评论缺少可识别的用户、正文或操作栏，请稍后重试。"));
    }
    if fragment.is_none() && payload.get("is_empty").and_then(Value::as_bool) != Some(true) && !payload.as_object().is_some_and(|obj| obj.keys().any(|key| ["has_more", "next_offset", "comment_count"].contains(&key.as_str()))) {
        return Err(AppError::parse("评论数据结构已变化，请稍后重试。"));
    }
    if has_more && next_offset.is_none() {
        return Err(AppError::parse("无法识别下一页评论的位置，请刷新后重试。"));
    }
    let total_count = payload.get("comment_count").and_then(Value::as_u64).and_then(|n| u32::try_from(n).ok());
    Ok(CommentPage { items, csrf_token, user_id, has_more, next_offset, total_count })
}

fn collect_comment_html(value: &Value) -> Option<String> {
    let rows = value.as_array()?;
    let fragments: Vec<_> = rows.iter().filter_map(|row| row.get("comment_xss_clean").or_else(|| row.get("comment")).or_else(|| row.get("comment_html")).or_else(|| row.get("html")))
        .map(|row| row.as_str().unwrap_or_default())
        .filter(|html| !html.is_empty()).collect();
    (!fragments.is_empty()).then(|| fragments.join("\n"))
}

/// Each reply is a `<div data-reply-id="…">` node containing the author, content and its own action form.
pub fn parse_comment_replies(body: &str) -> Result<Vec<VideoComment>, AppError> {
    let payload: Value = serde_json::from_str(body).map_err(|_| AppError::parse("回复数据结构已变化，请稍后重试。"))?;
    let fragment = payload.get("replies").and_then(Value::as_array).filter(|rows| rows.is_empty()).map(|_| String::new())
        .or_else(|| comment_collection(payload.get("replies").or_else(|| payload.get("items_html")).or_else(|| payload.get("single_video_comment")))
            .map(str::to_string).or_else(|| payload.get("replies").and_then(collect_comment_html)))
        .map(|html| if html.trim_start().starts_with('<') { html } else { format!("<div>{html}</div>") })
        .ok_or_else(|| AppError::parse("回复数据结构已变化，请稍后重试。"))?;
    let doc = Html::parse_document(&fragment);
    let root = select_first(doc.root_element(), "body").unwrap_or_else(|| doc.root_element());
    let thread_id = payload.get("comment_id").and_then(|value| {
        value.as_u64().map(|n| n.to_string()).or_else(|| value.as_str().and_then(|id| non_blank(id.to_string())))
    });
    let wrapped = select_all(root, "div[data-reply-id]");
    let mut replies = Vec::with_capacity(wrapped.len());
    for (index, node) in wrapped.into_iter().enumerate() {
        let action = reaction_in(node);
        let Some((username, date)) = comment_author(node) else {
            return Err(AppError::parse("回复缺少用户或日期信息。"));
        };
        let Some(content) = select_by_class(node, "comment-index-text").into_iter().nth(1).map(comment_text) else {
            return Err(AppError::parse("回复缺少内容。"));
        };
        let explicit_id = attr(node, "data-reply-id").and_then(non_blank);
        let reply_target_id = thread_id.clone()
            .or_else(|| select_first(node, "span.comment-reply-btn").and_then(|btn| attr(btn, "data-comment-id")).and_then(non_blank))
            .or_else(|| explicit_id.clone());
        let id = explicit_id.or_else(|| action.as_ref().and_then(|action| non_blank(action.foreign_id.clone())));
        let key = id.clone()
            .or_else(|| action.as_ref().map(|action| format!("action-{}", action.foreign_id)))
            .unwrap_or_else(|| format!("reply-{index}"));
        let avatar_url = select_first(node, "img")
            .and_then(|img| attr(img, "data-src").filter(|s| !s.is_empty()).or_else(|| attr(img, "src")))
            .unwrap_or_default();
        replies.push(VideoComment {
            key, id, reply_target_id, avatar_url, username, date, content, is_reply: true, reply_count: 0,
            has_more_replies: false, action, replies: None,
        });
    }
    if replies.is_empty() && (fragment.contains("comment-index-text")
        || fragment.contains("data-reply-id")
        || fragment.contains("reply-start")
        || fragment.contains("input[name='foreign_id']")) {
        return Err(AppError::parse("回复数据结构已变化，请稍后重试。"));
    }
    Ok(replies)
}

pub fn parse_posted_comment(body: &str, is_reply: bool) -> CommentPosted {
    let Ok(payload) = serde_json::from_str::<Value>(body) else { return CommentPosted::default(); };
    let comment_count = payload.get("comment_count").and_then(Value::as_u64).and_then(|n| u32::try_from(n).ok());
    let parent_id = ["comment_id", "reply_comment_id", "parent_id"].iter()
        .find_map(|key| payload.get(*key).and_then(|value| value.as_u64().map(|n| n.to_string()).or_else(|| value.as_str().and_then(|id| non_blank(id.to_string())))));
    let single = comment_collection(payload.get("single_video_comment")).unwrap_or_default();
    let doc = Html::parse_document(single);
    let root = select_first(doc.root_element(), "body").unwrap_or_else(|| doc.root_element());
    let csrf_token = select_first(root, "input[name='_token']").and_then(|e| attr(e, "value")).and_then(non_blank)
        .or_else(|| payload.get("csrf_token").or_else(|| payload.get("csrfToken")).and_then(Value::as_str).and_then(|s| non_blank(s.to_string())));
    let user_id = select_first(root, "input[name='comment-user-id']").and_then(|e| attr(e, "value")).and_then(non_blank)
        .or_else(|| payload.get("user_id").and_then(Value::as_str).and_then(|s| non_blank(s.to_string())));
    let cards = payload.get("comments").or_else(|| payload.get("items_html"))
        .and_then(|value| value.as_str().map(str::to_string).or_else(|| collect_comment_html(value)))
        .filter(|s| s.contains("comment-item-block")).and_then(|single| parse_comment_blocks(&single).ok()).and_then(|all| all.into_iter().next());
    let comment = if is_reply { cards.or_else(|| parse_comment_replies(body).ok().and_then(|all| all.into_iter().next())) } else { cards.or_else(|| parse_comment_blocks(single).ok().and_then(|all| all.into_iter().next())) };
    let message = extract_api_error(body);
    CommentPosted { comment, parent_id, comment_count, csrf_token, user_id, message }
}

/// Preserve Laravel error details and other text fields returned by JSON actions.
pub fn extract_api_error(body: &str) -> Option<String> {
    let trimmed = body.trim_start();
    let payload: Value = if trimmed.starts_with(['{','[']) { serde_json::from_str(trimmed).ok()? }
        else { return extract_error_message(body); };
    for key in ["message", "error"] {
        if let Some(message) = payload.get(key).and_then(Value::as_str).and_then(|s| non_blank(s.to_string())) { return Some(message); }
    }
    if let Some(errors) = payload.get("errors").and_then(Value::as_object) {
        for list in errors.values() {
            if let Some(msg) = list.as_array().and_then(|v| v.first()).and_then(Value::as_str).and_then(|s| non_blank(s.to_string())) { return Some(msg); }
        }
    }
    None
}
