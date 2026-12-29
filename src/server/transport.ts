import { device } from "../platform";
import { convertFileSrc, invoke, isTauri } from "@tauri-apps/api/core";

/** Requests, covers and saved sign-ins: by Rust in the desktop app, by the browser on the web. */

export interface Reply {
  status: number;
  url: string;
  body: unknown;
}

export interface RequestOptions {
  method?: "GET" | "POST" | "DELETE";
  authorization?: string;
  body?: unknown;
  timeoutMs?: number;
}

export type Reason = "timeout" | "certificate" | "unreachable";

/** The server never answered. Different from an answer that says no. */
export class NetworkError extends Error {
  constructor(readonly reason: Reason) {
    super(
      {
        timeout: "The server took too long to answer.",
        certificate: `The server's security certificate isn't trusted by this ${device}.`,
        unreachable: "The server can't be reached.",
      }[reason],
    );
  }
}

export async function request(url: string, options: RequestOptions = {}): Promise<Reply> {
  const { method = "GET", authorization, body, timeoutMs = 20000 } = options;
  if (isTauri()) {
    try {
      return await invoke<Reply>("http_request", { method, url, authorization, body, timeoutMs });
    } catch (reason) {
      throw new NetworkError(reason === "timeout" || reason === "certificate" ? reason : "unreachable");
    }
  }
  const headers: Record<string, string> = { Accept: "application/json" };
  if (authorization) headers.Authorization = authorization;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  try {
    const response = await fetch(url, {
      method, headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      // An empty or non-JSON answer. The status says enough.
    }
    return { status: response.status, url: response.url, body: json };
  } catch (error) {
    throw new NetworkError((error as Error).name === "TimeoutError" ? "timeout" : "unreachable");
  }
}

export const imageSrc = (url: string) => (isTauri() ? convertFileSrc(url, "cover") : url);

export interface FoundServer {
  id: string;
  name: string;
  address: string;
}

export async function discover(): Promise<FoundServer[]> {
  if (!isTauri()) return [];
  const list = await invoke<{ Id?: string; Name?: string; Address?: string }[]>("discover_servers");
  return list.flatMap((s) =>
    s.Id && s.Address ? [{ id: s.Id, name: s.Name || s.Address, address: s.Address }] : [],
  );
}

/** A website has no keychain, so there the token is kept in the browser's storage for this site. */
export const tokens = {
  async save(account: string, token: string) {
    if (isTauri()) await invoke("token_save", { account, token });
    else localStorage.setItem(account, token);
  },
  async load(account: string): Promise<string | null> {
    return isTauri() ? invoke<string | null>("token_load", { account }) : localStorage.getItem(account);
  },
  async remove(account: string) {
    if (isTauri()) await invoke("token_delete", { account });
    else localStorage.removeItem(account);
  },
};
