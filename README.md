English | [简体中文](README_zh.md)

# 🚫 Please do not promote this software on any public platform

This software does not accept any form of public promotion. If public promotion, reposting, or traffic driving occurs, the repository maintainers may archive or hide the repository at any time and delete compiled releases.

# Han1meViewer-Desktop

A third-party desktop client for [Hanime1](https://hanime1) built with Rust and Tauri 2, supporting Windows and macOS. With love from Deepseek-v4.1-flash, based on the [Han1meViewer](https://github.com/misaka10032w/Han1meViewer).

## Features
* **Account**: One-click login with Cookies; keeps the Web site login window as a fallback (CAPTCHA, third-party login, registration).
* **Settings**: Site address, light/dark theme (follow system), remember playback progress, default resolution.
* **Home**: The original site's featured banners, latest videos / latest releases / category sections, with horizontal scrolling.
* **Category search**: Filter by category, tags, duration, sort order, release time, etc.; supports keywords and pagination.
* **Video details**: Title, description, tags, related recommendations, playlist, comment count, favorite count, and online viewer count.
* **Online playback**: Native `<video>` + hls.js, resolution / version switching (e.g. Standard / Uncensored), resume playback, saves watch progress locally and shows "Continue Watching" on the home page. Media requests are forwarded through a local Rust proxy (127.0.0.1, random port) that automatically attaches Referer / Cookie / UA; supports Range and HLS playlist rewriting.
* **Local watch history**: Save / delete / clear, records playback position, click to resume playback.
* **Cloudflare verification**: When the site requires human verification, a WebView verification window opens automatically; after verification passes, `cf_clearance` is imported into the Rust HTTP client and the original request is retried. Regular requests use HTTP/2 (`native-tls-alpn`); otherwise the site returns "Attention Required" 403 for requests carrying `cf_clearance` due to lowercase HTTP/1.1 headers.

## Tech Stack

|Layer|Choice|
|-|-|
|Desktop framework|Tauri 2 (Windows: WebView2; macOS: WKWebView)|
|Backend|Rust: `reqwest`, `scraper`, `axum`, `tauri` IPC|
|Frontend|React 19 + TypeScript + Vite 8 + React Router (HashRouter) + Fluent UI React Components v9 + hls.js|



## Directory Structure

```
src/                      React + TS frontend
  api.ts                  invoke wrappers, types, error handling
  state.tsx               Global state (settings / session / toasts / login dialog)
  components/             Comments, Icon, LoginDialog, TitleBar, Sidebar, Toasts, ui primitives
  routes/                 Interface
src-tauri/
  src/lib.rs              Tauri startup, HTTP client, session refresh, login window events
  src/commands.rs         IPC commands
  src/parser.rs           HTML parsing
  src/media.rs            Range, HLS rewriting, URL proxying/restoring
  src/store.rs            Persistence for settings, watch history, cookie jar
  src/models.rs, error.rs Data models and unified errors
  assets/                 Built-in site option JSON (categories, tags, brands, sorting, …)
  examples/netprobe.rs    Small network probe tool for development (not required at runtime)
  tests/parser_tests.rs   Parser tests
```

## Development

Prerequisites:

* **General**: Node.js 20+, pnpm, Rust stable (recommended via rustup).
* **Windows 10/11**: WebView2 Runtime, Visual Studio Build Tools.
* **macOS 11+**: Xcode Command Line Tools (`xcode-select --install`, provides WKWebView and system TLS frameworks).

```bash
pnpm install          # install dependencies
pnpm tauri dev        # start Vite (1420) + debug desktop window
pnpm build            # tsc + vite build (dist/)
pnpm test:rust        # parser tests
pnpm tauri build      # release build: NSIS installer on Windows; .app and .dmg on macOS
```

The Windows debug executable is at `src-tauri/target/debug/han1me_viewer.exe`, and the macOS debug build at `src-tauri/target/debug/Han1meViewer.app` (or `han1me_viewer`); running it requires the Vite dev server (`pnpm dev`).
Release builds embed the frontend output and do not need a dev server.

## Release

`pnpm tauri build` automatically selects the packaging configuration for the current system (macOS uses `src-tauri/tauri.macos.conf.json`):

* **Windows**
  * `src-tauri/target/release/bundle/nsis/` — NSIS installer
  * `src-tauri/target/release/Han1meViewer.exe` — portable executable
* **macOS**
  * `src-tauri/target/release/bundle/macos/Han1meViewer.app` — application bundle
  * `src-tauri/target/release/bundle/dmg/Han1meViewer_<version>_<arch>.dmg` — disk image
  * Builds default to arm64 on Apple Silicon and x64 on Intel. For a universal binary:

```bash
rustup target add aarch64-apple-darwin x86_64-apple-darwin
pnpm tauri build --target universal-apple-darwin
```

An unsigned local macOS build may be blocked by Gatekeeper on first launch; allow it in "System Settings → Privacy & Security", or right-click the app and choose "Open".

## Data & Privacy

* Configuration, login cookies, and watch history are stored only on this machine:
* Windows: `%APPDATA%\com.hanime1.desktop\`
* macOS: `~/Library/Application Support/com.hanime1.desktop/`
* Logging out clears the WebView login window's browsing data and client cookies, keeping only `cf_clearance`.
* The local media proxy listens only on `127.0.0.1` on a random port, forwards only video requests, and uses a random token to prevent reuse by other local processes.
