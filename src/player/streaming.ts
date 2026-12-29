import { provider } from "../media/provider";
import { isDownloaded, localFile, lostFile } from "../offline/downloads";
import type { Track } from "../media/types";
import type { EngineEvents, PlaybackEngine } from "./engine";

/** One playing of a song. Repeating a song makes a new one. */
interface Playing {
  id: number;
  track: Track;
  /** Played from this computer rather than the server. */
  local?: boolean;
}

export interface SongRequest {
  id: number;
  url: string;
  urlFrom: string;
  authorization: string;
  durationMs: number;
  /** A downloaded copy, used instead of the address. */
  file: string | null;
}

export type Command =
  | { name: "audio_load"; song: SongRequest; seq: number; atMs: number }
  | { name: "audio_next"; after: number; song: SongRequest | null }
  | { name: "audio_seek"; seq: number; atMs: number }
  | { name: "audio_play" }
  | { name: "audio_pause" }
  | { name: "audio_volume"; volume: number }
  | { name: "audio_stop" };

/** What decodes and plays: Rust in the desktop app, WebAssembly in a browser. */
export interface Backend {
  /** Commands must take effect in the order they're given. */
  send(command: Command): void;
  onNews(listener: (news: News) => void): void;
}

export type News =
  | { type: "time"; id: number; seq: number; ms: number }
  | { type: "waiting"; id: number; on: boolean }
  | { type: "ended"; id: number }
  | { type: "failed"; id: number; reason: "network" | "gone" | "signedOut" | "unplayable" | "device" };

const PROGRESS_MS = 10_000;

/**
 * Real sound. A backend makes it, and this side turns songs into streams,
 * follows along as playback moves from one to the next, recovers when a stream
 * breaks off, and tells the server what was played.
 */
export class StreamingEngine implements PlaybackEngine {
  private events: EngineEvents | null = null;
  private current: Playing | null = null;
  private next: Playing | null = null;
  /** Prepared for the current song, then replaced. */
  private dropped = new Set<number>();
  private ids = 0;
  /** Goes up with each seek, to tell old positions from new ones. */
  private seq = 0;
  private position = 0;
  private playing = false;
  /** When the current song last had to be restarted, in its own time. */
  private rescuedAt: number | null = null;
  /** Set after losing the server for good. */
  private reloadOnPlay: (() => void) | null = null;
  private reports: Promise<void> = Promise.resolve();
  private reported: { id: number; trackId: string; at: number } | null = null;

  constructor(private readonly backend: Backend) {
    backend.onNews((news) => this.hear(news));
  }

  connect(events: EngineEvents) {
    this.events = events;
  }

  load(track: Track) {
    this.finishReport();
    this.rescuedAt = null;
    this.begin(track, 0);
  }

  prepareNext(track: Track | null) {
    if (!this.current || this.next?.track.id === track?.id) return;
    if (this.next) this.dropped.add(this.next.id);
    this.next = track && { id: ++this.ids, track };
    this.backend.send({ name: "audio_next", after: this.current.id, song: this.next && this.song(this.next) });
  }

  play() {
    this.playing = true;
    this.reloadOnPlay?.();
    this.reloadOnPlay = null;
    this.backend.send({ name: "audio_play" });
    this.report("progress");
  }

  pause() {
    this.playing = false;
    this.backend.send({ name: "audio_pause" });
    this.report("progress");
  }

  seek(positionMs: number) {
    this.position = positionMs;
    this.backend.send({ name: "audio_seek", seq: ++this.seq, atMs: Math.round(positionMs) });
    this.report("progress");
  }

  setVolume(volume: number) {
    this.backend.send({ name: "audio_volume", volume });
  }

  stop() {
    this.finishReport();
    this.current = null;
    this.next = null;
    this.playing = false;
    this.backend.send({ name: "audio_stop" });
  }

  private song(playing: Playing): SongRequest {
    const { id, track } = playing;
    const file = localFile(track.id);
    playing.local = file !== null;
    const stream = provider.stream(track) ?? { url: "", urlFrom: "", authorization: "" };
    return { id, durationMs: track.durationMs, file, ...stream };
  }

  private begin(track: Track, atMs: number, sameListen = false) {
    this.current = { id: ++this.ids, track };
    if (sameListen && this.reported) this.reported.id = this.current.id;
    this.reloadOnPlay = null;
    this.next = null;
    this.dropped.clear();
    this.position = atMs;
    this.backend.send({ name: "audio_load", song: this.song(this.current), seq: ++this.seq, atMs: Math.round(atMs) });
  }

  private advance() {
    this.finishReport();
    this.current = this.next;
    this.next = null;
    this.dropped.clear();
    this.position = 0;
    this.rescuedAt = null;
    this.events?.onAdvance();
  }

  private hear(news: News) {
    if (!this.current) return;
    if (news.id !== this.current.id) {
      if (this.next && news.id === this.next.id) this.advance();
      else if (this.dropped.has(news.id)) return this.correct();
      else return;
    }
    switch (news.type) {
      case "time":
        if (news.seq !== this.seq) return;
        this.position = news.ms;
        this.events?.onTime(news.ms);
        this.reportTime();
        break;
      case "waiting":
        this.events?.onWaiting(news.on);
        break;
      case "ended":
        this.finishReport();
        this.events?.onEnded();
        break;
      case "failed":
        void this.recover(news.reason);
    }
  }

  /** The queue changed just as the old choice began. Play the new one instead. */
  private correct() {
    const wanted = this.next?.track;
    this.finishReport();
    if (!wanted) {
      this.events?.onEnded();
      return;
    }
    this.begin(wanted, 0);
    this.events?.onAdvance();
  }

  private async recover(reason: Extract<News, { type: "failed" }>["reason"]) {
    const broken = this.current;
    if (!broken) return;
    const { title } = broken.track;
    const restart = () => {
      const following = this.next?.track ?? null;
      this.begin(broken.track, this.position, true);
      this.prepareNext(following);
    };
    if (broken.local && reason === "gone") {
      // The file was deleted. The server still has the song, if it's in reach.
      lostFile(broken.track.id);
      return restart();
    }
    // Downloaded since it began to play, so the connection doesn't matter.
    if (!broken.local && reason === "network" && isDownloaded(broken.track.id)) return restart();
    if (reason === "device") {
      return this.fail("No sound output found. Connect speakers or headphones, then press play.", false);
    }
    if (reason === "unplayable") return this.fail(`“${title}” can't be played.`, true);
    if (reason === "gone") return this.fail(`“${title}” isn't on the server anymore.`, true);

    // Once per stretch of music. A second failure in the same spot is for real.
    const stuck = this.rescuedAt !== null && Math.abs(this.position - this.rescuedAt) < 5000;
    if (!stuck) {
      this.rescuedAt = this.position;
      this.events?.onWaiting(true);
      try {
        await provider.reconnect();
        if (this.current !== broken) return;
        return restart();
      } catch {
        // Falls through to telling the user.
      }
    }
    if (this.current !== broken) return;
    this.rescuedAt = null;
    if (this.next && isDownloaded(this.next.track.id)) {
      return this.fail(`“${title}” isn't downloaded, and your server can't be reached. Playing what is.`, true);
    }
    this.fail("Lost the connection to your server. Press play to try again.", false);
    // Loaded again but paused, so that pressing play is all it takes.
    const following = this.next?.track ?? null;
    this.reloadOnPlay = () => {
      if (this.current !== broken) return;
      this.begin(broken.track, this.position);
      this.prepareNext(following);
    };
  }

  private fail(message: string, skip: boolean) {
    this.finishReport();
    this.events?.onError(message, skip);
  }

  private reportTime() {
    if (!this.current || !this.playing) return;
    if (this.reported?.id !== this.current.id) {
      this.finishReport();
      this.reported = { id: this.current.id, trackId: this.current.track.id, at: this.position };
      this.tell("start");
    } else if (Math.abs(this.position - this.reported.at) >= PROGRESS_MS) {
      this.report("progress");
    }
  }

  private report(event: "progress" | "stop") {
    if (!this.reported) return;
    this.reported.at = this.position;
    this.tell(event);
  }

  private tell(event: "start" | "progress" | "stop") {
    if (!this.reported) return;
    const { trackId } = this.reported;
    const report = { event, trackId, positionMs: this.position, paused: !this.playing };
    // History is a nicety. Never interrupt the music for it.
    // One at a time, or a "stop" could overtake the next song's "start".
    this.reports = this.reports.then(() => provider.report(report)).catch(() => {});
  }

  private finishReport() {
    this.report("stop");
    this.reported = null;
  }
}
