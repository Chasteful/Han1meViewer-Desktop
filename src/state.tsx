import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  api,
  DEFAULT_SETTINGS,
  errorMessage,
  type SearchOptions,
  type SessionInfo,
  type Settings,
} from "./api";

export type ToastIntent = "info" | "success" | "error";

export interface ToastItem {
  id: number;
  message: string;
  intent: ToastIntent;
}

interface AppContextValue {
  settings: Settings;
  session: SessionInfo;
  options: SearchOptions | null;
  booted: boolean;
  bootError: string | null;
  toasts: ToastItem[];
  loginDialogOpen: boolean;
  setLoginDialogOpen: (open: boolean) => void;
  setSession: (session: SessionInfo) => void;
  updateSettings: (settings: Settings) => void;
  showToast: (message: string, intent?: ToastIntent) => void;
  dismissToast: (id: number) => void;
  retryBoot: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp 必须在 AppProvider 内使用");
  return ctx;
}

const EMPTY_SESSION: SessionInfo = { loggedIn: false };

export function AppProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [session, setSessionState] = useState<SessionInfo>(EMPTY_SESSION);
  const [options, setOptions] = useState<SearchOptions | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [loginDialogOpen, setLoginDialogOpen] = useState(false);
  const [booted, setBooted] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);
  const [bootAttempt, setBootAttempt] = useState(0);
  const toastSeq = useRef(0);
  const timers = useRef<number[]>([]);

  const dismissToast = useCallback((id: number) => {
    setToasts((list) => list.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (message: string, intent: ToastIntent = "info") => {
      const id = ++toastSeq.current;
      setToasts((list) => [...list.slice(-3), { id, message, intent }]);
      const timer = window.setTimeout(
        () => setToasts((list) => list.filter((t) => t.id !== id)),
        intent === "error" ? 5200 : 3200,
      );
      timers.current.push(timer);
    },
    [],
  );

  useEffect(() => {
    return () => {
      for (const timer of timers.current) window.clearTimeout(timer);
      timers.current = [];
    };
  }, []);

  // Boot: load settings, session and bundled search options in parallel.
  useEffect(() => {
    let cancelled = false;
    setBootError(null);
    Promise.all([api.getSettings(), api.getSession(), api.getSearchOptions()])
      .then(([loadedSettings, loadedSession, loadedOptions]) => {
        if (cancelled) return;
        setSettings(loadedSettings);
        setSessionState(loadedSession);
        setOptions(loadedOptions);
        setBooted(true);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setBootError(errorMessage(error));
        setBooted(true);
      });
    return () => {
      cancelled = true;
    };
  }, [bootAttempt]);

  // The Rust backend emits `session-changed` after login / logout.
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    listen<SessionInfo>("session-changed", (event) => {
      if (!disposed && event.payload) setSessionState(event.payload);
    })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {
        /* event bridge unavailable (e.g. plain vite preview) */
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const value = useMemo<AppContextValue>(
    () => ({
      settings,
      session,
      options,
      booted,
      bootError,
      toasts,
      loginDialogOpen,
      setLoginDialogOpen,
      setSession: setSessionState,
      updateSettings: setSettings,
      showToast,
      dismissToast,
      retryBoot: () => {
        setBooted(false);
        setBootAttempt((n) => n + 1);
      },
    }),
    [settings, session, options, booted, bootError, toasts, loginDialogOpen, showToast, dismissToast],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}
