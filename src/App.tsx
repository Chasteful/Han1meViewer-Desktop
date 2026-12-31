import { useEffect, useState } from "react";
import { HashRouter, Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom";
import {
  FluentProvider,
  Spinner,
  createDarkTheme,
  createLightTheme,
  type BrandVariants,
} from "@fluentui/react-components";
import { AppProvider, useApp } from "./state";
import { TitleBar } from "./components/TitleBar";
import { Sidebar } from "./components/Sidebar";
import { LoginDialog } from "./components/LoginDialog";
import { Toasts } from "./components/Toasts";
import HomePage from "./routes/HomePage";
import SearchPage from "./routes/SearchPage";
import VideoPage from "./routes/VideoPage";
import MyListPage from "./routes/MyListPage";
import PlaylistsPage from "./routes/PlaylistsPage";
import PlaylistDetailPage from "./routes/PlaylistDetailPage";
import HistoryPage from "./routes/HistoryPage";
import SettingsPage from "./routes/SettingsPage";
import AccountPage from "./routes/AccountPage";
import UserPage from "./routes/UserPage";

const THEME_MEDIA = "(prefers-color-scheme: dark)";

/**
 * Brand ramp for Fluent UI components (dialogs, buttons, spinners).
 * It mirrors the pink → violet accent used by the custom stylesheet so that
 * Fluent controls never fall back to the default blue.
 */
const brand: BrandVariants = {
  10: "#2a0a1c",
  20: "#3f0c2b",
  30: "#591035",
  40: "#7a1344",
  50: "#9a1a55",
  60: "#ba2166",
  70: "#d42a77",
  80: "#e2327c",
  90: "#ec4c8c",
  100: "#f2679c",
  110: "#f682ad",
  120: "#f99cc0",
  130: "#fbb6d2",
  140: "#fcd0e2",
  150: "#fee8f0",
  160: "#fff5f9",
};

const FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", system-ui, sans-serif';

const hanimeLightTheme = { ...createLightTheme(brand), fontFamilyBase: FONT_FAMILY };
const hanimeDarkTheme = { ...createDarkTheme(brand), fontFamilyBase: FONT_FAMILY };

function ThemedShell() {
  const { settings, booted, bootError, retryBoot } = useApp();
  const location = useLocation();
  const [systemDark, setSystemDark] = useState<boolean>(() => {
    try {
      return window.matchMedia(THEME_MEDIA).matches;
    } catch {
      return true;
    }
  });

  useEffect(() => {
    let media: MediaQueryList;
    try {
      media = window.matchMedia(THEME_MEDIA);
    } catch {
      return;
    }
    const handler = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    media.addEventListener("change", handler);
    return () => media.removeEventListener("change", handler);
  }, []);

  const dark = settings.theme === "dark" || (settings.theme !== "light" && systemDark);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = dark ? "dark" : "light";
    root.style.colorScheme = dark ? "dark" : "light";
  }, [dark]);

  // Reset the main scroll container when navigating to a different page.
  useEffect(() => {
    const el = document.getElementById("app-content");
    if (el) el.scrollTop = 0;
  }, [location.pathname]);

  if (!booted) {
    return (
      <div className="boot-screen">
        <img className="boot-logo" src="/logo.png" alt="" />
        <div className="boot-title">Han1meViewer</div>
        <div className="boot-loading">
          <Spinner size="extra-small" /> 正在启动…
        </div>
      </div>
    );
  }

  if (bootError) {
    return (
      <div className="boot-screen">
        <img className="boot-logo" src="/logo.png" alt="" />
        <div className="boot-title">启动失败</div>
        <p className="boot-error">{bootError}</p>
        <button type="button" className="btn btn-primary" onClick={retryBoot}>
          重试
        </button>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <TitleBar />
      <div className="app-body">
        <Sidebar />
        <main className="app-content" id="app-content">
          <Outlet />
        </main>
      </div>
      <Toasts />
      <LoginDialog />
    </div>
  );
}

function ThemedApp() {
  const { settings } = useApp();
  const [systemDark, setSystemDark] = useState<boolean>(() => {
    try {
      return window.matchMedia(THEME_MEDIA).matches;
    } catch {
      return true;
    }
  });
  useEffect(() => {
    let media: MediaQueryList;
    try {
      media = window.matchMedia(THEME_MEDIA);
    } catch {
      return;
    }
    const handler = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    media.addEventListener("change", handler);
    return () => media.removeEventListener("change", handler);
  }, []);
  useEffect(() => {
    if (settings.disableBlur) {
      document.documentElement.dataset.disableBlur = "true";
    } else {
      delete document.documentElement.dataset.disableBlur;
    }
  }, [settings.disableBlur]);
  const dark = settings.theme === "dark" || (settings.theme !== "light" && systemDark);
  return (
    <FluentProvider theme={dark ? hanimeDarkTheme : hanimeLightTheme} style={{ height: "100%" }}>
      <HashRouter>
        <Routes>
          <Route element={<ThemedShell />}>
            <Route path="/" element={<HomePage />} />
            <Route path="/search" element={<SearchPage />} />
            <Route path="/video/:code" element={<VideoPage />} />
            <Route path="/favorites" element={<MyListPage kind="likes" />} />
            <Route path="/watch-later" element={<MyListPage kind="saves" />} />
            <Route path="/playlists" element={<PlaylistsPage />} />
            <Route path="/playlists/:code" element={<PlaylistDetailPage />} />
            <Route path="/history" element={<HistoryPage />} />
            <Route path="/user/:id" element={<UserPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/account" element={<AccountPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </HashRouter>
    </FluentProvider>
  );
}

export default function App() {
  return (
    <AppProvider>
      <ThemedApp />
    </AppProvider>
  );
}
