import { openSongMenu } from "../platform";
import { X } from "lucide-react";
import type { Track } from "../media/types";
import { isPlayable, usePlayer } from "../player/store";
import { useSession } from "../server/session";
import { Cover } from "./Cover";

function Item({ track, onPlay, onRemove }: { track: Track; onPlay?(): void; onRemove?(): void }) {
  // Without a connection, only downloaded songs can play.
  useSession((s) => s.away);
  const can = !onPlay || isPlayable(track);
  return (
    <li className={`queue-item ${can ? "" : "unavailable"}`} title={can ? undefined : "Not downloaded"}>
      <button className="queue-main" onClick={onPlay} disabled={!onPlay || !can} aria-label={`Play ${track.title}`}>
        <Cover artwork={track.artwork} />
        <span className="library-text">
          <span className="name">{track.title}</span>
          <span className="sub">{track.artistName}</span>
        </span>
      </button>
      {onRemove && <button className="icon-button small" aria-label={`Remove ${track.title}`} onClick={onRemove}><X size={15} /></button>}
    </li>
  );
}

export function QueuePanel({ onClose }: { onClose(): void }) {
  const { current, queued, order, index, source, playQueued, playUpcoming, removeQueued } = usePlayer();
  const upcoming = order.slice(index + 1, index + 51);
  return (
    <aside className="queue" aria-label="Queue">
      <div className="queue-head">
        <h2>Queue</h2>
        <button className="icon-button" aria-label="Close queue" onClick={onClose}><X size={18} /></button>
      </div>
      <div className="scroll">
        {!current && <p className="note">Nothing playing yet. To add a song here, {openSongMenu}.</p>}
        {current && <><h3>Now playing</h3><ul className="queue-now"><Item track={current} /></ul></>}
        {queued.length > 0 && (
          <><h3>Added by you</h3><ul>{queued.map((t, i) => (
            <Item key={`${t.id} ${i}`} track={t} onPlay={() => playQueued(i)} onRemove={() => removeQueued(i)} />
          ))}</ul></>
        )}
        {upcoming.length > 0 && (
          <><h3>{source ? `Next from ${source.title}` : "Next"}</h3><ul>{upcoming.map((t, i) => (
            <Item key={`${t.id} ${i}`} track={t} onPlay={() => playUpcoming(i + 1)} />
          ))}</ul></>
        )}
      </div>
    </aside>
  );
}
