import type { Decoder } from "./decoder";

export type Reason = "network" | "gone" | "signedOut" | "unplayable";

/** Jumping ahead by less than this waits for the running download instead. */
const PATIENCE = 384 * 1024;
const TRIES = 6;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Fetches one song into the decoder's memory, like source.rs on the desktop.
 * When the decoder wants a part that isn't here, the download jumps to it.
 */
export class Source {
  readonly handle: number;
  started = false;
  complete = false;
  failed: Reason | null = null;
  /** False while the server converts the file as it sends it. */
  ranges = false;
  private length: number | null = null;
  private cursor = 0;
  private request: AbortController | null = null;
  private closed = false;

  constructor(
    private readonly decoder: Decoder,
    private readonly url: string,
    private readonly authorization: string,
    /** Where in the song the data begins. Above 0 only for converted files. */
    readonly offsetMs: number,
    private readonly onNews: () => void,
  ) {
    this.handle = decoder.sourceNew();
    void this.download();
  }

  /** Stops without touching the decoder's memory, which is gone. */
  abandon() {
    this.closed = true;
    this.request?.abort();
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.request?.abort();
    this.decoder.sourceFree(this.handle);
  }

  /** Asks for what comes at `at`, unless it's about to arrive anyway. */
  want(at: number) {
    if (!this.ranges || this.complete) return;
    // Some of what follows may be here already. Only the first gap matters.
    const gap = this.decoder.sourceMissing(this.handle, at);
    if (gap < 0 || (this.cursor <= gap && gap - this.cursor < PATIENCE)) return;
    this.cursor = gap;
    this.request?.abort();
  }

  private fail(reason: Reason) {
    this.failed = reason;
    this.onNews();
  }

  private async download() {
    let tries = 0;
    while (!this.closed) {
      if (this.started && this.ranges) {
        const at = this.decoder.sourceMissing(this.handle, this.cursor);
        if (at < 0) {
          this.complete = true;
          this.onNews();
          return;
        }
        this.cursor = at;
      }
      if (tries >= TRIES) return this.fail("network");
      if (tries > 0) await sleep(250 * 2 ** tries);
      if (this.closed) return;
      tries++;

      const request = new AbortController();
      this.request = request;
      const from = this.cursor;
      let timer = setTimeout(() => request.abort(), 30000);
      try {
        const response = await fetch(this.url, {
          headers: { Authorization: this.authorization, Range: `bytes=${from}-` },
          signal: request.signal,
        });
        if (this.closed) return;
        if (response.status === 401) return this.fail("signedOut");
        if (response.status === 404) return this.fail("gone");
        if (response.status >= 500) continue;
        if (!response.ok || !response.body) return this.fail("unplayable");

        // Other sites can't read Content-Range, so work the size out instead.
        const size = Number(response.headers.get("Content-Length") ?? NaN);
        const partial = response.status === 206;
        if (!this.started) {
          this.length = Number.isFinite(size) ? from + size : null;
          this.ranges = partial && this.length !== null;
          this.started = true;
          this.decoder.sourceStart(this.handle, this.length ?? -1, this.ranges);
        } else if (!partial || (this.length !== null && from + size !== this.length)) {
          // The file was replaced while it played.
          return this.fail("network");
        }

        const reader = response.body.getReader();
        for (;;) {
          clearTimeout(timer);
          timer = setTimeout(() => request.abort(), 20000);
          const { done, value } = await reader.read();
          if (this.closed) return;
          if (this.request !== request || request.signal.aborted) break;
          if (done) {
            if (this.ranges) break;
            if (this.length !== null && this.cursor < this.length) return this.fail("network");
            this.decoder.sourceFinish(this.handle, this.cursor);
            this.complete = true;
            this.onNews();
            return;
          }
          tries = 0;
          this.decoder.sourceWrite(this.handle, this.cursor, value);
          this.cursor += value.length;
          this.onNews();
          // Ran into a part that is already here.
          if (this.ranges && this.decoder.sourceMissing(this.handle, this.cursor) !== this.cursor) {
            request.abort();
            break;
          }
        }
      } catch {
        if (this.closed) return;
        // A jump aborts on purpose. Anything else counts as a failed try.
        if (this.cursor !== from && this.ranges) tries = Math.min(tries, 1);
        // A converted stream can't be picked up in the middle.
        if (this.started && !this.ranges) return this.fail("network");
      } finally {
        clearTimeout(timer);
      }
      if (request.signal.aborted && this.cursor !== from) tries = 0;
    }
  }
}
