import type { Backend, Command, News } from "../streaming";
import workletUrl from "./worklet.js?url&no-inline";

/**
 * Playback in a browser: a worker decodes, an audio worklet plays, and this
 * introduces them to each other.
 */
export function webBackend(): Backend {
  const context = new AudioContext({ latencyHint: "playback" });
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  let listener: (news: News) => void = () => {};
  let speaker: MessagePort | null = null;
  let playing = false;
  let level = 0;
  /** The song last loaded. */
  let lastId = 0;
  let broken = false;

  // Plays through a phone's silent switch, and keeps going when it's locked.
  const session = (navigator as { audioSession?: { type: string } }).audioSession;
  if (session) session.type = "playback";

  // Browsers keep sound off until the page is clicked or a key is pressed.
  const unlock = () => {
    if (context.state !== "running") void context.resume().catch(() => {});
  };
  for (const event of ["pointerdown", "pointerup", "keydown"]) window.addEventListener(event, unlock, true);
  // A phone call or another app can take the sound away. Take it back after.
  document.addEventListener("visibilitychange", () => playing && unlock());

  const fail = () => {
    broken = true;
    listener({ type: "failed", id: lastId, reason: "device" });
  };
  worker.onerror = fail;
  worker.onmessage = fail;

  void context.audioWorklet.addModule(workletUrl).then(() => {
    const node = new AudioWorkletNode(context, "player", { numberOfInputs: 0, outputChannelCount: [2] });
    node.connect(context.destination);
    speaker = node.port;
    speaker.onmessage = ({ data }: MessageEvent<News>) => listener({ ...data, id: data.id ?? lastId });
    speaker.postMessage({ type: "volume", level });
    speaker.postMessage({ type: "playing", on: playing });
    const { port1, port2 } = new MessageChannel();
    speaker.postMessage({ type: "worker", port: port1 }, [port1]);
    worker.postMessage({ type: "start", port: port2, rate: context.sampleRate }, [port2]);
  }, fail);

  return {
    send(command: Command) {
      switch (command.name) {
        case "audio_play":
        case "audio_pause":
          playing = command.name === "audio_play";
          if (playing) unlock();
          speaker?.postMessage({ type: "playing", on: playing });
          break;
        case "audio_volume":
          // Ears hear loudness on a curve, so the slider follows one.
          level = Math.min(1, Math.max(0, command.volume)) ** 2;
          speaker?.postMessage({ type: "volume", level });
          break;
        default:
          if (command.name === "audio_stop") {
            playing = false;
            speaker?.postMessage({ type: "playing", on: false });
          }
          if (command.name === "audio_load") {
            lastId = command.song.id;
            if (broken) fail();
          }
          worker.postMessage(command);
      }
    },
    onNews(next) {
      listener = next;
    },
  };
}
