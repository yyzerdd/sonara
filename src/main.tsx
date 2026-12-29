import { isDesktopApp } from "./platform";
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

if (isTauri()) startSystemControls();
if (isDesktopApp) startDiscord();
watchForUpdates();

// A test build that finds its own way around. See tour.ts.
if (import.meta.env.MODE === "tour") void import("./tour");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
