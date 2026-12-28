// The sound card's side of the browser player, like output.rs on the desktop: a
// queue of samples and a callback that empties it. Plain JavaScript, because
// the browser loads this file by itself.

const FADE_SECONDS = 0.015;
const TAIL = 256;

class Player extends AudioWorkletProcessor {
  constructor() {
    super();
    this.playing = false;
    this.volume = 0;
    this.gain = 0;
    this.epoch = 0;
    this.tail = null;
    this.reset();
    this.tick = 0;
    this.last = "";
    this.starved = 0;
    this.waiting = false;
    this.port.onmessage = ({ data }) => this.fromPage(data);
  }

  reset() {
    this.chunks = [];
    this.offset = 0; // Frames already used from the first chunk.
    this.ready = 0;
    this.played = 0;
    this.marks = [];
    this.end = null;
    this.filling = true;
    this.ranDry = false;
    /** The song last heard. The page fills it in while there is none yet. */
    this.lastId = null;
  }

  fromPage(data) {
    if (data.type === "worker") {
      this.worker = data.port;
      this.worker.onmessage = (event) => this.fromWorker(event.data);
    } else if (data.type === "playing") {
      this.playing = data.on;
    } else if (data.type === "volume") {
      this.volume = data.level;
    }
  }

  fromWorker(data) {
    switch (data.type) {
      case "samples":
        this.chunks.push(data.samples);
        this.ready += data.samples.length / 2;
        break;
      case "mark":
        this.marks.push(data);
        this.end = null;
        break;
      case "clear":
        this.keepTail();
        this.reset();
        this.epoch = data.epoch;
        break;
      case "end":
        this.end = data;
        break;
      case "carryOn":
        this.end = null;
        break;
      case "takeBack":
        this.takeBack(data.id);
        break;
    }
  }

  /** Lets a few milliseconds fade out instead of cutting off with a click. */
  keepTail() {
    if (!this.playing || this.filling) return;
    const count = Math.min(TAIL, this.ready);
    const tail = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      const fade = 1 - (i + 1) / count;
      const chunk = this.chunks[0];
      tail[i * 2] = chunk[this.offset * 2] * fade;
      tail[i * 2 + 1] = chunk[this.offset * 2 + 1] * fade;
      this.advance();
    }
    this.tail = { samples: tail, at: 0 };
  }

  advance() {
    this.offset++;
    this.ready--;
    if (this.offset * 2 >= this.chunks[0].length) {
      this.chunks.shift();
      this.offset = 0;
    }
  }

  /** Drops a song that is queued but not heard yet, and says if it could. */
  takeBack(id) {
    const i = this.marks.findIndex((mark) => mark.id === id);
    const mark = this.marks[i];
    if (!mark || mark.at <= this.played) {
      this.worker.postMessage({ type: "tookBack", ok: false });
      return;
    }
    let keep = mark.at - this.played + this.offset;
    this.chunks = this.chunks.filter((chunk) => keep > 0 && (keep -= chunk.length / 2, true));
    if (keep < 0) {
      const last = this.chunks.pop();
      this.chunks.push(last.subarray(0, last.length + keep * 2));
    }
    this.ready = this.chunks.reduce((sum, chunk) => sum + chunk.length / 2, 0) - this.offset;
    this.marks.length = i;
    this.end = null;
    this.worker.postMessage({ type: "tookBack", ok: true, queued: this.played + this.ready });
  }

  process(_, [output]) {
    const [left, right] = output;
    const step = 1 / (sampleRate * FADE_SECONDS);
    const target = this.playing ? this.volume : 0;
    const enough = sampleRate * (this.ranDry ? 2.5 : 0.25);
    if (this.filling && (this.ready >= enough || this.end)) {
      this.filling = false;
      this.ranDry = false;
    }
    for (let i = 0; i < left.length; i++) {
      this.gain += Math.max(-step, Math.min(step, target - this.gain));
      let l = 0;
      let r = 0;
      if (!this.filling && (this.playing || this.gain > 0)) {
        if (this.ready > 0) {
          const chunk = this.chunks[0];
          l = chunk[this.offset * 2];
          r = chunk[this.offset * 2 + 1];
          this.advance();
          this.played++;
        } else if (!this.end) {
          this.filling = true;
          this.ranDry = this.marks.length > 0;
        }
      }
      if (this.tail) {
        l += this.tail.samples[this.tail.at++];
        r += this.tail.samples[this.tail.at++];
        if (this.tail.at >= this.tail.samples.length) this.tail = null;
      }
      left[i] = l * this.gain;
      if (right) right[i] = r * this.gain;
    }
    if (++this.tick % 16 === 0) this.report();
    return true;
  }

  report() {
    while (this.marks[1]?.at <= this.played) this.marks.shift();
    const mark = this.marks[0]?.at <= this.played ? this.marks[0] : null;
    this.worker?.postMessage({ type: "progress", epoch: this.epoch, played: this.played, id: mark?.id ?? null, filling: this.filling });

    const starving = this.filling && this.playing && !this.end;
    this.starved = starving ? this.starved + 1 : 0;
    const waiting = this.starved * 16 * 128 > sampleRate * 0.4;
    if (mark) {
      const ms = mark.startMs + ((this.played - mark.at) * 1000) / sampleRate;
      const now = `${mark.id} ${mark.seq} ${Math.floor(ms / 250)}`;
      if (now !== this.last) {
        this.last = now;
        this.port.postMessage({ type: "time", id: mark.id, seq: mark.seq, ms });
      }
      this.lastId = mark.id;
    }
    if (waiting !== this.waiting) {
      this.waiting = waiting;
      this.port.postMessage({ type: "waiting", id: this.lastId, on: waiting });
    }
    if (this.end && !this.end.told && this.ready === 0) {
      this.end.told = true;
      const { id, reason } = this.end;
      this.port.postMessage(reason ? { type: "failed", id, reason } : { type: "ended", id });
    }
  }
}

registerProcessor("player", Player);
