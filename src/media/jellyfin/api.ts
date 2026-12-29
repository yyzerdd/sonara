import { device, isMobileApp } from "../../platform";
import type { ServerInfo } from "../../server/connection";
import { NetworkError, request } from "../../server/transport";
import { load, save } from "../../storage";
import { isTauri } from "@tauri-apps/api/core";
import { version } from "../../../package.json";

/** Jellyfin's own shapes, limited to what Sonara reads. Checked against 12.4. */
export interface Item {
  Id: string;
  Name?: string;
  Type?: string;
  MediaType?: string;
  Overview?: string;
  RunTimeTicks?: number;
  ProductionYear?: number;
  IndexNumber?: number;
  ParentIndexNumber?: number;
  ChildCount?: number;
  Album?: string;
  AlbumId?: string;
  AlbumPrimaryImageTag?: string;
  AlbumArtist?: string;
  AlbumArtists?: { Id: string; Name?: string }[];
  ArtistItems?: { Id: string; Name?: string }[];
  ImageTags?: Record<string, string>;
  ImageBlurHashes?: Record<string, Record<string, string>>;
  UserData?: { IsFavorite?: boolean };
}

/** The oldest version with the addresses Sonara uses. There is no newest. */
const OLDEST = [10, 9];

export function deviceId(): string {
  const saved = load<string | null>("deviceId", null);
  if (saved) return saved;
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  save("deviceId", id);
  return id;
}

/**
 * The only sign-in header Jellyfin 12 accepts by default. X-Emby-Token,
 * X-Emby-Authorization and ?api_key= are switched off there.
 */
export function authorization(token?: string): string {
  const browser = /Firefox/.test(navigator.userAgent) ? "Firefox" : /Edg\//.test(navigator.userAgent) ? "Edge" : /Chrome|CriOS/.test(navigator.userAgent) ? "Chrome" : /Safari/.test(navigator.userAgent) ? "Safari" : "Browser";
  const system = !isTauri() ? browser : isMobileApp ? (device === "phone" ? "Android" : device) : /Windows/.test(navigator.userAgent) ? "Windows" : /Linux/.test(navigator.userAgent) ? "Linux" : "Desktop";
  const parts: Record<string, string> = { Client: "Sonara", Device: system, DeviceId: deviceId(), Version: version };
  if (token) parts.Token = token;
  return "MediaBrowser " + Object.entries(parts).map(([k, v]) => `${k}="${encodeURIComponent(v)}"`).join(", ");
}

/** Asks an address whether it's a Jellyfin server, and which one. */
export async function probe(address: string, timeoutMs: number): Promise<ServerInfo> {
  const suffix = "/System/Info/Public";
  const reply = await request(address + suffix, { timeoutMs });
  const info = reply.body as { Id?: string; ServerName?: string; Version?: string } | null;
  if (reply.status !== 200 || !info?.Id || !info.Version) throw new NetworkError("unreachable");
  return {
    id: info.Id,
    name: info.ServerName || new URL(address).host,
    version: info.Version,
    // A proxy may have sent us from http to https. Keep where we landed.
    address: reply.url.endsWith(suffix) ? reply.url.slice(0, -suffix.length) : address,
  };
}

export function tooOld(serverVersion: string): boolean {
  const [major = 0, minor = 0] = serverVersion.split(".").map(Number);
  return major < OLDEST[0] || (major === OLDEST[0] && minor < OLDEST[1]);
}

export interface SignedIn {
  token: string;
  userId: string;
  userName: string;
}

export async function signIn(address: string, username: string, password: string): Promise<SignedIn> {
  const { status, body } = await request(`${address}/Users/AuthenticateByName`, {
    method: "POST",
    authorization: authorization(),
    body: { Username: username, Pw: password },
  });
  if (status === 401) throw new Error("That username or password isn't right.");
  if (status === 403) throw new Error("This account isn't allowed to sign in from here. Check its settings in Jellyfin.");
  const result = body as { AccessToken?: string; User?: { Id: string; Name?: string } } | null;
  if (status !== 200 || !result?.AccessToken || !result.User) {
    throw new Error(`The server couldn't sign you in (error ${status}).`);
  }
  return { token: result.AccessToken, userId: result.User.Id, userName: result.User.Name || username };
}
