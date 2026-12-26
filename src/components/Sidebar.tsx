import type { ReactNode } from "react";
import { Link, NavLink } from "react-router-dom";
import {
  Bookmark24Regular,
  Heart24Regular,
  History24Regular,
  Home24Regular,
  List24Regular,
  Person24Regular,
  Search24Regular,
  Settings24Regular,
} from "@fluentui/react-icons";
import { useApp } from "../state";
import { Avatar } from "./ui";

interface NavEntry {
  to: string;
  label: string;
  icon: ReactNode;
  end?: boolean;
}

const DISCOVER: NavEntry[] = [
  { to: "/", label: "首页", icon: <Home24Regular />, end: true },
  { to: "/search", label: "分类搜索", icon: <Search24Regular /> },
];

const MINE: NavEntry[] = [
  { to: "/favorites", label: "我的收藏", icon: <Heart24Regular /> },
  { to: "/watch-later", label: "稍后观看", icon: <Bookmark24Regular /> },
  { to: "/playlists", label: "播放列表", icon: <List24Regular /> },
  { to: "/history", label: "观看记录", icon: <History24Regular /> },
];

function NavGroup({ label, entries }: { label: string; entries: NavEntry[] }) {
  return (
    <div className="nav-group">
      <div className="nav-label">{label}</div>
      {entries.map((entry) => (
        <NavLink
          key={entry.to}
          to={entry.to}
          end={entry.end}
          className={({ isActive }) => `nav-item${isActive ? " is-active" : ""}`}
        >
          <span className="nav-item-icon">{entry.icon}</span>
          <span className="nav-item-label">{entry.label}</span>
        </NavLink>
      ))}
    </div>
  );
}

export function Sidebar() {
  const { session, setLoginDialogOpen } = useApp();

  return (
    <aside className="sidebar">
      <nav className="sidebar-nav" aria-label="主导航">
        <NavGroup label="发现" entries={DISCOVER} />
        <NavGroup label="我的" entries={MINE} />
        <NavGroup
          label="系统"
          entries={[{ to: "/settings", label: "设置", icon: <Settings24Regular /> }]}
        />
      </nav>

      <div className="sidebar-footer">
        {session.loggedIn ? (
          <Link to="/account" className="sidebar-account" title="查看账号">
            <Avatar url={session.avatarUrl} name={session.username} size={38} />
            <div className="sidebar-account-info">
              <div className="sidebar-account-name">{session.username ?? "我的账号"}</div>
              <div className="sidebar-account-sub">已登录 · 查看账号</div>
            </div>
          </Link>
        ) : (
          <div className="sidebar-guest">
            <div className="sidebar-guest-title">登录后同步你的数据</div>
            <div className="sidebar-guest-desc">收藏、稍后观看、播放列表与在线观看记录</div>
            <button
              type="button"
              className="btn btn-primary btn-block"
              onClick={() => setLoginDialogOpen(true)}
            >
              <Person24Regular /> 登录 / 注册
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
