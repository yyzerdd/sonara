import { ArrowDownToLine, CircleArrowDown, CircleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { count } from "../format";
import type { Album, Playlist } from "../media/types";
import { DOWNLOADS_ID } from "../media/types";
import { download, progressOf, removeDownload, songState, useDownloads } from "../offline/downloads";
import { useSession } from "../server/session";

export function Ring({ value }: { value: number }) {
  return (
    <svg className="ring" viewBox="0 0 34 34" aria-hidden="true">
      <circle className="ring-track" cx="17" cy="17" r="15" />
      <circle cx="17" cy="17" r="15" pathLength="1" strokeDasharray={`${Math.max(0.03, value)} 1`} />
    </svg>
  );
}

/** A button that asks once more before it removes anything. */
export function RemoveButton({ label, ask, className, onRemove, children }: {
  label: string; ask: string; className: string; onRemove(): void; children?: React.ReactNode;
}) {
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (!asking) return;
    const timer = setTimeout(() => setAsking(false), 5000);
    return () => clearTimeout(timer);
  }, [asking]);
  return (
    <button className={`${className} ${asking ? "asking" : ""}`} onBlur={() => setAsking(false)}
      onClick={() => { setAsking(!asking); if (asking) onRemove(); }}>
      {children}<span>{asking ? ask : label}</span>
    </button>
  );
}

/** For an album or playlist's header. */
export function DownloadButton({ item }: { item: Album | Playlist }) {
  const possible = useDownloads((s) => s.allowed);
  const away = useSession((s) => s.away);
  const progress = useDownloads((s) => JSON.stringify(progressOf(s, item)));
  if (item.id === DOWNLOADS_ID) return null;
  const state = JSON.parse(progress) as ReturnType<typeof progressOf>;
  if (!state) {
    if (!possible || away || !item.tracks.length) return null;
    return (
      <button className="download" onClick={() => download(item)}><ArrowDownToLine size={19} /><span>Download</span></button>
    );
  }
  const { done, failed, total, fraction } = state;
  const busy = done + failed < total;
  const remove = () => removeDownload(item);
  if (busy) {
    return (
      <RemoveButton className="download" label={`${away || !possible ? "Waiting" : "Downloading"}, ${done} of ${total}`} ask="Stop and remove?" onRemove={remove}>
        <Ring value={fraction} />
      </RemoveButton>
    );
  }
  return (
    <>
      <RemoveButton className="download done" label="Downloaded" ask={`Remove ${count(done, "song")}?`} onRemove={remove}>
        <CircleArrowDown size={20} />
      </RemoveButton>
      {failed > 0 && !away && (
        <button className="download" onClick={() => download(item)}><CircleAlert size={19} /><span>{count(failed, "song")} failed. Try again</span></button>
      )}
    </>
  );
}

/** Beside a song's artist: whether it's on this computer. */
export function DownloadMark({ id }: { id: string }) {
  const state = useDownloads((s) => songState(s, id));
  if (state === "none") return null;
  const label = { waiting: "Waiting to download", active: "Downloading", done: "Downloaded", failed: "Couldn't be downloaded" }[state];
  const Icon = state === "failed" ? CircleAlert : CircleArrowDown;
  return <Icon className={`mark mark-${state}`} size={14} aria-label={label} role="img" />;
}
