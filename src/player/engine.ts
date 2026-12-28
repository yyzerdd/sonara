import type { Track } from "../media/types";

export interface EngineEvents {
  onTime(positionMs: number): void;
  /** Playback rolled into the prepared track with no gap. */
  onAdvance(): void;
  /** The track finished and nothing was prepared after it. */
  onEnded(): void;
  /** Sound has stopped to wait for the network, or has come back. */
  onWaiting(waiting: boolean): void;
  /** `skip` when only this song is at fault and the next may work. */
  onError(message: string, skip: boolean): void;
}

/**
 * Produces sound. Gapless playback depends on `prepareNext`: the engine must
 * know the following track early enough to buffer it, then join the two itself.
 */
export interface PlaybackEngine {
  connect(events: EngineEvents): void;
  load(track: Track): void;
  prepareNext(track: Track | null): void;
  play(): void;
  pause(): void;
  seek(positionMs: number): void;
  setVolume(volume: number): void;
  /** Lets go of everything. */
  stop(): void;
}

/** Keeps time like a real engine but makes no sound. Demo data has no audio. */
export class SilentEngine implements PlaybackEngine {
  private events: EngineEvents | null = null;
  private current: Track | null = null;
  private next: Track | null = null;
  private position = 0;
  private startedAt: number | null = null;

  constructor() {
    setInterval(() => this.tick(), 250);
  }

  connect(events: EngineEvents) {
    this.events = events;
  }

  load(track: Track) {
    this.current = track;
    this.next = null;
    this.seek(0);
  }

  prepareNext(track: Track | null) {
    this.next = track;
  }

  play() {
    this.startedAt ??= performance.now();
  }

  pause() {
    this.position = this.now();
    this.startedAt = null;
  }

  seek(positionMs: number) {
    this.position = positionMs;
    if (this.startedAt !== null) this.startedAt = performance.now();
  }

  setVolume() {}

  stop() {
    this.pause();
    this.current = null;
    this.next = null;
    this.position = 0;
  }

  private now() {
    return this.position + (this.startedAt === null ? 0 : performance.now() - this.startedAt);
  }

  private tick() {
    if (!this.current || this.startedAt === null) return;
    const position = this.now();
    if (position < this.current.durationMs) {
      this.events?.onTime(position);
    } else if (this.next) {
      const extra = position - this.current.durationMs;
      this.current = this.next;
      this.next = null;
      this.seek(extra);
      this.events?.onAdvance();
    } else {
      this.pause();
      this.events?.onEnded();
    }
  }
}
