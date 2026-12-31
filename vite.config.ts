import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { materialSymbols } from "./build/vite-plugin-material-symbols.ts";

const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), materialSymbols()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    // WKWebView on macOS is Safari-based, so compile for a Safari baseline instead of only
    // Chromium. Modern WebView2 (Chromium) supports everything Safari 14 does.
    target: ["safari14"],
    chunkSizeWarningLimit: 2000,
  },
});
