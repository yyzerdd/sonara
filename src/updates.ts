import { isTauri } from "@tauri-apps/api/core";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { create } from "zustand";
import { usePlayer } from "./player/store";

interface UpdateState {
  /** Set when a newer version is ready to download. */
  version: string | null;
  /** 0 to 1 while downloading. */
  progress: number | null;
}

export const useUpdate = create<UpdateState>(() => ({ version: null, progress: null }));

const EVERY = 2 * 60 * 60 * 1000;

let update: Update | null = null;

async function look() {
  if (useUpdate.getState().progress !== null) return;
  try {
    const found = await check();
    if (!found) return;
    update = found;
    useUpdate.setState({ version: found.version });
  } catch (error) {
    // Offline, most likely. There's always the next check.
    console.warn("Update check failed", error);
  }
}

/** Looks for a new version now and every couple of hours. Windows only: Linux has packages. */
export function watchForUpdates() {
  if (!isTauri() || !navigator.userAgent.includes("Windows")) return;
  void look();
  setInterval(() => void look(), EVERY);
}

/** Downloads the update. The installer then closes Sonara and opens it again. */
export async function installUpdate() {
  if (!update || useUpdate.getState().progress !== null) return;
  useUpdate.setState({ progress: 0 });
  let total = 0;
  let done = 0;
  try {
    await update.downloadAndInstall((event) => {
      if (event.event === "Started") total = event.data.contentLength ?? 0;
      if (event.event === "Progress") {
        done += event.data.chunkLength;
        useUpdate.setState({ progress: total ? Math.min(1, done / total) : 0 });
      }
    });
  } catch (error) {
    console.error(error);
    useUpdate.setState({ progress: null });
    usePlayer.setState({ notice: "The update didn't install. Check your connection and try again." });
  }
}
