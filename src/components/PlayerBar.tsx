import {
  ChevronDown, ListMusic, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Volume1, Volume2, VolumeX,
} from "lucide-react";
import { useEffect, useRef, useState, type TouchEvent } from "react";
import { createPortal } from "react-dom";
import { clock } from "../format";
import type { Track } from "../media/types";
import { isMobileApp } from "../platform";
import { useNav, type Route } from "../nav";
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

interface Props {
  queueOpen: boolean;
  onToggleQueue(): void;
}

function Transport() {
  const p = usePlayer();
  const track = p.current;
  const duration = track?.durationMs ?? 0;
  const repeatLabel = { off: "Repeat is off", all: "Repeating all", one: "Repeating this song" }[p.repeat];
  return (
    <div className="transport">
      <div className="buttons">
        <button className={`icon-button ${p.shuffle ? "on" : ""}`} aria-label="Shuffle" aria-pressed={p.shuffle} onClick={p.toggleShuffle}><Shuffle size={17} /></button>
        <button className="icon-button" aria-label="Previous" disabled={!track} onClick={p.previous}><SkipBack size={20} fill="currentColor" /></button>
        <PlayPause />
        <NextButton />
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
  );
}

function PlayPause() {
  const { current, playing, waiting, toggle } = usePlayer();
  return (
    <button className={`play ${waiting ? "waiting" : ""}`} aria-label={playing ? "Pause" : "Play"} disabled={!current} onClick={toggle}>
      {playing ? <Pause size={19} fill="currentColor" /> : <Play size={19} fill="currentColor" className="nudge" />}
    </button>
  );
}

function NextButton() {
  const { current, next } = usePlayer();
  return <button className="icon-button" aria-label="Next" disabled={!current} onClick={next}><SkipForward size={20} fill="currentColor" /></button>;
}

function Extras({ queueOpen, onToggleQueue }: Props) {
  const { muted, volume, setVolume, toggleMute } = usePlayer();
  const VolumeIcon = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2;
  return (
    <div className="extras">
      <button className={`icon-button ${queueOpen ? "on" : ""}`} aria-label="Queue" aria-pressed={queueOpen} onClick={onToggleQueue}><ListMusic size={18} /></button>
      {!isMobileApp && <><button className="icon-button" aria-label={muted ? "Unmute" : "Mute"} onClick={toggleMute}><VolumeIcon size={18} /></button>
      <div className="volume">
        <Slider label="Volume" value={muted ? 0 : volume} max={1} step={0.01} onInput={setVolume}
          valueText={`${Math.round((muted ? 0 : volume) * 100)}%`} />
      </div></>}
    </div>
  );
}

/** The song, with links to its album and artist. */
function Now({ track, size, onLeave }: { track: Track; size: number; onLeave?(): void }) {
  const go = useNav((s) => s.go);
  const visit = (route: Route) => {
    onLeave?.();
    go(route);
  };
  const album = () => visit({ name: "album", id: track.albumId });
  return (
    <div className="now">
      <button className="now-cover" aria-label={`Open ${track.albumTitle}`} onClick={album}><Cover artwork={track.artwork} size={size} /></button>
      <div className="now-text">
        <button className="link name" onClick={album}>{track.title}</button>
        <button className="link sub" onClick={() => visit({ name: "artist", id: track.artistId })}>{track.artistName}</button>
      </div>
      <LikeButton track={track} />
    </div>
  );
}

const Terrain = ({ track }: { track: Track | null }) => <Contours seed={hash(track?.albumId ?? "sonara")} feature={210} />;

export function PlayerBar(props: Props) {
  const track = usePlayer((s) => s.current);
  if (usePhone()) return <PhonePlayer {...props} />;
  return (
    <footer className="player" aria-label="Player">
      <Terrain track={track} />
      <Notice />
      {track ? <Now track={track} size={120} /> : <div className="now"><p className="sub">Pick something to play</p></div>}
      <Transport />
      <Extras {...props} />
    </footer>
  );
}

/** A slim bar on phones. Touching it anywhere brings up the whole player. */
function PhonePlayer(props: Props) {
  const track = usePlayer((s) => s.current);
  const played = usePlayer((s) => (s.current?.durationMs ? Math.min(1, s.positionMs / s.current.durationMs) : 0));
  const route = useNav((s) => s.route);
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [route, props.queueOpen]);
  const from = useRef(0);
  return (
    <footer className="player player-mini" aria-label="Player"
      onTouchStart={(e) => (from.current = e.touches[0].clientY)}
      onTouchEnd={(e) => track && from.current - e.changedTouches[0].clientY > 30 && setOpen(true)}>
      <Terrain track={track} />
      <Notice />
      {track && <button className="player-expand" aria-label={`Open player, ${track.title}`} onClick={() => setOpen(true)} />}
      <div className="now">
        {track ? (
          <>
            <span className="now-cover"><Cover artwork={track.artwork} size={120} /></span>
            <div className="now-text"><span className="name">{track.title}</span><span className="sub">{track.artistName}</span></div>
            <LikeButton track={track} />
          </>
        ) : (
          <p className="sub">Pick something to play</p>
        )}
      </div>
      <PlayPause />
      <NextButton />
      {track && <div className="player-progress"><i style={{ transform: `scaleX(${played})` }} /></div>}
      {track && createPortal(<FullPlayer {...props} track={track} open={open} onClose={() => setOpen(false)} />, document.body)}
    </footer>
  );
}

/**
 * The player as a screen of its own. It's always there, just below the edge, so
 * it comes up at once with its cover and terrain in place. Pull it down to close.
 */
function FullPlayer({ track, open, onClose, ...props }: Props & { track: Track; open: boolean; onClose(): void }) {
  const [pulled, setPulled] = useState<number | null>(null);
  const from = useRef<{ y: number; at: number } | null>(null);
  const end = (e: TouchEvent) => {
    if (!from.current) return;
    const far = e.changedTouches[0].clientY - from.current.y;
    const quick = far > 40 && far / (e.timeStamp - from.current.at) > 0.5;
    from.current = null;
    setPulled(null);
    if (far > 160 || quick) onClose();
  };
  return (
    <section className={`player player-open ${open ? "is-open" : ""} ${pulled !== null ? "is-dragged" : ""}`} aria-label="Now playing" inert={!open}
      style={pulled ? { transform: `translateY(${pulled}px)` } : undefined}
      onTouchStart={(e) => {
        // The position slider moves sideways under the same finger.
        if (!(e.target instanceof HTMLInputElement)) from.current = { y: e.touches[0].clientY, at: e.timeStamp };
      }}
      onTouchMove={(e) => from.current && setPulled(Math.max(0, e.touches[0].clientY - from.current.y))}
      onTouchEnd={end} onTouchCancel={end}>
      <button className="icon-button player-close" aria-label="Close player" onClick={onClose}><ChevronDown size={26} /></button>
      <Terrain track={track} />
      <Now track={track} size={800} onLeave={onClose} />
      <Transport />
      <Extras {...props} onToggleQueue={() => { onClose(); props.onToggleQueue(); }} />
    </section>
  );
}
