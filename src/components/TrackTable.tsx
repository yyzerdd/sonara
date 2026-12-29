import { Clock, EllipsisVertical, Pause, Play } from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";
import { clock } from "../format";
import type { Track } from "../media/types";
import { useNav } from "../nav";
import { usePlayer, type Source } from "../player/store";
import { downloadSong, keptWith, removeSong, useDownloads } from "../offline/downloads";
import { useSession } from "../server/session";
import { Cover } from "./Cover";
import { DownloadMark } from "./DownloadButton";
import { LikeButton } from "./LikeButton";

interface Props {
  tracks: Track[];
  source: Source;
  /** Albums number their songs and skip the cover and album columns. */
  album?: boolean;
}

const STEP = 150;
/** No mouse, so a tap plays and nothing waits for a hover. */
const touch = window.matchMedia("(hover: none)");

interface MenuState { track: Track; x: number; y: number }

function TrackMenu({ menu, onClose }: { menu: MenuState; onClose(): void }) {
  const box = useRef<HTMLDivElement>(null);
  const go = useNav((s) => s.go);
  const { queueNext, queueLast } = usePlayer.getState();
  const { track } = menu;

  useEffect(() => {
    box.current?.querySelector("button")?.focus();
    const away = (e: Event) => !box.current?.contains(e.target as Node) && onClose();
    window.addEventListener("pointerdown", away);
    window.addEventListener("wheel", onClose, { passive: true });
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("pointerdown", away);
      window.removeEventListener("wheel", onClose);
      window.removeEventListener("resize", onClose);
    };
  }, []);

  const { allowed, singles, songs } = useDownloads.getState();
  const together = keptWith(track.id);
  const alone = singles.includes(track.id);
  const actions: [string, () => void, boolean?][] = [
    ["Play next", () => queueNext(track)],
    ["Add to queue", () => queueLast(track)],
    ["Download", () => downloadSong(track), !allowed || track.id in songs || useSession.getState().away],
    ["Remove download", () => removeSong(track.id), !alone || together !== null],
    // It stays for as long as that does, so that's where to remove it.
    [`Downloaded with “${together?.title}”`, () => together && go({ name: together.type, id: together.id }), !together],
    ["Go to album", () => go({ name: "album", id: track.albumId }), !track.albumId],
    ["Go to artist", () => go({ name: "artist", id: track.artistId }), !track.artistId],
  ];
  return (
    <div ref={box} className="menu" role="menu"
      style={{ left: Math.max(8, Math.min(menu.x, window.innerWidth - 240)), top: Math.min(menu.y, window.innerHeight - 210) }}
      onKeyDown={(e) => {
        const items = [...box.current!.querySelectorAll("button")];
        const at = items.indexOf(document.activeElement as HTMLButtonElement);
        if (e.key === "ArrowDown") items[(at + 1) % items.length].focus();
        if (e.key === "ArrowUp") items[(at - 1 + items.length) % items.length].focus();
        if (e.key === "Escape") onClose();
      }}>
      {actions.filter(([, , hide]) => !hide).map(([label, run]) => (
        <button key={label} role="menuitem" onClick={() => { run(); onClose(); }}>{label}</button>
      ))}
    </div>
  );
}

export function TrackTable({ tracks, source, album = false }: Props) {
  const go = useNav((s) => s.go);
  const currentId = usePlayer((s) => s.current?.id);
  const playing = usePlayer((s) => s.playing);
  const { playFrom, toggle } = usePlayer.getState();
  const [menu, setMenu] = useState<MenuState | null>(null);
  const discs = album && new Set(tracks.map((t) => t.discNumber)).size > 1;

  // Tied to the song rather than its row, so removing one leaves the others be.
  // A playlist can hold the same song twice, hence the count.
  const seen = new Map<string, number>();
  const keys = tracks.map(({ id }) => {
    const nth = (seen.get(id) ?? 0) + 1;
    seen.set(id, nth);
    return `${id} ${nth}`;
  });

  // Long lists are drawn a part at a time, as the end comes near.
  const [shown, setShown] = useState(STEP);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (shown >= tracks.length) return;
    const watch = new IntersectionObserver(
      ([entry]) => entry.isIntersecting && setShown((n) => n + STEP),
      { root: end.current!.closest(".scroll"), rootMargin: "1500px" },
    );
    watch.observe(end.current!);
    return () => watch.disconnect();
  }, [shown, tracks.length]);

  return (
    <>
      <table className={`tracks ${album ? "tracks-album" : ""}`}>
        <thead>
          <tr>
            <th className="num" scope="col">#</th>
            <th scope="col">Title</th>
            {!album && <th className="album-col" scope="col">Album</th>}
            <th className="like-col"><span className="hidden">Liked</span></th>
            <th className="time" scope="col"><Clock size={15} aria-label="Length" /></th>
            <th className="more-col"><span className="hidden">More</span></th>
          </tr>
        </thead>
        <tbody>
          {tracks.slice(0, shown).map((track, i) => {
            const active = track.id === currentId;
            const play = () => (active ? toggle() : playFrom(tracks, i, source));
            return (
              <Fragment key={keys[i]}>
              {discs && track.discNumber !== tracks[i - 1]?.discNumber && (
                <tr className="disc"><th colSpan={5} scope="rowgroup">Disc {track.discNumber}</th></tr>
              )}
              <tr className={`${active ? "active" : ""} ${menu?.track.id === track.id ? "menu-open" : ""}`}
                onDoubleClick={(e) => !touch.matches && !(e.target as HTMLElement).closest("button") && playFrom(tracks, i, source)}
                onClick={(e) => touch.matches && !(e.target as HTMLElement).closest("button") && play()}
                onContextMenu={(e) => { e.preventDefault(); setMenu({ track, x: e.clientX, y: e.clientY }); }}>
                <td className="num">
                  <span className="n">{active && playing ? <i className="bars"><b /><b /><b /></i> : album ? track.trackNumber || "" : i + 1}</span>
                  <button className="row-play" aria-label={`${active && playing ? "Pause" : "Play"} ${track.title}`} onClick={play}>
                    {active && playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
                  </button>
                </td>
                <td>
                  <div className="track-title">
                    {!album && <Cover artwork={track.artwork} />}
                    <div className="library-text">
                      <span className="name">{track.title}</span>
                      <span className="track-sub">
                        <DownloadMark id={track.id} />
                        <button className="link sub" disabled={!track.artistId} onClick={() => go({ name: "artist", id: track.artistId })}>{track.artistName}</button>
                      </span>
                    </div>
                  </div>
                </td>
                {!album && <td className="album-col"><button className="link sub" disabled={!track.albumId} onClick={() => go({ name: "album", id: track.albumId })}>{track.albumTitle}</button></td>}
                <td className="like-col"><LikeButton track={track} /></td>
                <td className="time">{clock(track.durationMs)}</td>
                <td className="more-col">
                  <button className="icon-button more" aria-label={`More for ${track.title}`} aria-haspopup="menu"
                    onClick={(e) => { const box = e.currentTarget.getBoundingClientRect(); setMenu({ track, x: box.right - 184, y: box.bottom }); }}>
                    <EllipsisVertical size={17} />
                  </button>
                </td>
              </tr>
              </Fragment>
            );
          })}
        </tbody>
      </table>
      <div ref={end} />
      {menu && <TrackMenu key={`${menu.x} ${menu.y}`} menu={menu} onClose={() => setMenu(null)} />}
    </>
  );
}
