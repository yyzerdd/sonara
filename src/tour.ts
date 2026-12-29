import { invoke } from "@tauri-apps/api/core";
import { usePlayer } from "./player/store";

/**
 * Finds its own way around the app in the iPhone simulator, where nothing can
 * press buttons for it. Only in builds made with `vite build --mode tour`.
 * tests/iphone/server.mjs is on the other end.
 */
const SERVER = "http://127.0.0.1:8096";

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const tell = (what: string, body: object = {}) =>
  invoke("http_request", { method: "POST", url: `${SERVER}/Tour/${what}`, body, timeoutMs: 30000 });
const check = (name: string, ok: boolean, detail?: unknown) => tell("check", { name, ok, detail });

async function find(selector: string, text = ""): Promise<HTMLElement> {
  for (let i = 0; i < 100; i++) {
    const found = [...document.querySelectorAll<HTMLElement>(selector)].find((e) => e.innerText.includes(text));
    if (found) return found;
    await wait(100);
  }
  throw new Error(`No ${selector} ${text}. Page: ${document.body.innerText.slice(0, 300)}`);
}
const tap = async (selector: string, text = "") => (await find(selector, text)).click();
async function picture(name: string) {
  await wait(900);
  await tell("picture", { name });
}
function type(input: HTMLElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function run() {
  await find(".gate input");
  await check("screen", true, {
    size: [innerWidth, innerHeight], agent: navigator.userAgent, top: getComputedStyle(document.querySelector(".titlebar")!).paddingTop,
  });
  await picture("1-sign-in");
  type(await find(".gate input"), SERVER);
  await tap(".button", "Connect");
  type(await find("input[autocomplete=username]"), "jack");
  type(await find("input[type=password]"), "x");
  await tap(".button", "Sign in");
  await find(".tile");
  await picture("2-home");
  await tap(".phone-tabs button", "Library");
  await find(".library-row");
  await picture("3-library");
  await tap(".phone-tabs button", "Home");
  await tap(".tile-main", "Signal Fires");
  await find("tbody tr");
  await tap("tbody tr", "Harbour Lights");
  await wait(4000);
  const { positionMs, playing, notice } = usePlayer.getState();
  await check("plays", playing && positionMs > 1000, { positionMs, playing, notice });
  await picture("4-album");
  await tap(".now-cover");
  await picture("5-player");
  await tap(".player-close");
  await tap(".download", "Download");
  await wait(3000);
  await check("downloads", !!document.querySelector(".download.done"), document.querySelector<HTMLElement>(".download")?.innerText);
  await picture("6-downloaded");
  await tap(".phone-tabs button", "Queue");
  await picture("7-queue");
  await tap(".phone-tabs button", "Library");
  await tap(".server-name");
  await find(".settings");
  await picture("8-settings");
  const warning = document.querySelector<HTMLElement>(".settings .warning")?.innerText;
  await check("sign-in is kept", !warning, warning);

  // Songs of twelve seconds. Away for longer than the two it had ready.
  const { order, source, playFrom } = usePlayer.getState();
  playFrom(order, 0, source!);
  await wait(500);
  const before = Date.now();
  await tell("leave", { seconds: 45 });
  let longest = 0;
  for (let last = Date.now(); Date.now() - before < 52000; ) {
    await wait(250);
    longest = Math.max(longest, Date.now() - last);
    last = Date.now();
  }
  const { current, playing: still } = usePlayer.getState();
  await check("music goes on in the background", still, { song: current?.title, longestPauseOfPageMs: longest });
  await picture("9-back");
  await tell("done");
}

run().catch(async (error: unknown) => {
  await check("tour", false, String(error));
  await picture("stuck");
  await tell("done");
});
