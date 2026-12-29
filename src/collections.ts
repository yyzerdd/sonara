import { count } from "./format";
import { provider } from "./media/provider";
import type { CollectionSummary, Track } from "./media/types";
import { useNav } from "./nav";
import { usePlayer } from "./player/store";

/** Albums, artists and playlists seen lately, to show something of them at once. */
const seen = new Map<string, CollectionSummary>();

export const known = (id: string) => seen.get(id);

/** Goes to an item's page. */
export function open(item: CollectionSummary) {
  seen.set(item.id, item);
  useNav.getState().go({ name: item.type, id: item.id });
}

export const collectionKey = (item: { type: string; id: string }) => `${item.type}:${item.id}`;

async function tracksOf(item: CollectionSummary): Promise<Track[]> {
  if (item.type === "album") return (await provider.getAlbum(item.id)).tracks;
  if (item.type === "playlist") return (await provider.getPlaylist(item.id)).tracks;
  return (await provider.getArtist(item.id)).topTracks;
}

/** Plays an album, playlist or artist, or pauses it if it's already on. */
export async function playCollection(item: CollectionSummary) {
  const player = usePlayer.getState();
  const key = collectionKey(item);
  if (player.source?.key === key && player.current) return player.toggle();
  player.playFrom(await tracksOf(item), null, { key, title: item.title });
}

export const useIsPlaying = (item: { type: string; id: string }) =>
  usePlayer((s) => s.playing && s.source?.key === collectionKey(item));

export function describe(item: CollectionSummary): string {
  if (item.type === "album") return item.artistName;
  if (item.type === "artist") return "Artist";
  return item.description || (item.trackCount === undefined ? "Playlist" : count(item.trackCount, "song"));
}
