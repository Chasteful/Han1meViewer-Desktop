//! Development-only probe: prints what the reqwest client sees for the real site.
//!
//! Usage: `cargo run --example netprobe -- h2|h1` with optional `PROBE_UA` / `PROBE_COOKIE`
//! environment variables. Not part of the shipped application.

use reqwest::header::{ACCEPT, ACCEPT_LANGUAGE, COOKIE};

#[tokio::main]
async fn main() {
    let mode = std::env::args().nth(1).unwrap_or_else(|| "h2".into());
    let ua = std::env::var("PROBE_UA").unwrap_or_else(|_| {
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36 Edg/159.0.0.0".into()
    });
    let cookie = std::env::var("PROBE_COOKIE").unwrap_or_default();
    let url = std::env::var("PROBE_URL").unwrap_or_else(|_| "https://hanime1.me/".into());

    let mut builder = reqwest::Client::builder().user_agent(&ua);
    if mode == "h1" {
        builder = builder.http1_only();
    }
    let client = builder.build().unwrap();
    let mut request = client
        .get(&url)
        .header(ACCEPT, "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
        .header(ACCEPT_LANGUAGE, "zh-CN,zh;q=0.9,zh-TW;q=0.8");
    if !cookie.is_empty() {
        request = request.header(COOKIE, cookie);
    }
    if std::env::var("PROBE_BROWSER").is_ok() {
        for (name, value) in [
            ("sec-ch-ua", "\"Chromium\";v=\"159\", \"Microsoft Edge\";v=\"159\", \"Not_A Brand\";v=\"24\""),
            ("sec-ch-ua-mobile", "?0"),
            ("sec-ch-ua-platform", "\"Windows\""),
            ("upgrade-insecure-requests", "1"),
            ("sec-fetch-site", "none"),
            ("sec-fetch-mode", "navigate"),
            ("sec-fetch-user", "?1"),
            ("sec-fetch-dest", "document"),
            ("priority", "u=0, i"),
            ("accept-encoding", "gzip, deflate, br"),
        ] {
            request = request.header(name, value);
        }
    }
    let request = request.build().unwrap();
    if std::env::var("PROBE_HEADERS").is_ok() {
        for (name, value) in request.headers() {
            println!("hdr {name}: {}", &value.to_str().unwrap_or("?").chars().take(110).collect::<String>());
        }
        println!("hdr-order uri={:?}", request.url());
    }
    match client.execute(request).await {
        Ok(resp) => {
            println!("mode={mode} status={} version={:?}", resp.status(), resp.version());
            for (name, value) in resp.headers() {
                println!("{name}: {}", value.to_str().unwrap_or("?"));
            }
            let text = resp.text().await.unwrap_or_default();
            let title = text
                .split("<title>")
                .nth(1)
                .and_then(|s| s.split("</title>").next())
                .unwrap_or("")
                .trim()
                .to_string();
            println!("body={} title={title:?}", text.len());
            if let Ok(path) = std::env::var("PROBE_OUT") {
                let _ = std::fs::write(path, &text);
            }
            let plain: String = {
                let mut out = String::new();
                let mut in_tag = false;
                for ch in text.chars() {
                    match ch {
                        '<' => in_tag = true,
                        '>' => {
                            in_tag = false;
                            out.push(' ');
                        }
                        _ if !in_tag => out.push(ch),
                        _ => {}
                    }
                }
                out.split_whitespace().collect::<Vec<_>>().join(" ")
            };
            println!("plain: {}", &plain.chars().take(700).collect::<String>());
        }
        Err(err) => println!("mode={mode} error={err}"),
    }
}
