import { create } from "zustand";
import type { Track } from "../media/types";
import { SilentEngine, type EngineEvents, type PlaybackEngine } from "./engine";
import { isMobileApp } from "../platform";
import { load, save } from "../storage";

export type Repeat = "off" | "all" | "one";

/** Where the music was started from, e.g. an album. */
export interface Source {
  key: string;
  title: string;
}

interface PlayerState {
  current: Track | null;
  source: Source | null;
  /** The source's tracks in playing order, and our place in them. */
  order: Track[];
  index: number;
  /** The source's tracks before any shuffling. */
  original: Track[];
  /** Added by hand. Plays before the rest of `order`. */
  queued: Track[];
  playing: boolean;
  positionMs: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: Repeat;
  /** Waiting for the network. */
  waiting: boolean;
  /** Something went wrong, in words. */
  notice: string | null;

  playFrom(tracks: Track[], start: number | null, source: Source): void;
  toggle(): void;
  next(): void;
  previous(): void;
  seek(positionMs: number): void;
  playQueued(index: number): void;
  playUpcoming(offset: number): void;
  queueNext(track: Track): void;
  queueLast(track: Track): void;
  removeQueued(index: number): void;
  setVolume(volume: number): void;
  toggleMute(): void;
  toggleShuffle(): void;
  cycleRepeat(): void;
  /** Chooses the next song again, after what can be played has changed. */
  refresh(): void;
  /** Stops and empties everything, for when the server changes. */
  reset(): void;
}

/** For the demo library, and for looking at the app in a browser. */
export const silent = new SilentEngine();

let engine: PlaybackEngine = silent;
let events: EngineEvents;

/** Changes what makes the sound. Reset the player first. */
export function setEngine(next: PlaybackEngine) {
  engine = next;
  engine.connect(events);
  const { muted, volume } = usePlayer.getState();
  engine.setVolume(muted ? 0 : volume);
}

/** Songs that failed in a row. Past a few, the problem isn't the songs. */
let failures = 0;

function shuffled(tracks: Track[]): Track[] {
  const list = [...tracks];
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

/** Without a connection, only downloaded songs can play. Others are passed over. */
let playable: (track: Track) => boolean = () => true;

export function setPlayable(test: (track: Track) => boolean) {
  playable = test;
}

export const isPlayable = (track: Track) => playable(track);

type Place = Pick<PlayerState, "current" | "queued" | "index">;

/** What plays after the current track, or null at the end. */
function following(s: PlayerState): Place | null {
  const added = s.queued.findIndex(playable);
  if (added >= 0) return { current: s.queued[added], queued: s.queued.slice(added + 1), index: s.index };
  let index = s.order.findIndex((track, i) => i > s.index && playable(track));
  if (index < 0 && s.repeat === "all") index = s.order.findIndex(playable);
  return index < 0 ? null : { current: s.order[index], queued: s.queued, index };
}

export const usePlayer = create<PlayerState>((set, get) => {
  /** Tell the engine what comes next. Call after anything that changes it. */
  const prepare = () => {
    const s = get();
    engine.prepareNext(s.repeat === "one" ? s.current : (following(s)?.current ?? null));
  };

  const start = (change: Partial<PlayerState>) => {
    set({ ...change, positionMs: 0, playing: true, waiting: false });
    const { current } = get();
    if (!current) return;
    engine.load(current);
    engine.play();
    prepare();
  };

  const stopAtEnd = () => {
    engine.pause();
    engine.seek(0);
    set({ playing: false, positionMs: 0 });
  };

  events = {
    onTime: (positionMs) => {
      if (positionMs > 2000 && failures) failures = 0;
      set({ positionMs });
    },
    onAdvance: () => {
      const s = get();
      set({ ...(s.repeat === "one" ? {} : following(s)), positionMs: 0 });
      prepare();
    },
    onEnded: stopAtEnd,
    onWaiting: (waiting) => set({ waiting }),
    onError: (notice, skip) => {
      set({ notice, waiting: false });
      const place = following(get());
      if (skip && place && get().repeat !== "one" && ++failures < 4) return start(place);
      failures = 0;
      engine.pause();
      set({ playing: false });
    },
  };
  engine.connect(events);

  // Phones have buttons for this.
  const volume = isMobileApp ? 1 : load("volume", 0.7);
  engine.setVolume(volume);

  return {
    current: null,
    source: null,
    order: [],
    index: 0,
    original: [],
    queued: [],
    playing: false,
    positionMs: 0,
    volume,
    muted: false,
    shuffle: false,
    repeat: "off",
    waiting: false,
    notice: null,

    playFrom(tracks, startAt, source) {
      if (!tracks.length) return;
      let order = tracks;
      let index = startAt ?? 0;
      if (get().shuffle) {
        const first = startAt === null ? null : tracks[startAt];
        order = first
          ? [first, ...shuffled(tracks.filter((_, i) => i !== startAt))]
          : shuffled(tracks);
        index = 0;
      }
      start({ notice: null, order, index, original: tracks, source, current: order[index] });
    },

    toggle() {
      const { current, playing } = get();
      if (!current) return;
      if (playing) engine.pause();
      else engine.play();
      set({ playing: !playing, notice: null });
    },

    next() {
      const place = following(get());
      if (place) start(place);
      else if (get().current) {
        stopAtEnd();
        prepare();
      }
    },

    previous() {
      const { positionMs, index, order, current } = get();
      if (!current) return;
      let before = index - 1;
      while (before >= 0 && !playable(order[before])) before--;
      if (positionMs > 3000 || before < 0) get().seek(0);
      else start({ index: before, current: order[before] });
    },

    seek(positionMs) {
      engine.seek(positionMs);
      set({ positionMs });
    },

    playQueued(i) {
      const { queued } = get();
      start({ current: queued[i], queued: queued.slice(i + 1) });
    },

    playUpcoming(offset) {
      const { order, index } = get();
      start({ index: index + offset, current: order[index + offset] });
    },

    queueNext(track) {
      if (!get().current) return start({ current: track, source: null, order: [], original: [], index: 0 });
      set((s) => ({ queued: [track, ...s.queued] }));
      prepare();
    },

    queueLast(track) {
      if (!get().current) return start({ current: track, source: null, order: [], original: [], index: 0 });
      set((s) => ({ queued: [...s.queued, track] }));
      prepare();
    },

    removeQueued(i) {
      set((s) => ({ queued: s.queued.filter((_, n) => n !== i) }));
      prepare();
    },

    setVolume(value) {
      engine.setVolume(value);
      save("volume", value);
      set({ volume: value, muted: false });
    },

    toggleMute() {
      const muted = !get().muted;
      engine.setVolume(muted ? 0 : get().volume);
      set({ muted });
    },

    toggleShuffle() {
      const { shuffle, order, index, original } = get();
      if (shuffle) {
        const back = original.indexOf(order[index]);
        set({ shuffle: false, order: original, index: Math.max(0, back) });
      } else if (order.length) {
        const rest = original.filter((t) => t !== order[index]);
        set({ shuffle: true, order: [order[index], ...shuffled(rest)], index: 0 });
      } else {
        set({ shuffle: true });
      }
      prepare();
    },

    cycleRepeat() {
      const steps: Repeat[] = ["off", "all", "one"];
      set((s) => ({ repeat: steps[(steps.indexOf(s.repeat) + 1) % 3] }));
      prepare();
    },

    refresh() {
      if (get().current) prepare();
    },

    reset() {
      engine.stop();
      failures = 0;
      set({ playing: false, positionMs: 0, waiting: false, notice: null, current: null, source: null, order: [], original: [], queued: [], index: 0 });
    },
  };
});
