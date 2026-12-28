import { provider } from "../../media/provider";
import { usePlayer } from "../store";

/**
 * Media keys, headphone buttons and the lock screen, in browsers. Browsers only
 * offer those to pages with a playing <audio> element, so a silent one plays
 * along. The music itself comes from the audio worklet.
 */
export function startMediaSession() {
  if (!("mediaSession" in navigator)) return;
  const { mediaSession } = navigator;
  const silence = new Audio(silentTrack());
  silence.loop = true;

  const player = usePlayer.getState;
  const handlers: Partial<Record<MediaSessionAction, MediaSessionActionHandler>> = {
    play: () => !player().playing && player().toggle(),
    pause: () => player().playing && player().toggle(),
    nexttrack: () => player().next(),
    previoustrack: () => player().previous(),
    seekto: ({ seekTime }) => seekTime !== undefined && player().seek(seekTime * 1000),
  };
  for (const [action, handler] of Object.entries(handlers)) {
    try {
      mediaSession.setActionHandler(action as MediaSessionAction, handler);
    } catch {
      // This browser doesn't know that button.
    }
  }

  usePlayer.subscribe((now, before) => {
    if (now.current !== before.current) {
      const track = now.current;
      const cover = track && provider.artworkUrl(track.artwork, 512);
      mediaSession.metadata = track && new MediaMetadata({
        title: track.title,
        artist: track.artistName,
        album: track.albumTitle,
        artwork: cover ? [{ src: cover, sizes: "512x512" }] : [],
      });
    }
    if (now.playing !== before.playing) {
      mediaSession.playbackState = now.playing ? "playing" : now.current ? "paused" : "none";
      if (now.playing) void silence.play().catch(() => {});
      else silence.pause();
    }
    if (now.current && (now.playing !== before.playing || Math.abs(now.positionMs - before.positionMs) > 1500 || now.current !== before.current)) {
      const duration = now.current.durationMs / 1000;
      if (duration > 0) mediaSession.setPositionState({ duration, position: Math.min(now.positionMs / 1000, duration), playbackRate: 1 });
    }
  });
}

/** Ten seconds of nothing. Browsers ignore anything much shorter. */
function silentTrack(): string {
  const rate = 8000;
  const bytes = rate * 10;
  const view = new DataView(new ArrayBuffer(44 + bytes));
  const text = (at: number, value: string) => [...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF"); view.setUint32(4, 36 + bytes, true); text(8, "WAVEfmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate, true); view.setUint16(32, 1, true); view.setUint16(34, 8, true);
  text(36, "data"); view.setUint32(40, bytes, true);
  new Uint8Array(view.buffer, 44).fill(128);
  return URL.createObjectURL(new Blob([view.buffer], { type: "audio/wav" }));
}
