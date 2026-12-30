import { isTauri } from "@tauri-apps/api/core";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Contours } from "../components/Contours";
import { hash } from "../random";
import { isPrivate } from "../server/address";
import type { ServerInfo } from "../server/connection";
import { findServer, openDemo, resume, signIn, signOut, useSession } from "../server/session";
import { discover, type FoundServer } from "../server/transport";

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

function Gate({ children }: { children: ReactNode }) {
  return (
    <main className="gate">
      <Contours seed={hash("gate")} feature={420} />
      <div className="gate-box">{children}</div>
    </main>
  );
}

export function SignIn() {
  const notice = useSession((s) => s.notice);
  const [address, setAddress] = useState("");
  const [server, setServer] = useState<ServerInfo | null>(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [nearby, setNearby] = useState<FoundServer[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void discover().then((list) => live && setNearby(list), () => {});
    return () => {
      live = false;
    };
  }, []);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (problem) {
      setError(message(problem));
    }
    setBusy(false);
  };

  const connect = (target: string) => run(async () => setServer(await findServer(target)));
  const problem = <p className="problem" role="alert">{error}</p>;

  if (server) {
    const exposed = server.address.startsWith("http:") && !isPrivate(server.address);
    return (
      <Gate>
        <h1>{server.name}</h1>
        <p className="gate-lead">{server.address}</p>
        {exposed && (
          <p className="warning">
            This address isn't encrypted, so your password and music would cross the internet in the open. Set up https
            on the server if you can.
          </p>
        )}
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); void run(() => signIn(server, username.trim(), password)); }}>
          <label>Username
            <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoFocus required />
          </label>
          <label>Password
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" enterKeyHint="go" />
          </label>
          {problem}
          <div className="gate-actions">
            <button className="button" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
            <button type="button" className="quiet" onClick={() => { setServer(null); setPassword(""); setError(null); }}>Use a different server</button>
          </div>
        </form>
      </Gate>
    );
  }

  return (
    <Gate>
      <h1>Connect to your music</h1>
      <p className="gate-lead">{notice ?? "Enter the address you use to open Jellyfin."}</p>
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); void connect(address); }}>
        <label>Server address
          <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="music.example.com" spellCheck={false} autoCapitalize="none" autoCorrect="off" inputMode="url" enterKeyHint="go" autoFocus required />
        </label>
        {problem}
        <div className="gate-actions">
          <button className="button" disabled={busy}>{busy ? "Connecting…" : "Connect"}</button>
          <button type="button" className="quiet" onClick={openDemo}>Look around with a demo library</button>
        </div>
      </form>
      {!isTauri() && (
        <p className="gate-note">
          Your browser talks straight to your server. Your password and music never pass through this site, and your
          sign-in is stored only on this device.
        </p>
      )}
      {nearby.length > 0 && (
        <section className="nearby">
          <h2>On this network</h2>
          <ul>{nearby.map((s) => (
            <li key={s.id}>
              <button disabled={busy} onClick={() => { setAddress(s.address); void connect(s.address); }}>
                <span className="name">{s.name}</span><span className="sub">{s.address}</span>
              </button>
            </li>
          ))}</ul>
        </section>
      )}
    </Gate>
  );
}

export function Offline() {
  const { server, notice } = useSession();
  return (
    <Gate>
      <h1>Can't connect to {server?.name}</h1>
      <p className="gate-lead">{notice}</p>
      <div className="gate-actions">
        <button className="button" onClick={() => void resume()}>Try again</button>
        <button className="quiet" onClick={() => void signOut()}>Sign out</button>
      </div>
    </Gate>
  );
}

