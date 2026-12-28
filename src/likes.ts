import { create } from "zustand";
import { provider } from "./media/provider";
import type { Track } from "./media/types";

interface Likes {
  /** Likes changed since the data was fetched, so every view agrees at once. */
  changed: Record<string, boolean>;
  /** Goes up when the server has saved a change. Lists of liked songs reload on it. */
  saved: number;
}

export const useLikes = create<Likes>(() => ({ changed: {}, saved: 0 }));

export const useLiked = (track: Track | null) =>
  useLikes((s) => (track ? (s.changed[track.id] ?? track.liked) : false));

export async function setLiked(track: Track, liked: boolean) {
  const mark = (value: boolean) =>
    useLikes.setState((s) => ({ changed: { ...s.changed, [track.id]: value } }));
  mark(liked);
  try {
    await provider.setLiked(track.id, liked);
    useLikes.setState((s) => ({ saved: s.saved + 1 }));
  } catch {
    mark(!liked);
  }
}
