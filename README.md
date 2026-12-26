# 🚫 请不要在任何公开平台宣传本软件

本软件不接受任何形式的公开宣传。若出现公开宣传、搬运或引流，仓库维护者可能随时归档或隐藏仓库，并删除已编译的发行版。

# Han1meViewer-Desktop

一款使用Rust与Tauri 2开发的 [Hanime1](https://hanime1) 第三方桌面客户端，爱来自 Deepseek-v4.1-flash ，基于老安卓[Han1meViewer](https://github.com/misaka10032w/Han1meViewer)。

## 功能

* **首页**：真实站点的推荐大图、最新影片 / 最新发行 / 各分类栏目，横向滚动浏览。
* **分类搜索**：分类、标签、品牌、时长、排序、发布时间等筛选项（来自参考 App 的内置选项数据），支持关键词与分页。
* **影片详情**：标题、简介、标签、演员、相关推荐、播放列表、评论数、收藏数、在线播放数。
* **在线播放**：原生 `<video>` + hls.js，多清晰度 / 多版本切换（如 通常版 / 断面图版），
断点续播、记录观看进度到本地并在首页显示“继续观看”。媒体请求经 Rust 本地代理（127.0.0.1 随机端口）
转发，自动附带 Referer / Cookie / UA；支持 Range、HLS 播放列表重写。
* **账号**：邮箱 + 密码直接登录（Rust 后端 POST `/login`，无需打开网页）；也保留 WebView2 站点登录窗口作为兜底
（人机验证、第三方登录、注册）。登录状态自动刷新并广播到界面。
* **我的收藏 / 稍后观看 / 播放列表**（含列表详情）/ 在线观看记录 / 账号信息页：支持查看与主要管理操作
（收藏、稍后观看、加入播放列表、新建播放列表、移除条目、删除在线记录）。
* **本地观看记录**：保存/删除/清空，记录播放位置，点击继续播放。
* **设置**：站点地址、深浅主题（跟随系统）、记住播放进度、默认清晰度；数据保存在 `%APPDATA%\\\\com.hanime1.desktop\\\\`。
* **Cloudflare 验证**：站点要求人机验证时自动打开 WebView2 验证窗口，验证通过后把 `cf\\\_clearance` 导入 Rust
HTTP 客户端并重试原请求。普通请求走 HTTP/2（`native-tls-alpn`），否则站点会因小写 HTTP/1.1 请求头
对携带 `cf\\\_clearance` 的请求返回 “Attention Required” 403。

## 技术栈

|层|选型|
|-|-|
|桌面外壳|Tauri2 、WebView2|
|后端|Rust：`reqwest`（cookie jar 持久化到 cookies.json）、`scraper`（HTML 解析）、`axum`（本地媒体代理）、`tauri` IPC|
|前端|React 19 + TypeScript + Vite 8 + React Router（HashRouter）+ Fluent UI React Components v9 + hls.js|



## 目录结构

```
src/                      React + TS 前端
  api.ts                  invoke 封装、类型、错误处理（含 Cloudflare 自动验证重试）
  state.tsx               全局状态（设置 / 会话 / 提示 / 登录弹窗）
  components/             TitleBar、Sidebar、LoginDialog、Toasts、ui 基元
  pages/                  Home / Search / Video / MyList / Playlists / PlaylistDetail / History / Settings / Account
src-tauri/
  src/lib.rs              Tauri 启动、HTTP 客户端、会话刷新、登录窗口事件
  src/commands.rs         IPC 命令（首页、搜索、视频、收藏、列表、历史、登录…）
  src/parser.rs           HTML 解析（首页/搜索/视频/列表/账号/版本与清晰度）
  src/media.rs            本地媒体代理（Range、HLS 重写、URL 代理/还原）
  src/store.rs            设置、观看记录、cookie jar 持久化
  src/models.rs、error.rs 数据模型与统一错误
  assets/                 站点内置选项 JSON（分类、标签、品牌、排序…）
  examples/netprobe.rs    开发用网络探测小工具（非运行必需）
  tests/parser\\\_tests.rs   解析器测试
```

## 开发

前置：Windows 10/11、WebView2 Runtime、Node.js 20+、pnpm、Rust stable（MSVC 工具链）。

```powershell
pnpm install
pnpm tauri dev        # 启动 Vite(1420) + 调试版桌面窗口
pnpm build            # tsc + vite build（dist/）
pnpm test:rust        # 解析器测试
pnpm tauri build      # 发布构建：生成 NSIS 安装包（target/release/bundle/nsis/）
```

调试版可执行文件在 `src-tauri/target/debug/han1me\\\_viewer.exe`，运行需要 Vite 开发服务器（`pnpm dev`）。
发布版内嵌前端产物，无需开发服务器。

## 发布

`pnpm tauri build`：

* `src-tauri/target/release/bundle/nsis/` — NSIS 安装包
* `src-tauri/target/release/Han1meViewer.exe` — 免安装可执行文件

## 数据与隐私

* 配置、登录 Cookie、观看记录只保存在本机 `%APPDATA%\\\\com.hanime1.desktop\\\\`，不会上传到第三方。
* 退出登录会清空 WebView 登录窗口的浏览数据与 Rust 客户端 cookie（保留 Cloudflare `cf\\\_clearance` 以继续访问）。
* 本地媒体代理只监听 `127.0.0.1` 随机端口，仅转发影片请求，随机 token 防止被其它本机进程复用。

