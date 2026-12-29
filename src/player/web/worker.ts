import type { Command, SongRequest } from "../streaming";
import { Decoder, NEEDS_DATA } from "./decoder";
import { Source, type Reason } from "./source";

/**
 * Decodes ahead of the sound card, off the page's own thread. The same plan as
 * src-tauri/src/audio/mod.rs: the next song is decoded into the same queue,
 * through the same converter, right behind the current one. No gap to hide.
 */

const AHEAD_SECONDS = 2;
/** After running dry, when the connection can't quite keep up. */
const AHEAD_AFTER_GAP_SECONDS = 4;
const PREFETCH_MS = 30_000;
const MARGIN = 256 * 1024;

interface Voice {
  song: SongRequest;
  seq: number;
  source: Source;
  /** Where to start, until the decoder is open. */
  atMs: number;
  startMs: number;
  decoder: number;
  /** Where the decoder last ran out, so it isn't tried again too early. */
  stuckAt: number | null;
  decodedFrames: number;
  done: boolean;
  failed: Reason | null;
  marked: boolean;
  /** The frame in the queue where it begins. */
  markedAt: number;
}

let wasm: Decoder;
let rate = 48000;
let speaker: MessagePort;

let previous: Voice | null = null;
let current: Voice | null = null;
let next: { song: SongRequest; voice: Voice | null } | null = null;
let converter = 0;

// What the speaker has. Counted in frames since the last clear.
let epoch = 0;
let queued = 0;
let played = 0;
let heard: number | null = null;
let filling = true;
let ended = false;
/** The song that broke, if that's why it ended. */
let broken: number | null = null;
/** Set while the speaker decides whether a song can still be taken back. */
let undecided: (() => void) | null = null;

const say = (message: object, transfer: Transferable[] = []) => speaker.postMessage(message, transfer);

function push(samples: Float32Array<ArrayBuffer>) {
  if (!samples.length) return;
  queued += samples.length / 2;
  say({ type: "samples", samples }, [samples.buffer]);
}

function mark(voice: Voice, after: number) {
  ended = false;
  voice.marked = true;
  voice.markedAt = queued + after;
  say({ type: "mark", at: voice.markedAt, id: voice.song.id, seq: voice.seq, startMs: voice.startMs });
}

function finish(id: number, reason?: Reason) {
  if (ended) return;
  ended = true;
  broken = reason ? id : null;
  say({ type: "end", id, reason });
}

function clear() {
  epoch++;
  queued = played = 0;
  heard = null;
  filling = true;
  ended = false;
  say({ type: "clear", epoch });
}

function dropConverter() {
  if (converter) wasm.converterFree(converter);
  converter = 0;
}

function drainConverter() {
  if (converter) push(wasm.converterFinish(converter));
  dropConverter();
}

function voiceFor(song: SongRequest, source: Source, seq: number, atMs: number): Voice {
  return {
    song, seq, source, atMs, startMs: atMs, decoder: 0, stuckAt: null, decodedFrames: 0,
    done: false, failed: null, marked: false, markedAt: 0,
  };
}

const fetchSong = (song: SongRequest) => new Source(wasm, song.url, song.authorization, 0, wake);

function closeDecoder(voice: Voice) {
  if (voice.decoder) wasm.free(voice.decoder);
  voice.decoder = 0;
}

function release(voice: Voice | null | undefined) {
  if (!voice) return;
  closeDecoder(voice);
  voice.source.close();
}

function stop() {
  release(previous);
  release(current);
  release(next?.voice);
  previous = current = next = null;
  dropConverter();
  clear();
}

/** Starts the same song again from another place, keeping what's downloaded. */
function restart(voice: Voice, seq: number, atMs: number) {
  closeDecoder(voice);
  dropConverter();
  clear();
  current = voiceFor(voice.song, voice.source, seq, atMs);
}

function forgetPrevious() {
  if (previous && heard !== null && heard !== previous.song.id) {
    release(previous);
    previous = null;
  }
}

function handle(command: Command) {
  switch (command.name) {
    case "audio_load":
      stop();
      current = voiceFor(command.song, fetchSong(command.song), command.seq, command.atMs);
      break;
    case "audio_next":
      setNext(command.after, command.song);
      break;
    case "audio_seek": {
      forgetPrevious();
      // Close to a join, the decoder is already in the next song. Go back.
      if (previous) {
        const ahead = current;
        current = previous;
        previous = null;
        release(next?.voice);
        next = ahead && { song: ahead.song, voice: null };
        release(ahead);
      }
      if (current) restart(current, command.seq, command.atMs);
      break;
    }
    case "audio_stop":
      stop();
  }
}

function setNext(after: number, song: SongRequest | null) {
  forgetPrevious();
  const choose = () => {
    if (current?.song.id !== after) return;
    release(next?.voice);
    next = song && { song, voice: null };
    // If the current song broke, that still has to be heard. See carry_on in output.rs.
    if (!ended || broken === after) return;
    say({ type: "carryOn" });
    ended = false;
  };
  if (previous?.song.id !== after) return choose();
  // The old choice is already in the queue. Only the speaker knows if it's too late.
  const ahead = current;
  undecided = () => {
    release(ahead);
    current = previous;
    previous = null;
    dropConverter();
    choose();
  };
  if (ahead) say({ type: "takeBack", id: ahead.song.id });
}

/** Tries to open the decoder. It may first need more of the file. */
function open(voice: Voice) {
  const { source } = voice;
  if (source.failed) return void (voice.failed = source.failed);
  if (!source.started) return;
  if (!source.ranges && source.offsetMs !== voice.atMs) {
    // Converted on the fly: ask the server to begin at that point instead.
    const { song, atMs } = voice;
    source.close();
    const url = atMs ? song.urlFrom.replace("{ticks}", String(Math.round(atMs) * 10000)) : song.url;
    voice.source = new Source(wasm, url, song.authorization, atMs, wake);
    return;
  }
  if (voice.stuckAt !== null && !wasm.sourceHas(source.handle, voice.stuckAt, MARGIN)) return;
  const opened = wasm.open(source.handle, source.ranges ? voice.atMs : 0, voice.song.durationMs);
  if (opened > 0) {
    voice.decoder = opened;
    voice.stuckAt = null;
  } else if (opened === NEEDS_DATA) {
    voice.stuckAt = wasm.sourceWanted(source.handle);
    source.want(voice.stuckAt);
  } else {
    voice.failed = "unplayable";
  }
}

/** One small step. False when there's nothing to do until something arrives. */
function work(): boolean {
  forgetPrevious();
  fetchNext();
  if (undecided || !current) return false;
  if (queued - played >= rate * (filling ? AHEAD_AFTER_GAP_SECONDS : AHEAD_SECONDS)) return false;
  const voice = current;
  if (voice.done) return join();

  if (!voice.decoder && !voice.failed) open(voice);
  if (voice.failed) {
    drainConverter();
    voice.done = true;
    closeDecoder(voice);
    finish(voice.song.id, voice.failed);
    return false;
  }
  if (!voice.decoder) return false;

  if (!wasm.ready(voice.decoder)) {
    voice.source.want(wasm.place(voice.decoder));
    if (voice.source.failed) voice.failed = voice.source.failed;
    return voice.failed !== null;
  }
  const from = wasm.rate(voice.decoder);
  if (!converter) converter = wasm.converterNew(from, rate);
  if (!converter) {
    voice.failed = "unplayable";
    return true;
  }
  if (!voice.marked) mark(voice, wasm.converterOwed(converter));

  const { result, samples } = wasm.decode(voice.decoder, converter);
  voice.decodedFrames += samples.length / 2;
  push(samples);
  if (result === 0) {
    voice.done = true;
    closeDecoder(voice);
  } else if (result === NEEDS_DATA) {
    // A packet larger than the margin. Pick up again from the same moment.
    voice.atMs = voice.startMs + (voice.decodedFrames * 1000) / rate;
    voice.stuckAt = wasm.sourceWanted(voice.source.handle);
    voice.source.want(voice.stuckAt);
    closeDecoder(voice);
  } else if (result < 0) {
    voice.failed = "unplayable";
  }
  return true;
}

/** The current song is decoded to its end: carry on with the next. */
function join(): boolean {
  // A song so short that the one before it is still playing. Let it catch up.
  if (ended || previous || !current) return false;
  if (!next) {
    drainConverter();
    finish(current.song.id);
    return false;
  }
  const { voice } = next;
  if (!voice) return false;
  if (!voice.decoder && !voice.failed) open(voice);
  if (voice.failed) {
    drainConverter();
    finish(voice.song.id, voice.failed);
    release(voice);
    next = null;
    return false;
  }
  if (!voice.decoder) return false;
  if (converter && !wasm.converterFits(converter, wasm.rate(voice.decoder), rate)) drainConverter();
  // A seek may have come after this one was opened.
  voice.seq = current.seq;
  mark(voice, converter ? wasm.converterOwed(converter) : 0);
  previous = current;
  current = voice;
  next = null;
  return true;
}

/** Starts on the next song once the current one no longer needs the network. */
function fetchNext() {
  if (!current || !next || undecided) return;
  if (next.voice) {
    // Open it early, so a slow start is over before it's needed.
    if (!next.voice.decoder && !next.voice.failed) open(next.voice);
    return;
  }
  const position = current.startMs + ((played - current.markedAt) * 1000) / rate;
  const left = heard === current.song.id ? current.song.durationMs - position : Infinity;
  if (!current.done && !current.source.complete && left > PREFETCH_MS) return;
  next.voice = voiceFor(next.song, fetchSong(next.song), current.seq, 0);
}

let awake = false;
const again = new MessageChannel();

/** Works in short turns, so commands never wait long. */
function wake() {
  if (awake) return;
  awake = true;
  again.port2.postMessage(null);
}

again.port1.onmessage = () => {
  awake = false;
  const until = performance.now() + 12;
  try {
    while (work()) {
      if (performance.now() > until) return wake();
    }
  } catch (error) {
    void crashed(error);
  }
};

/** A file that crashes the decoder takes its memory with it. Start a new one. */
async function crashed(error: unknown) {
  console.error(error);
  const id = current?.song.id;
  for (const voice of [previous, current, next?.voice]) {
    if (!voice) continue;
    voice.decoder = 0;
    voice.source.abandon();
  }
  previous = current = next = null;
  converter = 0;
  wasm = await Decoder.load();
  if (id !== undefined) finish(id, "unplayable");
}

function fromSpeaker(data: {
  type: "progress" | "tookBack"; epoch: number; played: number; id: number | null; filling: boolean; ok: boolean; queued: number;
}) {
  if (data.type === "progress") {
    if (data.epoch !== epoch) return;
    played = data.played;
    filling = data.filling;
    if (data.id !== null) heard = data.id;
  } else {
    const decide = undecided;
    undecided = null;
    if (data.ok) {
      queued = data.queued;
      decide?.();
    }
  }
  wake();
}

// Commands wait in line until the decoder has loaded, and while the speaker decides.
const inbox: Command[] = [];
let loaded = false;

function drainInbox() {
  while (loaded && !undecided && inbox.length) handle(inbox.shift()!);
  wake();
}

self.onmessage = ({ data }: MessageEvent<{ type: "start"; port: MessagePort; rate: number } | Command>) => {
  if ("type" in data) {
    rate = data.rate;
    speaker = data.port;
    speaker.onmessage = (event) => {
      fromSpeaker(event.data);
      if (inbox.length) drainInbox();
    };
    void Decoder.load().then(
      (decoder) => {
        wasm = decoder;
        loaded = true;
        drainInbox();
      },
      () => self.postMessage("failed"),
    );
  } else {
    inbox.push(data);
    drainInbox();
  }
};
