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
  invoke("http_request", { method: "POST", url: `${SERVER}/Tour/${what}`, body, timeoutMs: 400000 });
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

const frames = async (n: number) => {
  for (; n > 0; n--) await new Promise(requestAnimationFrame);
};

/** Touches the screen for real, and makes sure nothing but the lists moved. `bounces` when they should give a little. */
async function touching(name: string, steps: object[], then?: () => Promise<void>, bounces = false) {
  const top = () => document.querySelector(".titlebar")!.getBoundingClientRect().top;
  let moved = 0, above = 0, below = 0, scrolled = 0, going = true;
  const watch = () => {
    const main = document.querySelector(".main");
    moved = Math.max(moved, Math.abs(top()), Math.abs(scrollY), visualViewport!.offsetTop, innerHeight - visualViewport!.height);
    if (main) {
      above = Math.max(above, -main.scrollTop);
      below = Math.max(below, main.scrollTop + main.clientHeight - main.scrollHeight);
      scrolled = Math.max(scrolled, main.scrollTop);
    }
    if (going) requestAnimationFrame(watch);
  };
  watch();
  await tell("touch", { steps });
  await then?.();
  going = false;
  await check(name, moved < 1 && (!bounces || above > 5), { moved, above, below, scrolled });
}

async function run() {
  await find(".gate input");
  await check("screen", true, {
    size: [innerWidth, innerHeight], agent: navigator.userAgent, top: getComputedStyle(document.querySelector(".titlebar")!).paddingTop,
  });
  await picture("1-sign-in");
  await touching("keyboard on the sign-in page", [{ tapOn: { point: "50%,39%" } }, { waitForAnimationToEnd: { timeout: 3000 } }], async () => {
    for (let i = 0; i < 100 && !document.documentElement.style.getPropertyValue("--keyboard"); i++) await wait(100);
    await picture("1b-keyboard");
    const keyboard = document.documentElement.style.getPropertyValue("--keyboard");
    await check("keyboard is open", document.activeElement instanceof HTMLInputElement && parseFloat(keyboard) > 100, { keyboard, focus: document.activeElement?.tagName });
  });
  type(await find(".gate input"), SERVER);
  await tap(".button", "Connect");
  type(await find("input[autocomplete=username]"), "jack");
  type(await find("input[type=password]"), "x");
  await tap(".button", "Sign in");
  await find(".tile-main");
  await picture("2-home");
  const down = { swipe: { start: "50%,30%", end: "50%,80%", duration: 400 } }, up = { swipe: { start: "50%,80%", end: "50%,30%", duration: 300 } };
  await touching("pulling Home down and past its end", [down, down, up, up, up, up, up, down], undefined, true);
  await touching("keyboard in search", [{ tapOn: { point: "60%,10%" } }, { inputText: "fold" }, { waitForAnimationToEnd: { timeout: 3000 } }], async () => {
    await picture("2b-search");
  });
  (document.activeElement as HTMLElement).blur();
  await tap(".phone-tabs button", "Home");

  // A server that takes its time.
  await tell("slow", { ms: 1500 });
  await tap(".phone-tabs button", "Library");
  await wait(2500);
  let flashes = 0;
  const watch = new MutationObserver(() => document.querySelector(".main .library-row") && flashes++);
  await tap(".phone-tabs button", "Home");
  watch.observe(document.querySelector(".middle")!, { childList: true, subtree: true });
  await frames(3);
  await check("Home is there at once, without a flash of Library", !!document.querySelector(".main .tile-main") && !flashes, { flashes });
  watch.disconnect();
  await tap(".card-main", "Glasshouse");
  await frames(3);
  await check("an album shows its name at once", document.querySelector("h1")?.textContent === "Glasshouse", document.querySelector("h1")?.textContent);
  await wait(400);
  await tell("picture", { name: "2c-loading" });
  await tell("slow", { ms: 0 });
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
  const isOpen = () => !!document.querySelector(".player-open.is-open");
  await touching("touching the bar", [{ tapOn: { point: "35%,86%" } }], async () => {
    await check("the player opens", isOpen());
    await picture("5-player");
  });
  await touching("pulling the player down", [{ swipe: { start: "50%,25%", end: "50%,80%", duration: 300 } }], async () => {
    await check("the player closes", !isOpen());
  });

  // Paused, the phone's sound belongs to other apps.
  const sound = () => invoke<string[]>("sound_history");
  const album = usePlayer.getState();
  album.playFrom(album.order, 0, album.source!);
  await wait(3000);
  usePlayer.getState().toggle();
  await wait(2500);
  const paused = usePlayer.getState().positionMs;
  const quiet = await sound();
  await check("lets go of the sound when paused", !usePlayer.getState().playing && quiet.at(-1) === "released true", quiet);
  // Another app comes and goes meanwhile. Sonara must not take the sound back.
  await tell("leave", { seconds: 6 });
  await wait(12000);
  const after = await sound();
  await check("leaves it alone while paused", after.length === quiet.length, after);
  usePlayer.getState().toggle();
  await wait(2500);
  const again = await sound(), later = usePlayer.getState();
  await check("takes it again to play", again.at(-1) === "claimed true", again);
  await check("goes on from the same place", later.playing && later.positionMs > paused + 500 && later.positionMs < paused + 3500, { paused, now: later.positionMs, notice: later.notice });
  await tap(".download", "Download");
  await wait(3000);
  await check("downloads", !!document.querySelector(".download.done"), document.querySelector<HTMLElement>(".download")?.innerText);
  await picture("6-downloaded");
  await tap(".phone-tabs button", "Home");
  await tap(".tile-main", "Morning coffee");
  await tap(".shuffle");
  await wait(2000);
  const { shuffle, source: list, order: mixed, original } = usePlayer.getState();
  await check("shuffles a playlist", shuffle && list?.title === "Morning coffee" && mixed.length === original.length && usePlayer.getState().playing, { list: list?.title, order: mixed.map((t) => t.title) });
  await picture("6b-shuffled");
  await tap(".shuffle");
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
