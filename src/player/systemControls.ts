import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { provider } from "../media/provider";
import { usePlayer } from "./store";

type PlayerCommand = "play" | "pause" | "toggle" | "next" | "previous";

/**
 * Connects the player to the desktop: the tray menu, media keys, and the
 * system's now-playing panel. Browsers get web/mediaSession.ts instead.
 */
export function startSystemControls() {
  const player = usePlayer.getState;
  void listen<PlayerCommand>("player-command", ({ payload }) => {
    if (payload === "play" || payload === "pause") {
      if (player().playing !== (payload === "play")) player().toggle();
    } else {
      player()[payload]();
    }
  });
  const seek = (ms: number) => {
    const { current } = player();
    if (current) player().seek(Math.max(0, Math.min(ms, current.durationMs - 1000)));
  };
  void listen<number>("player-seek", ({ payload }) => seek(payload));
  void listen<number>("player-skip", ({ payload }) => seek(player().positionMs + payload));

  usePlayer.subscribe((now, before) => {
    if (now.current && now.current !== before.current) {
      const { title, artistName, albumTitle, durationMs, artwork } = now.current;
      const track = { title, artist: artistName, album: albumTitle, durationMs, cover: provider.artworkUrl(artwork, 512) };
      void invoke("media_track", { track }).catch(console.error);
    }
    const jumped = Math.abs(now.positionMs - before.positionMs) > 1500;
    if (now.playing !== before.playing || now.current !== before.current || jumped) {
      const state = now.playing ? "playing" : now.current ? "paused" : "stopped";
      void invoke("media_state", { state, positionMs: Math.round(now.positionMs) }).catch(console.error);
    }
  });
}
