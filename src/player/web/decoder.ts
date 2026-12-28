import wasmUrl from "./decoder.wasm?url&no-inline";

interface Exports {
  memory: WebAssembly.Memory;
  out_ptr(): number;
  out_len(): number;
  source_new(): number;
  source_start(source: number, length: number, ranges: number): void;
  source_room(source: number, at: number, count: number): number;
  source_wrote(source: number, at: number, count: number): void;
  source_finish(source: number, length: number): void;
  source_missing(source: number, from: number): number;
  source_wanted(source: number): number;
  source_has(source: number, at: number, count: number): number;
  source_free(source: number): void;
  decoder_open(source: number, seekMs: number, totalMs: number): number;
  decoder_rate(decoder: number): number;
  decoder_ready(decoder: number): number;
  decoder_place(decoder: number): number;
  decoder_free(decoder: number): void;
  decode(decoder: number, converter: number): number;
  converter_new(from: number, to: number): number;
  converter_fits(converter: number, from: number, to: number): number;
  converter_owed(converter: number): number;
  converter_finish(converter: number): void;
  converter_free(converter: number): void;
}

/** Results from `open` and `decode` that aren't a success. */
export const NEEDS_DATA = -1;
export const UNPLAYABLE = -2;

/** The WebAssembly built from web-decoder/, with readable names. */
export class Decoder {
  private constructor(private readonly wasm: Exports) {}

  static async load(): Promise<Decoder> {
    const response = await fetch(wasmUrl);
    if (!response.ok) throw new Error("The decoder didn't load.");
    const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), {});
    return new Decoder(instance.exports as unknown as Exports);
  }

  sourceNew = () => this.wasm.source_new();
  sourceStart = (s: number, length: number, ranges: boolean) => this.wasm.source_start(s, length, ranges ? 1 : 0);
  sourceFinish = (s: number, length: number) => this.wasm.source_finish(s, length);
  sourceMissing = (s: number, from: number) => this.wasm.source_missing(s, from);
  sourceWanted = (s: number) => this.wasm.source_wanted(s);
  sourceHas = (s: number, at: number, count: number) => this.wasm.source_has(s, at, count) !== 0;
  sourceFree = (s: number) => this.wasm.source_free(s);

  sourceWrite(s: number, at: number, bytes: Uint8Array) {
    const place = this.wasm.source_room(s, at, bytes.length) >>> 0;
    // Taken after making room, which can move the memory.
    new Uint8Array(this.wasm.memory.buffer).set(bytes, place);
    this.wasm.source_wrote(s, at, bytes.length);
  }

  open = (s: number, seekMs: number, totalMs: number) => this.wasm.decoder_open(s, seekMs, totalMs);
  rate = (d: number) => this.wasm.decoder_rate(d);
  ready = (d: number) => this.wasm.decoder_ready(d) !== 0;
  place = (d: number) => this.wasm.decoder_place(d);
  free = (d: number) => this.wasm.decoder_free(d);

  converterNew = (from: number, to: number) => this.wasm.converter_new(from, to);
  converterFits = (c: number, from: number, to: number) => this.wasm.converter_fits(c, from, to) !== 0;
  converterOwed = (c: number) => this.wasm.converter_owed(c);
  converterFree = (c: number) => this.wasm.converter_free(c);

  /** 1 for more to come, 0 at the end, or a negative result. */
  decode(d: number, c: number): { result: number; samples: Float32Array<ArrayBuffer> } {
    const result = this.wasm.decode(d, c);
    return { result, samples: this.taken() };
  }

  converterFinish(c: number): Float32Array<ArrayBuffer> {
    this.wasm.converter_finish(c);
    return this.taken();
  }

  /** A copy, since the next call reuses the original. */
  private taken(): Float32Array<ArrayBuffer> {
    return new Float32Array(this.wasm.memory.buffer as ArrayBuffer, this.wasm.out_ptr() >>> 0, this.wasm.out_len()).slice();
  }
}
