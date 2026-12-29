import { device } from "../platform";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import { provider, type PlayReport } from "../media/provider";
import { DOWNLOADS_ID, LIKED_ID } from "../media/types";
import type { Album, AlbumSummary, Artwork, Playlist, PlaylistSummary, Track } from "../media/types";

/**
 * Music kept on this computer. Desktop app only.
 *
 * The user picks albums, playlists and single songs. Everything else follows
 * from that: `sweep` deletes files nothing asks for anymore, and `pump` fetches
 * the ones that are missing. src-tauri/src/offline.rs moves the files.
 */

/** An album or playlist the user downloaded. Playlists are kept up to date. */
export type Kept = (AlbumSummary | PlaylistSummary) & { trackIds: string[] };

/** What's written to disk, beside the songs. */
interface Saved {
  /** The server lets this account download. */
  allowed: boolean;
  songs: Record<string, Track>;
  kept: Record<string, Kept>;
  /** Songs downloaded one by one. */
  singles: string[];
  /** Done without a connection, to tell the server later. */
  likes: Record<string, boolean>;
  plays: { id: string; at: string }[];
}

interface Downloads extends Saved {
  /** Names the folder, and is null when downloads aren't possible. */
  account: string | null;
  /** Files on disk, with their sizes. */
  files: Record<string, number>;
  /** Songs on disk. */
  count: number;
  bytes: number;
  /** Songs still to come. */
  waiting: number;
  /** 0 to 1 for each song being fetched. */
  active: Record<string, number>;
  /** Songs the server wouldn't give, until the next start. */
  failed: Record<string, true>;
  problem: string | null;
}

const NOTHING: Downloads = {
  allowed: false, songs: {}, kept: {}, singles: [], likes: {}, plays: [],
  account: null, files: {}, count: 0, bytes: 0, waiting: 0, active: {}, failed: {}, problem: null,
};

export const useDownloads = create<Downloads>(() => NOTHING);

const get = useDownloads.getState;
const set = useDownloads.setState;

const AT_ONCE = 2;
const COVER_SIZE = 600;

const safe = (id: string) => id.replace(/[^A-Za-z0-9]/g, (c) => `-${c.charCodeAt(0).toString(16)}-`);
const songFile = (id: string) => `s-${safe(id)}`;
const coverFile = (id: string) => `c-${safe(id)}`;
const keyOf = (item: { type: string; id: string }) => `${item.type}:${item.id}`;

export const isDownloaded = (id: string) => songFile(id) in get().files;

/** Where the player finds a song on disk, or null to stream it. */
export function localFile(id: string): string | null {
  const { account, files } = get();
  return account && songFile(id) in files ? `${account}/${songFile(id)}` : null;
}

export function localCover(artwork: Artwork): string | null {
  const { account, files } = get();
  if (artwork.kind !== "remote" || !account || !(coverFile(artwork.id) in files)) return null;
  return `offline:${account}/${coverFile(artwork.id)}`;
}

/** The songs on disk, in the shape the rest of the app uses. */
export function downloadedSongs(): Track[] {
  const { songs, files } = get();
  return Object.values(songs).filter((t) => songFile(t.id) in files);
}

// Saving

let writes: Promise<unknown> = Promise.resolve();
let timer: ReturnType<typeof setTimeout> | undefined;

function write() {
  clearTimeout(timer);
  timer = undefined;
  const { account, allowed, songs, kept, singles, likes, plays } = get();
  if (!account) return;
  const value: Saved = { allowed, songs, kept, singles, likes, plays };
  writes = writes
    .then(() => invoke("offline_write", { account, name: "index", value }))
    .catch(() => set({ problem: DISK }));
}

/** Soon rather than now, since changes come in bunches. */
function saveSoon() {
  timer ??= setTimeout(write, 300);
}

// Opening and closing

/** Counts openings, so work left over from another account can't touch this one. */
let session = 0;

export async function openDownloads(account: string) {
  closeDownloads();
  if (!isTauri()) return;
  const mine = session;
  const folder = safe(account);
  try {
    // Something may still be being saved from a moment ago.
    await writes;
    const [saved, files] = await Promise.all([
      invoke<Partial<Saved> | null>("offline_read", { account: folder, name: "index" }),
      invoke<Record<string, number>>("offline_files", { account: folder }),
    ]);
    if (mine !== session) return;
    set({ ...NOTHING, ...saved, account: folder, files });
    // With no list to go by, leave the files alone.
    if (saved) sweep();
    else tally();
  } catch (error) {
    console.error("Downloads unavailable", error);
  }
}

export function closeDownloads() {
  session++;
  running = false;
  clearTimeout(retry);
  if (timer) write();
  for (const id of Object.keys(get().active)) void invoke("offline_cancel", { name: songFile(id) });
  set(NOTHING);
}

// Deciding what to keep

function wanted(): Set<string> {
  const { singles, kept } = get();
  const ids = new Set(singles);
  for (const item of Object.values(kept)) for (const id of item.trackIds) ids.add(id);
  return ids;
}

/** The covers worth having for a song: its own, and its artist's. */
const coversFor = (track: Track): Artwork[] =>
  track.artistId ? [track.artwork, { kind: "remote", id: track.artistId }] : [track.artwork];

const albumArtist = (item: Kept): Artwork[] =>
  item.type === "album" && item.artistId ? [{ kind: "remote", id: item.artistId }] : [];

function tally() {
  const { files, songs } = get();
  let count = 0, bytes = 0;
  for (const [name, size] of Object.entries(files)) {
    if (name === "index") continue;
    if (name.startsWith("s-")) count++;
    bytes += size;
  }
  let waiting = 0;
  const { failed } = get();
  for (const id of Object.keys(songs)) if (!(songFile(id) in files) && !failed[id]) waiting++;
  set({ count, bytes, waiting });
}

/** Lets go of songs and covers nothing asks for anymore. */
function sweep() {
  const { account, songs, kept, files, active } = get();
  const ids = wanted();
  const left = Object.fromEntries(Object.entries(songs).filter(([id]) => ids.has(id)));
  const names = new Set(["index"]);
  const art = Object.values(kept).flatMap((item) => [item.artwork, ...albumArtist(item)]);
  for (const track of Object.values(left)) {
    names.add(songFile(track.id));
    art.push(...coversFor(track));
  }
  for (const a of art) if (a.kind === "remote") names.add(coverFile(a.id));
  const gone = Object.keys(files).filter((name) => !names.has(name));
  if (gone.length) void invoke("offline_delete", { account, names: gone }).catch(console.error);
  for (const id of Object.keys(active)) if (!ids.has(id)) void invoke("offline_cancel", { name: songFile(id) });
  set({ songs: left, files: Object.fromEntries(Object.entries(files).filter(([name]) => names.has(name))) });
  tally();
}

function changed(next: Partial<Saved>, tracks: Track[] = []) {
  const songs = { ...get().songs };
  for (const track of tracks) songs[track.id] = track;
  set({ ...next, songs, problem: null });
  sweep();
  saveSoon();
  pump();
}

export function download(item: Album | Playlist) {
  const { tracks, ...summary } = item;
  const { failed, kept } = get();
  // Asking again is worth another try.
  const again = { ...failed };
  for (const t of tracks) {
    delete again[t.id];
    broken.delete(t.id);
  }
  set({ failed: again });
  changed({ kept: { ...kept, [keyOf(item)]: { ...summary, trackIds: tracks.map((t) => t.id) } as Kept } }, tracks);
}

export function downloadSong(track: Track) {
  const { [track.id]: _, ...failed } = get().failed;
  set({ failed });
  broken.delete(track.id);
  changed({ singles: [...new Set([...get().singles, track.id])] }, [track]);
}

export function removeDownload(item: { type: string; id: string }) {
  const { [keyOf(item)]: _, ...kept } = get().kept;
  changed({ kept });
}

export function removeSong(id: string) {
  changed({ singles: get().singles.filter((other) => other !== id) });
}

export function removeAll() {
  changed({ kept: {}, singles: [] });
}

/** The album or playlist a song was downloaded with, unless it was picked by itself. */
export const keptWith = (id: string): Kept | null =>
  Object.values(get().kept).find((item) => item.trackIds.includes(id)) ?? null;

/** Brings a downloaded album or playlist in line with what the server has now. */
export function refresh(item: Album | Playlist) {
  const old = get().kept[keyOf(item)];
  if (!old) return;
  // More likely a drive that isn't plugged in than a playlist someone emptied.
  if (!item.tracks.length && old.trackIds.length) return;
  const { songs } = get();
  const { tracks, ...summary } = item;
  const next = { ...summary, trackIds: tracks.map((t) => t.id) } as Kept;
  if (JSON.stringify(next) === JSON.stringify(old) && tracks.every((t) => JSON.stringify(songs[t.id]) === JSON.stringify(t))) return;
  changed({ kept: { ...get().kept, [keyOf(item)]: next } }, tracks);
}

/** Goes over everything downloaded, for songs added to playlists since. */
export async function refreshAll() {
  const mine = session;
  for (const item of Object.values(get().kept)) {
    if (mine !== session) return;
    try {
      const fresh = await (item.type === "album" ? provider.getAlbum(item.id) : provider.getPlaylist(item.id));
      if (mine === session) refresh(fresh);
    } catch {
      // Gone from the server or out of reach. Either way the copy here stays.
    }
  }
}

// Fetching

const DISK = `Sonara couldn't save to this ${device}. Check that it has free space.`;

let running = false;
let retry: ReturnType<typeof setTimeout> | undefined;

/** Allows downloads to run, once the server is within reach. */
export function startFetching() {
  running = true;
  pump();
}

export function stopFetching() {
  running = false;
  clearTimeout(retry);
}

/** Something went wrong that isn't about one song. */
function pause(problem: string | null, again: number) {
  running = false;
  set({ problem });
  clearTimeout(retry);
  retry = setTimeout(startFetching, again);
}

function pump() {
  if (!running || !get().account) return;
  const { songs, files, active, failed } = get();
  let room = AT_ONCE - Object.keys(active).length;
  if (room <= 0) return;
  for (const id of Object.keys(songs)) {
    if (songFile(id) in files || id in active || failed[id]) continue;
    void fetchSong(songs[id]);
    if (--room === 0) return;
  }
  if (!Object.keys(get().active).length) void fetchCovers();
}

const fetchFile = (name: string, url: string, authorization: string | null) =>
  invoke<number>("offline_fetch", { account: get().account, name, url, authorization });

/** How often each song broke off. */
const broken = new Map<string, number>();

async function fetchSong(track: Track) {
  const mine = session;
  const name = songFile(track.id);
  const stream = provider.stream(track);
  if (!stream) return;
  set((s) => ({ active: { ...s.active, [track.id]: 0 } }));
  let size = 0;
  let reason: unknown = null;
  try {
    size = await fetchFile(name, stream.url, stream.authorization);
    if (mine === session) await fetchCover(track.artwork);
  } catch (error) {
    reason = error;
  }
  if (mine !== session) return;
  const { [track.id]: _, ...active } = get().active;
  set({ active });
  if (reason === null) set((s) => ({ files: { ...s.files, [name]: size } }));
  else if (reason === "network") {
    // A song that keeps breaking off shouldn't hold up the rest.
    const times = (broken.get(track.id) ?? 0) + 1;
    broken.set(track.id, times);
    if (times >= 3) set((s) => ({ failed: { ...s.failed, [track.id]: true } }));
    pause(null, 20_000);
    // Notices if the connection is really gone, and switches to offline.
    void provider.reconnect().catch(() => {});
  } else if (reason === "signedOut") {
    pause(null, 60_000);
    void provider.reconnect().catch(() => {});
  } else if (reason === "disk") pause(DISK, 5 * 60_000);
  else if (reason !== "cancelled") set((s) => ({ failed: { ...s.failed, [track.id]: true } }));
  // Removed while it was on its way.
  if (!wanted().has(track.id)) sweep();
  else tally();
  pump();
}

/** Covers the server doesn't have. Artists often lack one. */
const missing = new Set<string>();

async function fetchCover(artwork: Artwork) {
  if (artwork.kind !== "remote") return;
  const name = coverFile(artwork.id);
  const url = provider.artworkUrl(artwork, COVER_SIZE);
  if (!url || name in get().files || missing.has(name)) return;
  const mine = session;
  missing.add(name);
  try {
    const size = await fetchFile(name, url, null);
    missing.delete(name);
    if (mine === session) set((s) => ({ files: { ...s.files, [name]: size } }));
  } catch (error) {
    if (error === "network") missing.delete(name);
  }
}

let covering = false;

/** The ones that didn't come along with a song: artists, playlists, and any that failed. */
async function fetchCovers() {
  if (covering) return;
  covering = true;
  const mine = session;
  const { songs, kept } = get();
  const art = [
    ...Object.values(kept).flatMap((item) => [item.artwork, ...albumArtist(item)]),
    ...Object.values(songs).flatMap(coversFor),
  ];
  for (const artwork of art) {
    if (mine !== session || !running) break;
    await fetchCover(artwork);
  }
  covering = false;
  if (mine === session) tally();
}

if (isTauri()) {
  void listen<{ name: string; done: number }>("offline-progress", ({ payload }) => {
    const id = Object.keys(get().active).find((other) => songFile(other) === payload.name);
    if (id) set((s) => ({ active: { ...s.active, [id]: payload.done } }));
  });
}

/** A file was deleted behind our back. Stop counting on it. */
export function lostFile(id: string) {
  const { [songFile(id)]: _, ...files } = get().files;
  set({ files });
  tally();
  pump();
}

export function setAllowed(allowed: boolean) {
  if (allowed === get().allowed) return;
  set({ allowed });
  saveSoon();
}

// Things to tell the server later

/** Keeps the copy here in step with a like. `later` when the server doesn't know yet. */
export function noteLiked(id: string, liked: boolean, later: boolean) {
  const { songs, likes } = get();
  const known = songs[id];
  if (!known && !later) return;
  set({
    songs: known ? { ...songs, [id]: { ...known, liked } } : songs,
    likes: later ? { ...likes, [id]: liked } : likes,
  });
  saveSoon();
}

export function notePlay(report: PlayReport) {
  if (report.event !== "start" || !get().account) return;
  set((s) => ({ plays: [...s.plays, { id: report.trackId, at: new Date().toISOString() }].slice(-2000) }));
  saveSoon();
}

/** Tells the server about likes and plays from while it was away. True if any likes changed. */
export async function catchUp(): Promise<boolean> {
  const mine = session;
  const ours = () => mine === session;
  let liked = false;
  for (const [id, value] of Object.entries(get().likes)) {
    if (!ours() || !(await settle(() => provider.setLiked(id, value)))) return liked;
    if (!ours()) return liked;
    liked = true;
    // Unless it changed again meanwhile.
    set((s) => ({ likes: Object.fromEntries(Object.entries(s.likes).filter(([k, v]) => k !== id || v !== value)) }));
    saveSoon();
  }
  while (ours() && get().plays.length) {
    const play = get().plays[0];
    if (!(await settle(() => provider.addPlay(play.id, play.at))) || !ours()) return liked;
    set((s) => ({ plays: s.plays.filter((p) => p !== play) }));
    saveSoon();
  }
  return liked;
}

/** False when it's worth trying again later. */
async function settle(work: () => Promise<void>): Promise<boolean> {
  try {
    await work();
    return true;
  } catch (error) {
    // The server answered and said no, as when the song was deleted. Drop it.
    return !(error instanceof Error && "reason" in error);
  }
}

// For the interface

export type State = "none" | "waiting" | "active" | "done" | "failed";

export function songState(s: Downloads, id: string): State {
  if (songFile(id) in s.files) return "done";
  if (id in s.active) return "active";
  if (!(id in s.songs)) return "none";
  return s.failed[id] ? "failed" : "waiting";
}

/** How far along an album or playlist is, or null if it isn't downloaded. */
export function progressOf(s: Downloads, item: { type: string; id: string }) {
  const kept = s.kept[keyOf(item)];
  if (!kept) return null;
  let done = 0, part = 0, failed = 0;
  for (const id of kept.trackIds) {
    const state = songState(s, id);
    if (state === "done") done++;
    else if (state === "active") part += s.active[id];
    else if (state === "failed") failed++;
  }
  const total = kept.trackIds.length;
  return { done, failed, total, fraction: total ? (done + part) / total : 1 };
}

export const downloadsEntry = (count: number): PlaylistSummary => ({
  type: "playlist", id: DOWNLOADS_ID, title: "Downloads", description: `On this ${device}, for when you're offline.`,
  trackCount: count, artwork: { kind: "downloads" },
});

export const keepsLiked = () => `playlist:${LIKED_ID}` in get().kept;
