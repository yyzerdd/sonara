import { Pause, Play, Shuffle } from "lucide-react";
import { describe, open, playCollection, shuffleCollection, useIsPlaying, useIsShuffled } from "../collections";
import type { CollectionSummary } from "../media/types";
import { Cover } from "./Cover";

export function PlayButton({ item, className = "" }: { item: CollectionSummary; className?: string }) {
  const playing = useIsPlaying(item);
  return (
    <button className={`play ${className} ${playing ? "is-playing" : ""}`} aria-label={`${playing ? "Pause" : "Play"} ${item.title}`}
      onClick={() => void playCollection(item)}>
      {playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" className="nudge" />}
    </button>
  );
}

export function ShuffleButton({ item }: { item: CollectionSummary }) {
  const on = useIsShuffled(item);
  return (
    <button className={`icon-button shuffle ${on ? "on" : ""}`} aria-label={`Shuffle ${item.title}`} title="Shuffle" aria-pressed={on}
      onClick={() => void shuffleCollection(item)}><Shuffle size={21} /></button>
  );
}

export function Card({ item }: { item: CollectionSummary }) {
  return (
    <div className="card">
      <button className="card-main" onClick={() => open(item)}>
        <Cover artwork={item.artwork} round={item.type === "artist"} size={400} />
        <span className="name">{item.title}</span>
        <span className="sub">{describe(item)}</span>
      </button>
      <PlayButton item={item} className="card-play" />
    </div>
  );
}

/** Wide, short tile used at the top of Home. */
export function Tile({ item }: { item: CollectionSummary }) {
  return (
    <div className="tile">
      <button className="tile-main" onClick={() => open(item)}>
        <Cover artwork={item.artwork} size={120} />
        <span className="name">{item.title}</span>
      </button>
      <PlayButton item={item} className="tile-play" />
    </div>
  );
}
