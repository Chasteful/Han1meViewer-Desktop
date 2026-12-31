import { useEffect, useState } from "react";
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Spinner,
} from "@fluentui/react-components";
import { Open24Regular } from "@fluentui/react-icons";
import { api, errorMessage } from "../api";
import { useApp } from "../state";
import { MOD_KEY_LABEL } from "../platform";

type WaitMode = "idle" | "web" | "verify";

function looksLikeCookieInput(text: string): boolean {
  const trimmed = text.trim();
  return (
    trimmed.length > 0 &&
    (trimmed.includes("=") || trimmed.startsWith("{") || trimmed.startsWith("["))
  );
}

/**
 * Sign-in dialog, ported from Han1meViewer-WinUI3's `AuthDialogs.cpp`.
 *
 * Two ways to sign in:
 *  1. Paste cookies copied from a browser (raw `Cookie` header or a JSON export).
 *  2. The site's own login window inside the system WebView (WebView2 / WKWebView), for
 *     third-party sign-in / registering.
 */
export function LoginDialog() {
  const { loginDialogOpen: open, setLoginDialogOpen, setSession, showToast } = useApp();
  const [raw, setRaw] = useState("");
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<WaitMode>("idle");
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);

  // Reset the dialog state every time it closes.
  useEffect(() => {
    if (!open) {
      setMode("idle");
      setBusy(false);
      setStatus("");
      setError(null);
    }
  }, [open]);

  const importCookies = async (input?: string) => {
    if (busy || mode !== "idle") return;
    const text = (input ?? raw).trim();
    if (!text) {
      setError("请粘贴 Cookies，例如 hanime1_session=...; cf_clearance=...");
      return;
    }
    setError(null);
    setBusy(true);
    setStatus("正在导入并校验 Cookies，请稍候…");
    try {
      const session = await api.loginWithCookies(text);
      setSession(session);
      if (session.loggedIn) {
        setRaw("");
        setStatus("");
        showToast(`欢迎回来，${session.username ?? "用户"}`, "success");
        setLoginDialogOpen(false);
      } else {
        setStatus("");
        setError("Cookies 已导入，但未检测到登录状态。请确认 Cookies 来自已登录的浏览器且未过期。");
      }
    } catch (e) {
      setStatus("");
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  // Pasting cookie text imports it right away; failures stay visible so the user can edit and
  // retry (Ctrl+Enter).
  const handlePaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const text = event.clipboardData.getData("text");
    if (!looksLikeCookieInput(text)) return;
    event.preventDefault();
    setRaw(text);
    if (!busy && mode === "idle") void importCookies(text);
  };

  const openLoginWindow = async () => {
    if (busy || mode !== "idle") return;
    setError(null);
    setBusy(true);
    setStatus("正在打开登录窗口…");
    try {
      await api.openLoginWindow();
      setMode("web");
      setStatus("等待你在登录窗口中完成登录…");
    } catch (e) {
      setStatus("");
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const openVerifyWindow = async () => {
    if (busy || mode !== "idle") return;
    setError(null);
    setBusy(true);
    setStatus("正在打开验证窗口…");
    try {
      await api.openVerifyWindow();
      setMode("verify");
      setStatus("请在验证窗口中完成 Cloudflare 验证…");
    } catch (e) {
      setStatus("");
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  // While the login / verify window is open, poll the backend. It closes the window, imports the
  // cookies and updates the session as soon as the site shows the logged-in state.
  useEffect(() => {
    if (!open || mode === "idle") return;
    let stopped = false;
    let timer = 0;
    const tick = async () => {
      try {
        if (mode === "web") {
          const res = await api.checkLoginWindow();
          if (stopped) return;
          if (res.session.loggedIn) {
            stopped = true;
            window.clearTimeout(timer);
            setMode("idle");
            setStatus("");
            setSession(res.session);
            showToast(`欢迎回来，${res.session.username ?? "用户"}`, "success");
            setLoginDialogOpen(false);
            return;
          }
          if (!res.open) {
            stopped = true;
            window.clearTimeout(timer);
            setMode("idle");
            setStatus("");
            setError(
              "登录窗口已关闭，但没有检测到登录状态。若你刚完成登录，请稍候重新打开客户端查看。",
            );
            return;
          }
        } else {
          const res = await api.checkVerifyWindow();
          if (stopped) return;
          if (res.verified) {
            stopped = true;
            window.clearTimeout(timer);
            setMode("idle");
            setStatus("");
            const session = await api.getSession();
            setSession(session);
            showToast(
              session.loggedIn
                ? `验证成功，欢迎回来，${session.username ?? "用户"}`
                : "验证成功，可以继续操作了",
              "success",
            );
            return;
          }
          if (!res.open) {
            stopped = true;
            window.clearTimeout(timer);
            setMode("idle");
            setStatus("");
            setError("验证窗口已关闭，未检测到验证完成。");
            return;
          }
        }
      } catch {
        // Transient IPC failure — just try again on the next tick.
      }
      if (!stopped) timer = window.setTimeout(tick, 1200);
    };
    timer = window.setTimeout(tick, 600);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [open, mode, setSession, setLoginDialogOpen, showToast]);

  const waiting = busy || mode !== "idle";

  return (
    <Dialog
      open={open}
      onOpenChange={(_, data) => {
        if (!data.open) setLoginDialogOpen(false);
      }}
    >
      <DialogSurface className="login-dialog">
        <DialogBody>
          <DialogTitle>登录 Hanime1</DialogTitle>
          <DialogContent>
            <div className="login-form">
              <p className="login-lead">
                登录后可同步收藏、稍后观看、播放列表与观看记录。
              </p>
              <div className="dialog-field">
                <label className="dialog-field-label" htmlFor="login-cookies">
                  Cookies
                </label>
                <textarea
                  id="login-cookies"
                  className="text-area login-cookies"
                  name="cookies"
                  rows={5}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder="粘贴 Cookies（name=value; ...）或 JSON 导出"
                  value={raw}
                  onChange={(event) => setRaw(event.target.value)}
                  onPaste={handlePaste}
                  onKeyDown={(event) => {
                    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
                      event.preventDefault();
                      void importCookies();
                    }
                  }}
                  disabled={waiting}
                />
              </div>
              <p className="login-note">
                支持粘贴浏览器请求头中的 Cookie，或 Cookie-Editor、EditThisCookie 导出的 JSON。
                <br />
                粘贴后会自动识别并导入，允许 {MOD_KEY_LABEL}+Enter 强制导入。
                <br />
                网页登录支持第三方登录与注册新账号，登录成功后会自动导入。 
              </p>
              <div
                className={`login-status${error ? " is-error" : ""}`}
                role={error ? "alert" : "status"}
              >
                {waiting && !error ? <Spinner size="extra-tiny" /> : null}
                <span>{error ?? status}</span>
              </div>
              <div className="login-verify-row">
                <Button
                  appearance="transparent"
                  size="small"
                  disabled={waiting}
                  onClick={() => void openVerifyWindow()}
                >
                  遇到 Cloudflare 验证？
                </Button>
              </div>
            </div>
          </DialogContent>
          <DialogActions className="login-actions">
            <Button
              appearance="secondary"
              size="small"
              icon={<Open24Regular />}
              disabled={waiting}
              onClick={() => void openLoginWindow()}
            >
              网页登录
            </Button>
            <Button
              appearance="secondary"
              size="small"
              disabled={waiting}
              onClick={() => setLoginDialogOpen(false)}
            >
              取消
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
