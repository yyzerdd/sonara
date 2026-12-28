import "@fontsource-variable/archivo/wdth.css";
import "./styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { isTauri } from "@tauri-apps/api/core";
import { App } from "./App";
import { startDiscord } from "./player/discord";
import { startSystemControls } from "./player/systemControls";
import { watchForUpdates } from "./updates";

// The webview's own right-click menu (Reload, Inspect) doesn't belong in the app.
if (import.meta.env.PROD && isTauri()) window.addEventListener("contextmenu", (e) => e.preventDefault());

if (isTauri()) {
  startSystemControls();
  startDiscord();
}
watchForUpdates();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
