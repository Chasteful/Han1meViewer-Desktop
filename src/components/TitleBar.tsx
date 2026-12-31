import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  ArrowLeft24Regular,
  ArrowRight24Regular,
  DismissRegular,
  Search24Regular,
  SquareMultipleRegular,
  SquareRegular,
  SubtractRegular,
} from "@fluentui/react-icons";
import { IS_MACOS, MOD_KEY_LABEL, hasPrimaryModifier } from "../platform";

interface WindowLike {
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  close(): Promise<void>;
  isMaximized(): Promise<boolean>;
  onResized(handler: () => void): Promise<() => void>;
}

function getWindowHandle(): WindowLike | null {
  try {
    return getCurrentWindow() as unknown as WindowLike;
  } catch {
    return null;
  }
}

export function TitleBar() {
  const navigate = useNavigate();
  const location = useLocation();
  const navigationType = useNavigationType();
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  // In-memory history stack so 前进 / 后退 mirrors the in-app navigation. Browser history alone
  // cannot tell whether a forward entry exists after a POP, so we track keys ourselves.
  const stackRef = useRef<string[]>([location.key]);
  const indexRef = useRef(0);
  const [canBack, setCanBack] = useState(false);
  const [canForward, setCanForward] = useState(false);

  useEffect(() => {
    const stack = stackRef.current;
    const key = location.key;
    if (navigationType === "POP") {
      const found = stack.lastIndexOf(key);
      if (found >= 0) {
        indexRef.current = found;
      } else {
        stackRef.current = [key];
        indexRef.current = 0;
      }
    } else if (navigationType === "REPLACE") {
      stack[indexRef.current] = key;
    } else if (stack[indexRef.current] !== key) {
      stack.splice(indexRef.current + 1);
      stack.push(key);
      indexRef.current = stack.length - 1;
    }
    setCanBack(indexRef.current > 0);
    setCanForward(indexRef.current < stackRef.current.length - 1);
  }, [location.key, navigationType]);

  // Keep the title-bar search box in sync with the search page's `q` parameter.
  useEffect(() => {
    if (location.pathname === "/search") {
      setQuery(new URLSearchParams(location.search).get("q") ?? "");
    } else {
      setQuery("");
    }
  }, [location.pathname, location.search]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        hasPrimaryModifier(event) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === "k"
      ) {
        event.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const win = useMemo(getWindowHandle, []);
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    if (!win) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    const sync = () => {
      win
        .isMaximized()
        .then((value) => {
          if (!disposed) setMaximized(value);
        })
        .catch(() => undefined);
    };
    sync();
    win
      .onResized(sync)
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [win]);

  const submitSearch = () => {
    const keyword = query.trim();
    navigate(keyword ? `/search?q=${encodeURIComponent(keyword)}` : "/search");
  };

  return (
    <header className="titlebar">
      <div
        className="titlebar-brand"
        data-tauri-drag-region
        onDoubleClick={() => {
          // With the native macOS overlay title bar the system already handles double-click
          // on the drag region (zoom / minimise per user preference).
          if (!IS_MACOS) void win?.toggleMaximize();
        }}
      >
        <img className="brand-logo" src="/logo.png" alt="" draggable={false} />
        <span className="brand-name">Han1meViewer</span>
      </div>

      <div className="titlebar-nav">
        <button
          type="button"
          className="icon-button"
          aria-label="后退"
          title="后退"
          disabled={!canBack}
          onClick={() => navigate(-1)}
        >
          <ArrowLeft24Regular />
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label="前进"
          title="前进"
          disabled={!canForward}
          onClick={() => navigate(1)}
        >
          <ArrowRight24Regular />
        </button>
      </div>

      <form
        className="titlebar-search"
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          submitSearch();
        }}
      >
        <Search24Regular className="titlebar-search-icon" />
        <input
          ref={searchRef}
          className="titlebar-search-input"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索影片、标签、品牌…"
          aria-label="搜索"
          spellCheck={false}
          autoComplete="off"
        />
        <kbd className="search-kbd">{MOD_KEY_LABEL} K</kbd>
      </form>

      <div
        className="titlebar-spacer"
        data-tauri-drag-region
        onDoubleClick={() => {
          if (!IS_MACOS) void win?.toggleMaximize();
        }}
      />

      <div className="window-controls">
        <button
          type="button"
          className="window-btn"
          aria-label="最小化"
          title="最小化"
          onClick={() => void win?.minimize()}
        >
          <SubtractRegular />
        </button>
        <button
          type="button"
          className="window-btn"
          aria-label={maximized ? "还原" : "最大化"}
          title={maximized ? "还原" : "最大化"}
          onClick={() => void win?.toggleMaximize()}
        >
          {maximized ? <SquareMultipleRegular /> : <SquareRegular />}
        </button>
        <button
          type="button"
          className="window-btn window-btn-close"
          aria-label="关闭"
          title="关闭"
          onClick={() => void win?.close()}
        >
          <DismissRegular />
        </button>
      </div>
    </header>
  );
}
