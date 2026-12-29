import {
  ChevronDown, ListMusic, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Volume1, Volume2, VolumeX,
} from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { clock } from "../format";
import { isMobileApp } from "../platform";
import { useNav } from "../nav";
import { usePlayer } from "../player/store";
import { hash } from "../random";
import { Contours } from "./Contours";
import { Cover } from "./Cover";
import { LikeButton } from "./LikeButton";
import { usePhone } from "./Phone";
import { Slider } from "./Slider";

/** Trouble with playback, shown above the bar for a few seconds. */
function Notice() {
  const notice = usePlayer((s) => s.notice);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => usePlayer.setState({ notice: null }), 8000);
    return () => clearTimeout(timer);
  }, [notice]);
  return createPortal(<p className="toast" role="status">{notice}</p>, document.body);
}

export function PlayerBar({ queueOpen, onToggleQueue }: { queueOpen: boolean; onToggleQueue(): void }) {
  const p = usePlayer();
  const phone = usePhone();
  const route = useNav((s) => s.route);
  // On a phone the bar shows the basics, and opens to fill the screen.
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [route, phone, queueOpen]);
  const small = phone && !open;
  const go = useNav((s) => s.go);
  const track = p.current;
  const duration = track?.durationMs ?? 0;
  const VolumeIcon = p.muted || p.volume === 0 ? VolumeX : p.volume < 0.5 ? Volume1 : Volume2;
  const repeatLabel = { off: "Repeat is off", all: "Repeating all", one: "Repeating this song" }[p.repeat];

  return (
    <footer className={`player ${open ? "player-open" : ""}`} aria-label="Player">
      {open && <button className="icon-button player-close" aria-label="Close player" onClick={() => setOpen(false)}><ChevronDown size={26} /></button>}
      {/* Each album has its own terrain, and playing the song lights it up. */}
      <Contours seed={hash(track?.albumId ?? "sonara")} feature={210} progress={duration ? p.positionMs / duration : 0} />
      <Notice />
      <div className="now">
        {track ? (
          <>
            <button className="now-cover" aria-label={small ? "Open player" : `Open ${track.albumTitle}`} onClick={() => (small ? setOpen(true) : go({ name: "album", id: track.albumId }))}>
              <Cover artwork={track.artwork} size={open ? 800 : 120} />
            </button>
            <div className="now-text">
              <button className="link name" onClick={() => (small ? setOpen(true) : go({ name: "album", id: track.albumId }))}>{track.title}</button>
              <button className="link sub" onClick={() => (small ? setOpen(true) : go({ name: "artist", id: track.artistId }))}>{track.artistName}</button>
            </div>
            <LikeButton track={track} />
          </>
        ) : (
          <p className="sub">Pick something to play</p>
        )}
      </div>

      <div className="transport">
        <div className="buttons">
          <button className={`icon-button ${p.shuffle ? "on" : ""}`} aria-label="Shuffle" aria-pressed={p.shuffle} onClick={p.toggleShuffle}><Shuffle size={17} /></button>
          <button className="icon-button" aria-label="Previous" disabled={!track} onClick={p.previous}><SkipBack size={20} fill="currentColor" /></button>
          <button className={`play ${p.waiting ? "waiting" : ""}`} aria-label={p.playing ? "Pause" : "Play"} disabled={!track} onClick={p.toggle}>
            {p.playing ? <Pause size={19} fill="currentColor" /> : <Play size={19} fill="currentColor" className="nudge" />}
          </button>
          <button className="icon-button" aria-label="Next" disabled={!track} onClick={p.next}><SkipForward size={20} fill="currentColor" /></button>
          <button className={`icon-button ${p.repeat !== "off" ? "on" : ""}`} aria-label={repeatLabel} title={repeatLabel} onClick={p.cycleRepeat}>
            {p.repeat === "one" ? <Repeat1 size={17} /> : <Repeat size={17} />}
          </button>
        </div>
        <div className="seek">
          <time>{clock(p.positionMs)}</time>
          <Slider label="Position" value={Math.min(p.positionMs, duration)} max={duration || 1} step={1000}
            disabled={!track} valueText={`${clock(p.positionMs)} of ${clock(duration)}`} onCommit={p.seek} />
          <time>{clock(duration)}</time>
        </div>
      </div>

      <div className="extras">
        <button className={`icon-button ${queueOpen ? "on" : ""}`} aria-label="Queue" aria-pressed={queueOpen} onClick={onToggleQueue}><ListMusic size={18} /></button>
        {!isMobileApp && <><button className="icon-button" aria-label={p.muted ? "Unmute" : "Mute"} onClick={p.toggleMute}><VolumeIcon size={18} /></button>
        <div className="volume">
          <Slider label="Volume" value={p.muted ? 0 : p.volume} max={1} step={0.01} onInput={p.setVolume}
            valueText={`${Math.round((p.muted ? 0 : p.volume) * 100)}%`} />
        </div></>}
      </div>
    </footer>
  );
}
