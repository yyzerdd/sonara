/** Server-neutral shapes. Every media server is translated into these. */

export type Artwork =
  /** Held by the server. The provider turns it into an address at display time. */
  | { kind: "remote"; id: string; tag?: string; color?: string }
  /** Drawn locally from a seed. Used by demo data and items with no cover. */
  | { kind: "generated"; seed: number }
  /** The thumbs up on Liked songs. */
  | { kind: "liked" }
  /** The arrow on Downloads. */
  | { kind: "downloads" };

export interface Track {
  id: string;
  title: string;
  artistId: string;
  artistName: string;
  albumId: string;
  albumTitle: string;
  trackNumber: number;
  discNumber: number;
  durationMs: number;
  liked: boolean;
  artwork: Artwork;
}

export interface AlbumSummary {
  type: "album";
  id: string;
  title: string;
  artistId: string;
  artistName: string;
  /** 0 when the server doesn't know. */
  year: number;
  artwork: Artwork;
}

export interface ArtistSummary {
  type: "artist";
  id: string;
  title: string;
  artwork: Artwork;
}

export interface PlaylistSummary {
  type: "playlist";
  id: string;
  title: string;
  description: string;
  /** Missing when the server doesn't say. */
  trackCount?: number;
  artwork: Artwork;
}

/** The playlist of liked songs. Every provider gives it this id. */
export const LIKED_ID = "liked-songs";

/** The playlist of everything on this computer. Made by offline/provider.ts. */
export const DOWNLOADS_ID = "downloads";

export type CollectionSummary = AlbumSummary | ArtistSummary | PlaylistSummary;

export type Album = AlbumSummary & { tracks: Track[] };
export type Playlist = PlaylistSummary & { tracks: Track[] };
export type Artist = ArtistSummary & { topTracks: Track[]; albums: AlbumSummary[] };

export interface Library {
  playlists: PlaylistSummary[];
  albums: AlbumSummary[];
  artists: ArtistSummary[];
}

export interface HomeFeed {
  jumpBackIn: CollectionSummary[];
  shelves: { id: string; title: string; items: CollectionSummary[] }[];
}

export interface SearchResults {
  tracks: Track[];
  albums: AlbumSummary[];
  artists: ArtistSummary[];
  playlists: PlaylistSummary[];
}
