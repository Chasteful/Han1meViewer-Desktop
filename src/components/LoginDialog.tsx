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
import { Open24Regular, Person24Regular } from "@fluentui/react-icons";
import { api, errorMessage } from "../api";
import { useApp } from "../state";
import { InlineError } from "./ui";

/**
 * Sign-in dialog. Two ways to sign in:
 *  1. Native form (email + password) that posts directly from the Rust backend — no web page.
 *  2. The site's own login window inside WebView2, for cases that need interaction with the
 *     website (captcha, third-party sign-in, registering a new account).
 */
export function LoginDialog() {
  const { loginDialogOpen: open, setLoginDialogOpen, setSession, showToast } = useApp();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Reset the dialog state every time it closes.
  useEffect(() => {
    if (!open) {
      setWaiting(false);
      setStarting(false);
      setSubmitting(false);
      setError(null);
      setPassword("");
    }
  }, [open]);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting || waiting) return;
    setError(null);
    if (!email.trim()) {
      setError("请输入邮箱地址。");
      return;
    }
    if (!password) {
      setError("请输入密码。");
      return;
    }
    setSubmitting(true);
    try {
      const session = await api.login(email.trim(), password);
      if (session.loggedIn) {
        setSession(session);
        setPassword("");
        showToast(`欢迎回来，${session.username ?? "用户"}`, "success");
        setLoginDialogOpen(false);
      } else {
        setError("登录未成功，请检查邮箱和密码后重试。");
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSubmitting(false);
    }
  };

  const openLoginWindow = async () => {
    setError(null);
    setStarting(true);
    try {
      await api.openLoginWindow();
      setWaiting(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setStarting(false);
    }
  };

  // While the login window is open, poll the backend. It closes the window, imports the cookies
  // and updates the session as soon as the site shows the logged-in state.
  useEffect(() => {
    if (!open || !waiting) return;
    let stopped = false;
    let timer = 0;
    const tick = async () => {
      try {
        const res = await api.checkLoginWindow();
        if (stopped) return;
        if (res.session.loggedIn) {
          stopped = true;
          window.clearTimeout(timer);
          setWaiting(false);
          setSession(res.session);
          showToast(`欢迎回来，${res.session.username ?? "用户"}`, "success");
          setLoginDialogOpen(false);
          return;
        }
        if (!res.open) {
          stopped = true;
          window.clearTimeout(timer);
          setWaiting(false);
          setError("登录窗口已关闭，但没有检测到登录状态。若你刚完成登录，请稍候重新打开客户端查看。");
          return;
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
  }, [open, waiting, setSession, setLoginDialogOpen, showToast]);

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
            <form className="login-form" onSubmit={(event) => void submit(event)}>
              <p className="login-lead">
                直接用 Hanime1 账号密码登录，无需打开网页。登录后会自动同步收藏、稍后观看、播放列表与在线观看记录；不登录也可以直接浏览公开内容。
              </p>
              <div className="dialog-field">
                <label className="dialog-field-label" htmlFor="login-email">
                  邮箱
                </label>
                <input
                  id="login-email"
                  className="text-input"
                  type="email"
                  name="email"
                  autoComplete="username"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  disabled={submitting || waiting}
                />
              </div>
              <div className="dialog-field">
                <label className="dialog-field-label" htmlFor="login-password">
                  密码
                </label>
                <input
                  id="login-password"
                  className="text-input"
                  type="password"
                  name="password"
                  autoComplete="current-password"
                  placeholder="输入密码"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  disabled={submitting || waiting}
                />
              </div>
              {error ? <InlineError message={error} /> : null}
              <Button
                type="submit"
                appearance="primary"
                className="login-submit"
                icon={submitting ? <Spinner size="tiny" /> : <Person24Regular />}
                disabled={submitting || waiting}
              >
                {submitting ? "正在登录…" : "登录"}
              </Button>
            </form>

            <div className="login-divider" role="separator">
              <span>或</span>
            </div>

            <div className="login-web">
              <p className="login-note">
                账号需要人机验证、第三方登录或想注册新账号时，可在站点登录窗口中完成；登录成功后窗口会自动关闭并同步登录状态。
              </p>
              <div className="login-web-actions">
                <Button
                  appearance="secondary"
                  icon={<Open24Regular />}
                  disabled={starting || waiting || submitting}
                  onClick={() => void openLoginWindow()}
                >
                  {waiting ? "重新打开网页登录窗口" : "打开网页登录窗口"}
                </Button>
              </div>
              {waiting ? (
                <div className="login-waiting" role="status">
                  <Spinner size="tiny" label="等待你在登录窗口中完成登录…" />
                </div>
              ) : null}
            </div>
          </DialogContent>
          <DialogActions>
            <Button appearance="secondary" onClick={() => setLoginDialogOpen(false)}>
              关闭
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
