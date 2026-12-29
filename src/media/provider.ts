import type { Artwork, Album, Artist, HomeFeed, Library, Playlist, SearchResults, Track } from "./types";
import { DemoProvider } from "./demo";

/** Where to get a song's audio. */
export interface Stream {
  url: string;
  /** The same from a later point, with {ticks} for the time in 100 nanosecond units. */
  urlFrom: string;
  authorization: string;
}

/** Something worth adding to the server's play history. */
export interface PlayReport {
  event: "start" | "progress" | "stop";
  trackId: string;
  positionMs: number;
  paused: boolean;
}

/**
 * The only door between the app and a media server. Jellyfin, Navidrome and
 * Plex each get one class that implements this. Nothing in views/ or
 * components/ may talk to a server directly or know which one is connected.
 */
export interface MediaProvider {
  readonly serverName: string;
  getHome(): Promise<HomeFeed>;
  getLibrary(): Promise<Library>;
  getAlbum(id: string): Promise<Album>;
  getArtist(id: string): Promise<Artist>;
  getPlaylist(id: string): Promise<Playlist>;
  search(query: string): Promise<SearchResults>;
  setLiked(trackId: string, liked: boolean): Promise<void>;
  /** Address of a cover about `size` pixels wide, or null to draw one. */
  artworkUrl(artwork: Artwork, size: number): string | null;
  /** Null when there is nothing to hear, as in the demo library. */
  stream(track: Track): Stream | null;
  /** Finds the server again after a stream broke off. Rejects if it's gone. */
  reconnect(): Promise<void>;
  report(report: PlayReport): Promise<void>;
  /** Adds a play from earlier to the history. `at` is an ISO date. */
  addPlay(trackId: string, at: string): Promise<void>;
  /** Whether this account may keep copies of songs. */
  canDownload(): Promise<boolean>;
}

/** The connected server. Swapped by server/session.ts, which then redraws the app. */
export let provider: MediaProvider = new DemoProvider();

export function setProvider(next: MediaProvider) {
  provider = next;
}
