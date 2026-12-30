import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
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
import {
  ArrowClockwise24Regular,
  CalendarLtr24Regular,
  Person24Regular,
  Video24Regular,
} from "@fluentui/react-icons";
import { api, errorCode, errorMessage, type UserAccount } from "../api";
import { useApp } from "../state";
import { Avatar, EmptyState, ErrorPanel, LoadingBlock, PageHeader } from "../components/ui";

export default function AccountPage() {
  const { session, setSession, setLoginDialogOpen, showToast } = useApp();
  const navigate = useNavigate();

  const [account, setAccount] = useState<UserAccount | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);

  useEffect(() => {
    setAccount(null);
    setError(null);
  }, [session.loggedIn, session.userId]);

  useEffect(() => {
    if (!session.loggedIn) {
      setAccount(null);
      setLoading(false);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const fresh = await api.getUserAccount();
        if (cancelled) return;
        setAccount(fresh);
      } catch (e) {
        if (cancelled) return;
        setError(errorMessage(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session.loggedIn, session.userId, reloadTick]);

  const logout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      const next = await api.logout();
      setSession(next);
      setAccount(null);
      setLogoutConfirmOpen(false);
      showToast("已退出登录", "success");
      navigate("/");
    } catch (e) {
      showToast(errorMessage(e), "error");
    } finally {
      setLoggingOut(false);
    }
  };

  const authExpired = !!error && errorCode(error) === "auth";

  return (
    <div className="page account-page">
      <PageHeader title="我的账号" subtitle="查看当前登录的 Hanime1 账号信息。" />

      {!session.loggedIn ? (
        <EmptyState
          icon={<Person24Regular />}
          title="尚未登录"
          description="登录 Hanime1 账号后，可以同步收藏、稍后观看与播放列表。"
          action={
            <button type="button" className="btn btn-primary" onClick={() => setLoginDialogOpen(true)}>
              登录 / 注册
            </button>
          }
        />
      ) : error && (!account || authExpired) ? (
        authExpired ? (
          <EmptyState
            icon={<Person24Regular />}
            title="登录状态已过期"
            description={error}
            action={
              <button type="button" className="btn btn-primary" onClick={() => setLoginDialogOpen(true)}>
                重新登录
              </button>
            }
          />
        ) : (
          <ErrorPanel message={error} onRetry={() => setReloadTick((n) => n + 1)} />
        )
      ) : !account ? (
        <LoadingBlock label="正在加载账号信息…" />
      ) : (
        <>
          <section className="profile-card">
            <div className="profile-main">
              <Avatar url={account.avatarUrl} name={account.username} size={88} />
              <div className="profile-info">
                <h2 className="profile-name">{account.username || "Hanime1 用户"}</h2>
                {account.email ? (
                  <div className="profile-email">{account.email}</div>
                ) : null}
                <div className="profile-tags">
                  {account.joinedLabel ? (
                    <span className="profile-tag">
                      <CalendarLtr24Regular /> {account.joinedLabel}
                    </span>
                  ) : null}
                  {account.userId ? <span className="profile-tag">ID: {account.userId}</span> : null}
                </div>
              </div>
            </div>
            <div className="profile-actions">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={loading}
                onClick={() => setReloadTick((n) => n + 1)}
              >
                {loading ? <Spinner size="extra-tiny" /> : <ArrowClockwise24Regular />}
                刷新
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm profile-logout"
                disabled={loggingOut}
                onClick={() => setLogoutConfirmOpen(true)}
              >
                {loggingOut ? <Spinner size="extra-tiny" /> : null}
                退出登录
              </button>
            </div>
          </section>

          <div className="profile-stats">
            <div className="profile-stat">
              <span className="profile-stat-value">
                {(account.subscriberCount ?? 0).toLocaleString("zh-CN")}
              </span>
              <span className="profile-stat-label">订阅者</span>
            </div>
            <div className="profile-stat">
              <span className="profile-stat-value">
                {(account.videoCount ?? 0).toLocaleString("zh-CN")}
              </span>
              <span className="profile-stat-label">
                <Video24Regular /> 视频
              </span>
            </div>
          </div>

          <section className="settings-card profile-details">
            <div className="settings-card-head">
              <span className="settings-card-icon">
                <Person24Regular />
              </span>
              <div>
                <h2 className="settings-card-title">账号资料</h2>
                <p className="settings-card-desc">这些信息同步自 Hanime1 站点，在客户端内不可修改。</p>
              </div>
            </div>
            <dl className="about-list">
              <div className="about-row">
                <dt>用户名</dt>
                <dd>{account.username || "—"}</dd>
              </div>
              <div className="about-row">
                <dt>邮箱</dt>
                <dd>
                  {account.email || "—"}
                  {account.email ? (
                    <span className="profile-inline-note">
                      {account.emailEditable ? "（可在站点上修改）" : "（不可修改）"}
                    </span>
                  ) : null}
                </dd>
              </div>
              <div className="about-row">
                <dt>用户 ID</dt>
                <dd>{account.userId || "—"}</dd>
              </div>
              {account.joinedLabel ? (
                <div className="about-row">
                  <dt>加入时间</dt>
                  <dd>{account.joinedLabel}</dd>
                </div>
              ) : null}
            </dl>
          </section>

          {error ? (
            <p className="settings-warning">
              刷新账号信息失败：{error}
            </p>
          ) : null}
        </>
      )}

      <Dialog
        open={logoutConfirmOpen}
        onOpenChange={(_, data) => {
          if (!data.open && !loggingOut) setLogoutConfirmOpen(false);
        }}
      >
        <DialogSurface className="login-dialog">
          <DialogBody>
            <DialogTitle>退出登录</DialogTitle>
            <DialogContent>
              <div className="login-form">
                <p className="login-lead">将清除站点登录状态（保留 Cloudflare 验证）。</p>
                <p className="login-note">同时会关闭已打开的登录/验证窗口。</p>
              </div>
            </DialogContent>
            <DialogActions>
              <Button
                appearance="secondary"
                disabled={loggingOut}
                onClick={() => setLogoutConfirmOpen(false)}
              >
                取消
              </Button>
              <Button
                appearance="primary"
                disabled={loggingOut}
                icon={loggingOut ? <Spinner size="extra-tiny" /> : undefined}
                onClick={() => void logout()}
              >
                退出登录
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </div>
  );
}
