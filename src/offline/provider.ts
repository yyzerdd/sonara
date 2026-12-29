import type { MediaProvider } from "../media/provider";
import { DOWNLOADS_ID, LIKED_ID } from "../media/types";
import type { AlbumSummary, ArtistSummary, CollectionSummary, Playlist, PlaylistSummary, Track } from "../media/types";
import { NetworkError } from "../server/transport";
import { downloadedSongs, downloadsEntry, localCover, noteLiked, notePlay, useDownloads } from "./downloads";

const text = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });
const byTitle = (a: { title: string }, b: { title: string }) => text(a.title, b.title);
const byPlace = (a: Track, b: Track) => a.discNumber - b.discNumber || a.trackNumber - b.trackNumber || byTitle(a, b);

const NOT_HERE = "It isn't downloaded. You'll see it again when your server is back.";

function downloadsPlaylist(): Playlist {
  const tracks = downloadedSongs().sort((a, b) => text(a.artistName, b.artistName) || text(a.albumTitle, b.albumTitle) || byPlace(a, b));
  return { ...downloadsEntry(tracks.length), tracks };
}

/** Albums that have at least one song here. */
function albums(): AlbumSummary[] {
  const { kept } = useDownloads.getState();
  const found = new Map<string, AlbumSummary>();
  for (const t of downloadedSongs()) {
    if (!t.albumId || found.has(t.albumId)) continue;
    const known = kept[`album:${t.albumId}`];
    found.set(t.albumId, known?.type === "album" ? known : {
      type: "album", id: t.albumId, title: t.albumTitle || "Untitled album",
      artistId: t.artistId, artistName: t.artistName, year: 0, artwork: t.artwork,
    });
  }
  return [...found.values()].sort(byTitle);
}

function artists(): ArtistSummary[] {
  const found = new Map<string, ArtistSummary>();
  for (const { artistId, artistName } of [...albums(), ...downloadedSongs()]) {
    if (artistId && !found.has(artistId)) {
      found.set(artistId, { type: "artist", id: artistId, title: artistName, artwork: { kind: "remote", id: artistId } });
    }
  }
  return [...found.values()].sort(byTitle);
}

function playlist(id: string): Playlist | null {
  if (id === DOWNLOADS_ID) return downloadsPlaylist();
  if (id === LIKED_ID) {
    const tracks = downloadedSongs().filter((t) => t.liked).sort(byTitle);
    return {
      type: "playlist", id, title: "Liked songs", description: "The ones you've downloaded.",
      trackCount: tracks.length, artwork: { kind: "liked" }, tracks,
    };
  }
  const kept = useDownloads.getState().kept[`playlist:${id}`];
  if (kept?.type !== "playlist") return null;
  const here = new Map(downloadedSongs().map((t) => [t.id, t]));
  const tracks = kept.trackIds.flatMap((other) => here.get(other) ?? []);
  return { ...kept, trackCount: tracks.length, tracks };
}

function playlists(): PlaylistSummary[] {
  const own = Object.values(useDownloads.getState().kept)
    .filter((item) => item.type === "playlist" && item.id !== LIKED_ID)
    .sort(byTitle);
  return [LIKED_ID, ...own.map((item) => item.id)].flatMap((id) => {
    const found = playlist(id);
    return found && (found.tracks.length || id !== LIKED_ID) ? [found] : [];
  });
}

const plain = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** The library as it is on this computer, for when the server can't be reached. */
export const offlineProvider = (serverName: string): MediaProvider => ({
  serverName,
  async getHome() {
    const lists = playlists();
    const records = albums();
    const jumpBackIn: CollectionSummary[] = [downloadsPlaylist(), ...lists, ...records].slice(0, 8);
    return {
      jumpBackIn,
      shelves: [
        { id: "albums", title: "Downloaded albums", items: records.slice(0, 24) },
        { id: "playlists", title: "Downloaded playlists", items: lists.slice(0, 12) },
        { id: "artists", title: "Artists", items: artists().slice(0, 24) },
      ].filter((shelf) => shelf.items.length > 0),
    };
  },
  async getLibrary() {
    return { playlists: playlists(), albums: albums(), artists: artists() };
  },
  async getAlbum(id) {
    const album = albums().find((a) => a.id === id);
    if (!album) throw new Error(NOT_HERE);
    return { ...album, tracks: downloadedSongs().filter((t) => t.albumId === id).sort(byPlace) };
  },
  async getArtist(id) {
    const artist = artists().find((a) => a.id === id);
    if (!artist) throw new Error(NOT_HERE);
    const songs = downloadedSongs().filter((t) => t.artistId === id).sort(byTitle);
    const own = new Set(songs.map((t) => t.albumId));
    return { ...artist, topTracks: songs.slice(0, 5), albums: albums().filter((a) => a.artistId === id || own.has(a.id)) };
  },
  async getPlaylist(id) {
    const found = playlist(id);
    if (!found) throw new Error(NOT_HERE);
    return found;
  },
  async search(query) {
    const wanted = plain(query.trim());
    if (!wanted) return { tracks: [], albums: [], artists: [], playlists: [] };
    const match = (item: { title: string }) => plain(item.title).includes(wanted);
    return {
      tracks: downloadedSongs().filter(match).sort(byTitle).slice(0, 12),
      albums: albums().filter(match).slice(0, 12),
      artists: artists().filter(match).slice(0, 6),
      playlists: playlists().filter(match).slice(0, 6),
    };
  },
  async setLiked(id, liked) {
    noteLiked(id, liked, true);
  },
  artworkUrl: (artwork) => localCover(artwork),
  stream: () => null,
  async reconnect() {
    throw new NetworkError("unreachable");
  },
  async report(report) {
    notePlay(report);
  },
  async addPlay() {
    throw new NetworkError("unreachable");
  },
  canDownload: async () => useDownloads.getState().allowed,
});

/** A server's library, with the list of downloads added and likes noted on the copies here. */
export function withDownloads(server: MediaProvider): MediaProvider {
  return Object.assign(Object.create(server) as MediaProvider, {
    getPlaylist: async (id: string) => (id === DOWNLOADS_ID ? downloadsPlaylist() : server.getPlaylist(id)),
    setLiked: async (id: string, liked: boolean) => {
      await server.setLiked(id, liked);
      noteLiked(id, liked, false);
    },
    report: (report: Parameters<MediaProvider["report"]>[0]) =>
      server.report(report).catch((error: unknown) => {
        if (error instanceof NetworkError) notePlay(report);
      }),
  } satisfies Partial<MediaProvider>);
}
