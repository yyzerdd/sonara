import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Backend, News } from "./streaming";

/** Playback in the desktop app, by src-tauri/src/audio. */
export function nativeBackend(): Backend {
  let line: Promise<unknown> = Promise.resolve();
  return {
    // One at a time, so commands arrive in the order they were given.
    send({ name, ...args }) {
      line = line.then(() => invoke(name, args)).catch(console.error);
    },
    onNews(listener) {
      void listen<News>("audio", ({ payload }) => listener(payload));
    },
  };
}
