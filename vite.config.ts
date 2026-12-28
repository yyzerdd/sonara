import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/**
 * What the website may do. Scripts only from the site itself, so nothing else
 * can read a visitor's sign-in. Connections go anywhere, since everyone's
 * server is at a different address. The desktop app has its own rules in
 * src-tauri/tauri.conf.json.
 */
const POLICY = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "connect-src 'self' https: http:",
  "img-src 'self' data: blob: https: http:",
  "media-src blob:",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const website: Plugin = {
  name: "website",
  transformIndexHtml: () => [
    { tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: POLICY }, injectTo: "head-prepend" },
    { tag: "meta", attrs: { name: "referrer", content: "no-referrer" }, injectTo: "head" },
    { tag: "meta", attrs: { name: "description", content: "A music player for your own Jellyfin server." }, injectTo: "head" },
    { tag: "meta", attrs: { name: "theme-color", content: "#1b1825" }, injectTo: "head" },
    { tag: "link", attrs: { rel: "manifest", href: "./manifest.webmanifest" }, injectTo: "head" },
    { tag: "link", attrs: { rel: "apple-touch-icon", href: "./icon-192.png" }, injectTo: "head" },
  ],
};

export default defineConfig(({ mode }) => ({
  plugins: [react(), ...(mode === "web" ? [website] : [])],
  clearScreen: false,
  // Relative, so the website works in any folder.
  base: mode === "web" ? "./" : "/",
  build: { outDir: mode === "web" ? "dist-web" : "dist" },
  worker: { format: "es" },
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**", "**/web-decoder/**"] },
  },
}));
