import type { Connection } from "../../server/connection";
import { hash } from "../../random";
import type { MediaProvider, PlayReport, Stream } from "../provider";
import { LIKED_ID } from "../types";
import type {
  Album, AlbumSummary, Artist, ArtistSummary, Artwork, CollectionSummary, HomeFeed,
  Library, Playlist, PlaylistSummary, SearchResults, Track,
} from "../types";
import { authorization, deviceId, type Item } from "./api";

type Query = Record<string, string | number | boolean | undefined>;

const PAGE = 500;
const CACHE_MS = 5 * 60 * 1000;

/**
 * What the player decodes itself, as container|codecs. The server sends these
 * untouched. Anything else, such as Opus, it converts to FLAC, which loses nothing.
 */
const PLAYABLE = "flac,mp3,m4a|aac|alac,mp4|aac|alac,m4b|aac|alac,aac,ogg|vorbis|flac,oga|vorbis|flac,wav,aiff,aif";

const generated = (id: string): Artwork => ({ kind: "generated", seed: hash(id) });

/** A blurhash carries the picture's average color in characters 3 to 6. */
function averageColor(blurhash?: string): string | undefined {
  if (!blurhash || blurhash.length < 6) return undefined;
  const digits = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~";
  let value = 0;
  for (const char of blurhash.slice(2, 6)) value = value * 83 + digits.indexOf(char);
  return value >= 0 && value <= 0xffffff ? `#${value.toString(16).padStart(6, "0")}` : undefined;
}

function primaryArt(item: Item): Artwork {
  const tag = item.ImageTags?.Primary;
  if (!tag) return generated(item.Id);
  return { kind: "remote", id: item.Id, tag, color: averageColor(item.ImageBlurHashes?.Primary?.[tag]) };
}

function toAlbum(item: Item): AlbumSummary {
  const artist = item.AlbumArtists?.[0];
  return {
    type: "album",
    id: item.Id,
    title: item.Name || "Untitled album",
    artistId: artist?.Id ?? "",
    artistName: artist?.Name || item.AlbumArtist || "Unknown artist",
    year: item.ProductionYear ?? 0,
    artwork: primaryArt(item),
  };
}

function toArtist(item: { Id: string; Name?: string }): ArtistSummary {
  // No tag: the server answers 404 for artists with no picture, and Cover draws one.
  return { type: "artist", id: item.Id, title: item.Name || "Unknown artist", artwork: { kind: "remote", id: item.Id } };
}

function toPlaylist(item: Item): PlaylistSummary {
  return {
    type: "playlist", id: item.Id, title: item.Name || "Untitled playlist",
    description: item.Overview ?? "", trackCount: item.ChildCount, artwork: primaryArt(item),
  };
}

function toTrack(item: Item): Track {
  const artist = item.ArtistItems?.[0] ?? item.AlbumArtists?.[0];
  const names = item.ArtistItems?.map((a) => a.Name).filter(Boolean).join(", ");
  const tag = item.AlbumPrimaryImageTag;
  return {
    id: item.Id,
    title: item.Name || "Untitled",
    artistId: artist?.Id ?? "",
    artistName: names || item.AlbumArtist || "Unknown artist",
    albumId: item.AlbumId ?? "",
    albumTitle: item.Album ?? "",
    trackNumber: item.IndexNumber ?? 0,
    discNumber: item.ParentIndexNumber ?? 1,
    durationMs: Math.round((item.RunTimeTicks ?? 0) / 10000),
    liked: item.UserData?.IsFavorite ?? false,
    artwork: item.AlbumId && tag
      ? { kind: "remote", id: item.AlbumId, tag, color: averageColor(item.ImageBlurHashes?.Primary?.[tag]) }
      : item.ImageTags?.Primary ? primaryArt(item) : generated(item.AlbumId ?? item.Id),
  };
}

function unique<T extends { id: string }>(items: T[]): T[] {
  return [...new Map(items.map((item) => [item.id, item])).values()];
}

/**
 * Everything here uses addresses and parameters that 12.4 documents and does
 * not mark obsolete, and ignores fields it doesn't know. That's the plan for
 * working with later versions. The artist list is read from the albums because
 * Jellyfin 12 marked its artist addresses obsolete.
 */
export class JellyfinProvider implements MediaProvider {
  private albumCache: { at: number; list: Promise<AlbumSummary[]> } | null = null;

  private picked: Promise<AlbumSummary[]> | null = null;

  constructor(
    readonly serverName: string,
    private readonly connection: Connection,
    private readonly userId: string,
    private readonly token: string,
    private readonly onSignedOut: () => void,
  ) {}

  private async call(method: "GET" | "POST" | "DELETE", path: string, query: Query = {}, content?: unknown): Promise<unknown> {
    const params = new URLSearchParams({ userId: this.userId });
    for (const [key, value] of Object.entries(query)) if (value !== undefined) params.set(key, String(value));
    const { status, body } = await this.connection.request(`${path}?${params}`, {
      method, authorization: authorization(this.token), body: content,
    });
    if (status === 401) {
      this.onSignedOut();
      throw new Error("Your sign-in has expired.");
    }
    if (status === 404) throw new Error("That isn't on this server anymore.");
    if (status >= 400) throw new Error(`The server reported a problem (error ${status}).`);
    return body;
  }

  private async page(path: string, query: Query): Promise<{ items: Item[]; total: number }> {
    const body = (await this.call("GET", path, query)) as { Items?: Item[]; TotalRecordCount?: number } | null;
    const items = body?.Items ?? [];
    return { items, total: body?.TotalRecordCount ?? items.length };
  }

  /** Reads a list of any length without asking for it all at once. */
  private async all(path: string, query: Query): Promise<Item[]> {
    const first = await this.page(path, { ...query, startIndex: 0, limit: PAGE });
    const starts: number[] = [];
    for (let at = PAGE; at < first.total; at += PAGE) starts.push(at);
    const rest = await Promise.all(starts.map((startIndex) => this.page(path, { ...query, startIndex, limit: PAGE })));
    return [first, ...rest].flatMap((part) => part.items);
  }

  private items(type: string, query: Query): Promise<Item[]> {
    return this.page("/Items", {
      includeItemTypes: type, recursive: true, enableTotalRecordCount: false, ...query,
    }).then((r) => r.items);
  }

  private albums(): Promise<AlbumSummary[]> {
    if (!this.albumCache || Date.now() - this.albumCache.at > CACHE_MS) {
      const list = this.all("/Items", { includeItemTypes: "MusicAlbum", recursive: true, sortBy: "SortName" })
        .then((items) => items.map(toAlbum));
      this.albumCache = { at: Date.now(), list };
      list.catch(() => (this.albumCache = null));
    }
    return this.albumCache.list;
  }

  private async playlists(): Promise<PlaylistSummary[]> {
    const [liked, items] = await Promise.all([
      this.page("/Items", { includeItemTypes: "Audio", recursive: true, isFavorite: true, limit: 1 }),
      this.all("/Items", {
        includeItemTypes: "Playlist", recursive: true, sortBy: "SortName", fields: "ChildCount,Overview",
      }),
    ]);
    return [
      {
        type: "playlist", id: LIKED_ID, title: "Liked songs", description: "Every song you've liked.",
        trackCount: liked.total, artwork: { kind: "liked" },
      },
      ...items.filter((p) => p.MediaType !== "Video").map(toPlaylist),
    ];
  }

  /** Picked once per run. A shelf that reshuffles while you look at it is no help. */
  private surprise(): Promise<AlbumSummary[]> {
    this.picked ??= this.items("MusicAlbum", { sortBy: "Random", limit: 12 }).then((list) => list.map(toAlbum));
    this.picked.catch(() => (this.picked = null));
    return this.picked;
  }

  async getHome(): Promise<HomeFeed> {
    const [playlists, recent, added, often, surprise] = await Promise.all([
      this.playlists(),
      this.items("Audio", { sortBy: "DatePlayed", sortOrder: "Descending", filters: "IsPlayed", limit: 60 }),
      this.items("MusicAlbum", { sortBy: "DateCreated", sortOrder: "Descending", limit: 12 }).then((l) => l.map(toAlbum)),
      this.items("Audio", { sortBy: "PlayCount", sortOrder: "Descending", filters: "IsPlayed", limit: 100 }),
      this.surprise(),
    ]);
    const lately = unique(
      recent.map(toTrack).filter((t) => t.albumId).map((t): AlbumSummary => ({
        type: "album", id: t.albumId, title: t.albumTitle || "Untitled album",
        artistId: t.artistId, artistName: t.artistName, year: 0, artwork: t.artwork,
      })),
    );
    const own = playlists.slice(1);
    const jumpBackIn: CollectionSummary[] = unique<CollectionSummary>([
      ...(playlists[0].trackCount ? [playlists[0]] : []),
      ...own.slice(0, 2), ...lately.slice(0, 7), ...added,
    ]).slice(0, 8);
    const artists = unique(often.flatMap((t) => t.AlbumArtists?.slice(0, 1) ?? []).map(toArtist)).slice(0, 12);
    return {
      jumpBackIn,
      shelves: [
        { id: "recent", title: "Recently added", items: added },
        { id: "playlists", title: "Your playlists", items: own.slice(0, 12) },
        { id: "artists", title: "Artists you play most", items: artists },
        { id: "surprise", title: "From your shelves", items: surprise },
      ].filter((shelf) => shelf.items.length > 0),
    };
  }

  async getLibrary(): Promise<Library> {
    const [playlists, albums] = await Promise.all([this.playlists(), this.albums()]);
    const artists = unique(
      albums.filter((a) => a.artistId).map((a) => toArtist({ Id: a.artistId, Name: a.artistName })),
    ).sort((a, b) => a.title.localeCompare(b.title));
    return { playlists, albums, artists };
  }

  async getAlbum(id: string): Promise<Album> {
    const [item, tracks] = await Promise.all([
      this.call("GET", `/Items/${id}`) as Promise<Item>,
      // Recursive, because some albums keep each disc in its own folder.
      this.all("/Items", {
        parentId: id, includeItemTypes: "Audio", recursive: true, sortBy: "ParentIndexNumber,IndexNumber,SortName",
      }),
    ]);
    return { ...toAlbum(item), tracks: tracks.map(toTrack) };
  }

  async getArtist(id: string): Promise<Artist> {
    const [item, albums, top] = await Promise.all([
      this.call("GET", `/Items/${id}`) as Promise<Item>,
      this.items("MusicAlbum", { albumArtistIds: id, sortBy: "ProductionYear,SortName", sortOrder: "Descending,Ascending" }),
      this.items("Audio", { artistIds: id, sortBy: "PlayCount,SortName", sortOrder: "Descending,Ascending", limit: 5 }),
    ]);
    return { ...toArtist(item), artwork: primaryArt(item), topTracks: top.map(toTrack), albums: albums.map(toAlbum) };
  }

  async getPlaylist(id: string): Promise<Playlist> {
    if (id === LIKED_ID) {
      const [info, items] = await Promise.all([
        this.playlists(),
        this.all("/Items", { includeItemTypes: "Audio", recursive: true, isFavorite: true, sortBy: "SortName" }),
      ]);
      return { ...info[0], tracks: items.map(toTrack) };
    }
    const [item, items] = await Promise.all([
      this.call("GET", `/Items/${id}`) as Promise<Item>,
      this.all(`/Playlists/${id}/Items`, {}),
    ]);
    return { ...toPlaylist(item), tracks: items.filter((i) => i.Type === "Audio").map(toTrack) };
  }

  async search(query: string): Promise<SearchResults> {
    const searchTerm = query.trim();
    if (!searchTerm) return { tracks: [], albums: [], artists: [], playlists: [] };
    const [tracks, albums, playlists, library] = await Promise.all([
      this.items("Audio", { searchTerm, limit: 12 }),
      this.items("MusicAlbum", { searchTerm, limit: 12 }),
      this.items("Playlist", { searchTerm, limit: 6, fields: "ChildCount,Overview" }),
      this.getLibrary(),
    ]);
    const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    const wanted = plain(searchTerm);
    return {
      tracks: tracks.map(toTrack),
      albums: albums.map(toAlbum),
      artists: library.artists.filter((a) => plain(a.title).includes(wanted)).slice(0, 6),
      playlists: playlists.filter((p) => p.MediaType !== "Video").map(toPlaylist),
    };
  }

  async setLiked(trackId: string, liked: boolean): Promise<void> {
    await this.call(liked ? "POST" : "DELETE", `/UserFavoriteItems/${trackId}`);
  }

  artworkUrl(artwork: Artwork, size: number): string | null {
    if (artwork.kind !== "remote" || !this.connection.active) return null;
    const params = new URLSearchParams({ fillWidth: String(size), fillHeight: String(size), quality: "90" });
    if (artwork.tag) params.set("tag", artwork.tag);
    return `${this.connection.active}/Items/${artwork.id}/Images/Primary?${params}`;
  }

  stream(track: Track): Stream | null {
    if (!this.connection.active) return null;
    const params = new URLSearchParams({
      userId: this.userId,
      deviceId: deviceId(),
      container: PLAYABLE,
      transcodingContainer: "flac",
      audioCodec: "flac",
      transcodingProtocol: "http",
      maxStreamingBitrate: "140000000",
    });
    const url = `${this.connection.active}/Audio/${track.id}/universal?${params}`;
    return { url, urlFrom: `${url}&startTimeTicks={ticks}`, authorization: authorization(this.token) };
  }

  async reconnect(): Promise<void> {
    await this.connection.locate();
    // Signed, so an expired sign-in shows itself here.
    await this.page("/Items", { includeItemTypes: "Audio", recursive: true, limit: 1, enableTotalRecordCount: false });
  }

  async report({ event, trackId, positionMs, paused }: PlayReport): Promise<void> {
    const path = { start: "/Sessions/Playing", progress: "/Sessions/Playing/Progress", stop: "/Sessions/Playing/Stopped" }[event];
    const common = { ItemId: trackId, PositionTicks: Math.round(positionMs) * 10000 };
    await this.call("POST", path, {}, event === "stop" ? common : { ...common, IsPaused: paused, CanSeek: true, PlayMethod: "DirectPlay" });
  }

  async addPlay(trackId: string, at: string): Promise<void> {
    await this.call("POST", `/UserPlayedItems/${trackId}`, { datePlayed: at });
  }

  async canDownload(): Promise<boolean> {
    // The server's owner can turn this off for an account.
    const me = (await this.call("GET", "/Users/Me")) as { Policy?: { EnableContentDownloading?: boolean } } | null;
    return me?.Policy?.EnableContentDownloading ?? true;
  }

  async signOut(): Promise<void> {
    await this.connection.request("/Sessions/Logout", {
      method: "POST", authorization: authorization(this.token), timeoutMs: 5000,
    });
  }
}
