import { device } from "../platform";
import { create } from "zustand";
import { DemoProvider } from "../media/demo";
import { probe, signIn as jellyfinSignIn, tooOld } from "../media/jellyfin/api";
import { JellyfinProvider } from "../media/jellyfin/provider";
import { provider, setProvider } from "../media/provider";
import { useLikes } from "../likes";
import { LIKED_ID } from "../media/types";
import { useNav } from "../nav";
import { nativeBackend } from "../player/native";
import { StreamingEngine } from "../player/streaming";
import { webBackend } from "../player/web/backend";
import { startMediaSession } from "../player/web/mediaSession";
import { setEngine, setPlayable, silent, usePlayer } from "../player/store";
import { catchUp, closeDownloads, keepsLiked, openDownloads, refresh, refreshAll, setAllowed, isDownloaded, startFetching, stopFetching, useDownloads } from "../offline/downloads";
import { offlineProvider, withDownloads } from "../offline/provider";
import { load, save } from "../storage";
import { candidates, isPrivate } from "./address";
import { Connection, type ServerInfo } from "./connection";
import { discover, NetworkError, tokens } from "./transport";
import { isTauri } from "@tauri-apps/api/core";

/** What's remembered between runs. The token is in the system keychain instead. */
export interface SavedServer {
  kind: "jellyfin";
  id: string;
  name: string;
  version: string;
  mainAddress: string;
  /** The same server on the home network, found by listening for it. */
  homeAddress?: string;
  userId: string;
  userName: string;
}

interface SessionState {
  status: "starting" | "signedOut" | "offline" | "ready";
  /** Null while signed out or in the demo library. */
  server: SavedServer | null;
  /** The address in use. Covers are redrawn when it changes. */
  address: string | null;
  /** The server is out of reach, and the app shows what's downloaded. */
  away: boolean;
  /** Goes up each time the server is found, so covers that failed are tried again. */
  visits: number;
  /** Something to say on the sign-in or offline screen. */
  notice: string | null;
  /** False when the keychain refused, so the sign-in ends with this run. */
  kept: boolean;
}

export const useSession = create<SessionState>(() => ({
  status: "starting", server: null, address: null, away: false, visits: 0, notice: null, kept: true,
}));

let connection: Connection | null = null;
let current: JellyfinProvider | null = null;
let engine: StreamingEngine | null = null;
/** Counts sign-ins, so a slow start can't overwrite a newer one. */
let attempt = 0;

const account = (server: SavedServer) => `${server.kind}:${server.id}:${server.userId}`;

function clearApp() {
  usePlayer.getState().reset();
  useLikes.setState({ changed: {} });
  useNav.setState({ route: { name: "home" }, past: [], future: [] });
}

function remember(server: SavedServer | null) {
  save("server", server);
  useSession.setState({ server });
}

function forget(notice: string | null) {
  attempt++;
  const { server } = useSession.getState();
  if (server) void tokens.remove(account(server)).catch(() => {});
  connection = null;
  current = null;
  remember(null);
  clearApp();
  closeDownloads();
  useSession.setState({ status: "signedOut", address: null, away: false, notice });
}

function startEngine(): StreamingEngine {
  if (isTauri()) return new StreamingEngine(nativeBackend());
  startMediaSession();
  return new StreamingEngine(webBackend());
}

/** How long to look for the server at the start, when there are downloads to show instead. */
const PATIENCE = 4000;

async function open(server: SavedServer, token: string) {
  const mine = ++attempt;
  connection = null;
  await openDownloads(account(server));
  if (mine !== attempt) return;
  const found = new Connection(
    server.id, server.mainAddress, server.homeAddress, probe,
    (address, { name, version }) => {
      if (mine !== attempt) return;
      useSession.setState({ address });
      // The server may have been upgraded or renamed since last time.
      const saved = useSession.getState().server;
      if (saved && (saved.version !== version || saved.name !== name)) remember({ ...saved, name, version });
      const { status, away } = useSession.getState();
      if (status !== "ready" || away) arrive(server);
    },
    () => mine === attempt && useSession.getState().status === "ready" && !useSession.getState().away && leave(),
  );
  connection = found;
  current = new JellyfinProvider(server.name, found, server.userId, token, () => {
    if (mine === attempt) forget("Your sign-in has expired. Sign in again to continue.");
  });
  setEngine((engine ??= startEngine()));
  const located = found.locate();
  if (!hasDownloads()) return void (await located);
  // It goes on looking after this, and switches over when it finds it.
  const late = new Promise<false>((resolve) => setTimeout(() => resolve(false), PATIENCE));
  const answered = await Promise.race([located.then(() => true, () => false), late]);
  if (!answered && mine === attempt && useSession.getState().status !== "ready") leave();
}

const hasDownloads = () => useDownloads.getState().count > 0;

/** The server answered: at the start, or after a time without it. */
function arrive(server: SavedServer) {
  const mine = attempt;
  setProvider(withDownloads(current!));
  setPlayable(() => true);
  useSession.setState((s) => ({ status: "ready", away: false, visits: s.visits + 1, server: s.server ?? server, notice: null }));
  usePlayer.getState().refresh();
  void (async () => {
    if (!isTauri()) return;
    // First what happened here, or the server's older answer would undo it.
    if (await catchUp()) useLikes.setState((s) => ({ saved: s.saved + 1 }));
    const allowed = await provider.canDownload().catch(() => null);
    if (mine !== attempt || useSession.getState().away) return;
    if (allowed !== null) setAllowed(allowed);
    if (!useDownloads.getState().allowed) return;
    startFetching();
    await refreshAll();
  })();
}

/** The server is out of reach. Carry on with what's here, if there is anything. */
function leave() {
  if (!hasDownloads() || !current) return;
  stopFetching();
  setProvider(offlineProvider(useSession.getState().server?.name ?? current.serverName));
  setPlayable((track) => isDownloaded(track.id));
  useSession.setState({ status: "ready", away: true, notice: null });
  usePlayer.getState().refresh();
}

// Removing downloads while away changes what can play next.
useDownloads.subscribe((now, before) => {
  if (now.files !== before.files && useSession.getState().away) usePlayer.getState().refresh();
});

// Liking a song adds it to Liked songs, so if that's downloaded, it comes along.
useLikes.subscribe((now, before) => {
  if (now.saved === before.saved || !keepsLiked() || useSession.getState().away) return;
  void provider.getPlaylist(LIKED_ID).then(refresh).catch(() => {});
});

/** Picks up where the last run left off. */
export async function resume() {
  const server = load<SavedServer | null>("server", null);
  if (!server) return useSession.setState({ status: "signedOut" });
  useSession.setState({ status: "starting", server });
  try {
    const token = await tokens.load(account(server));
    if (!token) return forget("Sign in again to continue.");
    await open(server, token);
    void learnHome();
  } catch (error) {
    const notice = error instanceof NetworkError
      ? error.message
      : isTauri()
        ? `Sonara couldn't read your saved sign-in from this ${device}'s keychain.`
        : "Something went wrong while starting. Reload the page to try again.";
    useSession.setState({ status: "offline", notice });
  }
}

/** Secure pages can't call plain http, except on the home network in some browsers. */
const browserAllows = (address: string) =>
  isTauri() || location.protocol !== "https:" || address.startsWith("https:") || isPrivate(address);

/** Finds the server behind whatever was typed. */
export async function findServer(input: string): Promise<ServerInfo> {
  const list = candidates(input);
  if (!list.length) throw new Error("That doesn't look like an address. Try something like music.example.com.");
  const reachable = list.filter(browserAllows);
  if (!reachable.length) {
    throw new Error(
      "That server uses http. Browsers only let a secure site like this one talk to https servers. Set up https on the server, or use the Sonara desktop app.",
    );
  }
  // At home, the browser may stop to ask for permission. Leave time to answer.
  const patience = (address: string) => (!isTauri() && isPrivate(address) ? 60000 : 8000);
  const tries = reachable.map((address) => probe(address, patience(address)));
  tries.forEach((t) => t.catch(() => {}));
  let certificate = false;
  for (const attempted of tries) {
    try {
      const info = await attempted;
      if (tooOld(info.version)) {
        throw new Error(`${info.name} runs Jellyfin ${info.version}. Sonara needs 10.9 or newer.`);
      }
      return info;
    } catch (error) {
      if (!(error instanceof NetworkError)) throw error;
      certificate ||= error.reason === "certificate";
    }
  }
  throw new Error(
    certificate
      ? `A server answered, but its security certificate isn't trusted by this ${device}.`
      : isTauri()
        ? "No Jellyfin server answered there. Check the address, and that the server is on."
        : "No Jellyfin server answered there. Check the address, and that it starts with https. In a browser, plain http servers don't work.",
  );
}

export async function signIn(info: ServerInfo, username: string, password: string) {
  const { token, userId, userName } = await jellyfinSignIn(info.address, username, password);
  const server: SavedServer = {
    kind: "jellyfin", id: info.id, name: info.name, version: info.version,
    mainAddress: info.address, userId, userName,
  };
  clearApp();
  await open(server, token);
  remember(server);
  void learnHome();
  // Without a keychain the session still works. The server page says it isn't kept.
  void tokens.save(account(server), token).then(
    () => useSession.setState({ kept: true }),
    () => useSession.setState({ kept: false }),
  );
}

export async function signOut() {
  await current?.signOut().catch(() => {});
  forget(null);
}

export function openDemo() {
  attempt++;
  clearApp();
  closeDownloads();
  setPlayable(() => true);
  setProvider(new DemoProvider());
  setEngine(silent);
  useSession.setState({ status: "ready", server: null, address: null, away: false, notice: null });
}

/**
 * Notes the server's address on this network, if it's here. Only while the
 * main address works, so the two are known to be the same server.
 */
async function learnHome() {
  const { server } = useSession.getState();
  const here = connection;
  if (!server || !here || here.active !== here.main) return;
  const found = (await discover().catch(() => [])).find((s) => s.id === server.id);
  if (!found || found.address === here.main || !URL.canParse(found.address) || !isPrivate(found.address)) return;
  const latest = useSession.getState().server;
  if (here !== connection || !latest || latest.homeAddress === found.address) return;
  here.home = found.address;
  remember({ ...latest, homeAddress: found.address });
}

/** Coming home or leaving can go unnoticed, so look again at likely moments. */
export function watchNetwork(): () => void {
  let last = Date.now();
  const look = () => {
    last = Date.now();
    void connection?.locate().then(learnHome).catch(() => {});
  };
  const onFocus = () => Date.now() - last > 60_000 && look();
  // While it's away, keep trying. Nobody should have to press a button for this.
  const timer = setInterval(() => {
    const { status, away } = useSession.getState();
    if (away || status === "offline") look();
  }, 10_000);
  window.addEventListener("online", look);
  window.addEventListener("offline", look);
  window.addEventListener("focus", onFocus);
  return () => {
    clearInterval(timer);
    window.removeEventListener("online", look);
    window.removeEventListener("offline", look);
    window.removeEventListener("focus", onFocus);
  };
}
