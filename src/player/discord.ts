import { invoke } from "@tauri-apps/api/core";
import { useSession } from "../server/session";
import { useSettings } from "../settings";
import { usePlayer } from "./store";

/** Tells Discord what's playing, while the user has that switched on. Desktop only. */
export function startDiscord() {
  let shown = "";
  const tell = (seeked: boolean) => {
    const { current, playing, positionMs } = usePlayer.getState();
    // The demo library's songs don't exist and make no sound.
    const real = useSession.getState().server !== null;
    const show = useSettings.getState().discord && real && playing ? current : null;
    const now = show ? show.id : "";
    if (now === shown && !(show && seeked)) return;
    shown = now;
    const song = show && {
      title: show.title, artist: show.artistName, album: show.albumTitle,
      positionMs: Math.round(positionMs), durationMs: show.durationMs,
    };
    void invoke("discord_show", { song }).catch(console.error);
  };
  usePlayer.subscribe((now, before) => {
    // Also true when a song starts over, which Discord needs to hear about.
    const seeked = Math.abs(now.positionMs - before.positionMs) > 1500;
    if (seeked || now.current !== before.current || now.playing !== before.playing) tell(seeked);
  });
  useSettings.subscribe(() => tell(false));
}
