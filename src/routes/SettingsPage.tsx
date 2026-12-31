import { useEffect, useMemo, useState } from "react";
import { Spinner } from "@fluentui/react-components";
import {
  ArrowClockwise24Regular,
  Checkmark24Regular,
  Color24Regular,
  Globe24Regular,
  Info24Regular,
  Settings24Regular,
  Video24Regular,
} from "@fluentui/react-icons";
import { api, DEFAULT_SETTINGS, errorMessage, type Settings } from "../api";
import { useApp } from "../state";
import { InlineError, PageHeader } from "../components/ui";

const THEME_OPTIONS = [
  { value: "system", label: "跟随系统", description: "跟随系统的浅色 / 深色模式自动切换。" },
  { value: "light", label: "浅色", description: "始终使用明亮的浅色界面。" },
  { value: "dark", label: "深色", description: "始终使用深色界面，适合夜间观看。" },
];

const QUALITY_OPTIONS = [
  { value: "auto", label: "自动（最高清晰度）" },
  { value: "4K", label: "4K" },
  { value: "2K", label: "2K" },
  { value: "1080P", label: "1080P" },
  { value: "720P", label: "720P" },
  { value: "480P", label: "480P" },
  { value: "360P", label: "360P" },
];

export default function SettingsPage() {
  const { settings, updateSettings, session, showToast } = useApp();
  const [draft, setDraft] = useState<Settings>({ ...settings });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedTick, setSavedTick] = useState(0);

  // Keep the form in sync if the global settings change from elsewhere (e.g. account switch).
  useEffect(() => {
    setDraft({ ...settings });
  }, [settings]);

  const dirty = useMemo(
    () =>
      draft.baseUrl !== settings.baseUrl ||
      draft.theme !== settings.theme ||
      draft.disableBlur !== settings.disableBlur ||
      draft.rememberProgress !== settings.rememberProgress ||
      draft.preferredQuality !== settings.preferredQuality,
    [draft, settings],
  );

  const update = <K extends keyof Settings>(key: K, value: Settings[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setError(null);
  };

  const save = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await api.saveSettings({
        baseUrl: draft.baseUrl.trim(),
        theme: draft.theme,
        disableBlur: draft.disableBlur,
        rememberProgress: draft.rememberProgress,
        preferredQuality: draft.preferredQuality,
      });
      updateSettings(saved);
      setDraft({ ...saved });
      setSavedTick((n) => n + 1);
      showToast("设置已保存", "success");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const baseChanged = draft.baseUrl.trim() !== settings.baseUrl;

  return (
    <div className="page settings-page">
      <PageHeader title="设置" subtitle="调整界面外观、站点地址和播放偏好。" />

      <div className="settings-layout">
        <section className="settings-card">
          <div className="settings-card-head">
            <span className="settings-card-icon">
              <Settings24Regular />
            </span>
            <div>
              <h2 className="settings-card-title">常规</h2>
              <p className="settings-card-desc">界面主题、性能与站点连接。</p>
            </div>
          </div>

          <div className="settings-field">
            <label className="settings-field-label" htmlFor="setting-theme">
              <Color24Regular /> 主题
            </label>
            <div className="theme-options" role="radiogroup" aria-label="主题">
              {THEME_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={draft.theme === option.value}
                  className={`theme-option${draft.theme === option.value ? " is-active" : ""}`}
                  onClick={() => update("theme", option.value)}
                >
                  <span className="theme-option-name">
                    {draft.theme === option.value ? <Checkmark24Regular /> : null}
                    {option.label}
                  </span>
                  <span className="theme-option-desc">{option.description}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="settings-field">
            <div className="switch-row">
              <div>
                <div className="settings-field-label">
                  <Color24Regular /> 禁用模糊
                </div>
                <p className="settings-hint">
                  禁用界面中的毛玻璃模糊效果，可大幅降低画面重绘时的 CPU 开销。
                </p>
              </div>
              <label className="switch">
                <input
                  type="checkbox"
                  className="switch-input"
                  checked={draft.disableBlur}
                  onChange={(event) => update("disableBlur", event.target.checked)}
                />
                <span className="switch-ui" aria-hidden="true" />
                <span className="sr-only">禁用模糊</span>
              </label>
            </div>
          </div>

          <div className="settings-field">
            <label className="settings-field-label" htmlFor="setting-base-url">
              <Globe24Regular /> 站点地址
            </label>
            <input
              id="setting-base-url"
              className="text-input"
              type="url"
              spellCheck={false}
              placeholder="https://hanime1.me"
              value={draft.baseUrl}
              onChange={(event) => update("baseUrl", event.target.value)}
            />
            <p className="settings-hint">
              可填写镜像站点地址（以 http:// 或 https:// 开头）。修改站点后当前登录状态会失效，需要重新登录。
            </p>
            {baseChanged ? (
              <p className="settings-warning">保存后站点地址将变更为新地址，当前账号会退出登录。</p>
            ) : null}
          </div>
        </section>

        <section className="settings-card">
          <div className="settings-card-head">
            <span className="settings-card-icon">
              <Video24Regular />
            </span>
            <div>
              <h2 className="settings-card-title">播放</h2>
              <p className="settings-card-desc">清晰度选择与观看进度记录。</p>
            </div>
          </div>

          <div className="settings-field">
            <label className="settings-field-label" htmlFor="setting-quality">
              <Video24Regular /> 首选清晰度
            </label>
            <select
              id="setting-quality"
              className="select"
              value={draft.preferredQuality}
              onChange={(event) => update("preferredQuality", event.target.value)}
            >
              {QUALITY_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <p className="settings-hint">
              打开影片时优先选择匹配的清晰度；如果该影片没有这个清晰度，会自动使用最高清晰度。
            </p>
          </div>

          <div className="settings-field">
            <div className="switch-row">
              <div>
                <div className="settings-field-label">
                  <ArrowClockwise24Regular /> 记住播放进度
                </div>
                <p className="settings-hint">
                  自动在本机保存每部影片的观看位置，下次打开时从上次的位置继续播放；同时会在「观看记录」页面显示记录。
                </p>
              </div>
              <label className="switch">
                <input
                  type="checkbox"
                  className="switch-input"
                  checked={draft.rememberProgress}
                  onChange={(event) => update("rememberProgress", event.target.checked)}
                />
                <span className="switch-ui" aria-hidden="true" />
                <span className="sr-only">记住播放进度</span>
              </label>
            </div>
          </div>
        </section>

        <section className="settings-card">
          <div className="settings-card-head">
            <span className="settings-card-icon">
              <Info24Regular />
            </span>
            <div>
              <h2 className="settings-card-title">关于</h2>
              <p className="settings-card-desc">关于这个客户端。</p>
            </div>
          </div>
          <dl className="about-list">
            <div className="about-row">
              <dt>应用</dt>
              <dd>Han1meViewer</dd>
            </div>
            <div className="about-row">
              <dt>版本</dt>
              <dd>v0.1.1</dd>
            </div>
            <div className="about-row">
              <dt>技术栈</dt>
              <dd>Tauri 2 · WebView2 / WKWebView · Rust</dd>
            </div>
            <div className="about-row">
              <dt>当前账号</dt>
              <dd>{session.loggedIn ? session.username ?? "已登录" : "未登录"}</dd>
            </div>
          </dl>
          <p className="settings-hint">
            Han1meViewer 是非官方的第三方桌面客户端，与 Hanime1 站点没有隶属关系。所有内容均来自所连接的站点。
          </p>
        </section>
      </div>

      {error ? <InlineError message={error} /> : null}

      <div className="settings-footer">
        <button
          type="button"
          className="btn btn-secondary"
          disabled={saving}
          onClick={() => {
            setDraft({ ...DEFAULT_SETTINGS });
            setError(null);
          }}
        >
          恢复默认
        </button>
        <button
          type="button"
          className={`btn btn-primary${savedTick > 0 && !dirty ? " is-saved" : ""}`}
          disabled={saving || !dirty}
          onClick={() => void save()}
        >
          {saving ? <Spinner size="extra-tiny" /> : dirty ? null : <Checkmark24Regular />}
          {saving ? "正在保存…" : dirty ? "保存设置" : "已保存"}
        </button>
      </div>
    </div>
  );
}
