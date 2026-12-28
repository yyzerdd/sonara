import { invoke, isTauri } from "@tauri-apps/api/core";
import { version } from "../../package.json";
import { signOut, useSession } from "../server/session";
import { change, useSettings } from "../settings";
import { useLoad } from "../useLoad";

function Switch({ label, note, on, onChange }: { label: string; note: string; on: boolean; onChange(on: boolean): void }) {
  return (
    <button className="switch" role="switch" aria-checked={on} onClick={() => onChange(!on)}>
      <span>
        <span className="name">{label}</span>
        <span className="switch-note">{note}</span>
      </span>
      <i />
    </button>
  );
}

function Discord() {
  const on = useSettings((s) => s.discord);
  const { data: available } = useLoad("discord", async () => isTauri() && (await invoke<boolean>("discord_available")));
  if (!available) return null;
  return (
    <section>
      <h2>Discord</h2>
      <Switch
        label="Show what I'm playing on Discord" on={on} onChange={(discord) => change({ discord })}
        note="Shares the song, artist and album while music plays and Discord is open on this computer. Your server's address is never shared."
      />
    </section>
  );
}

function Account() {
  const server = useSession((s) => s.server);
  const kept = useSession((s) => s.kept);

  if (!server) {
    return (
      <section>
        <h2>Demo library</h2>
        <p className="note">These artists are made up. Connect to Jellyfin to see your own music.</p>
        <button className="button" onClick={() => void signOut()}>Connect to a server</button>
      </section>
    );
  }
  return (
    <section>
      <h2>{server.name}</h2>
      <dl>
        <dt>Signed in as</dt><dd>{server.userName}</dd>
        <dt>Server</dt><dd>Jellyfin {server.version}</dd>
        <dt>Address</dt><dd>{server.mainAddress}</dd>
      </dl>
      {!kept && (
        <p className="warning">
          {isTauri()
            ? "This computer's keychain didn't save your sign-in, so Sonara will ask again next time. On Linux, check that KWallet or GNOME Keyring is running."
            : "This browser didn't save your sign-in, so Sonara will ask again next time. Private windows often do this."}
        </p>
      )}
      {!isTauri() && (
        <p className="note">
          Your sign-in is stored only in this browser. On a shared computer, sign out when you're done.
        </p>
      )}
      <button className="quiet" onClick={() => void signOut()}>Sign out</button>
    </section>
  );
}

export function Settings() {
  return (
    <div className="page settings">
      <h1>Settings</h1>
      <Discord />
      <Account />
      <p className="version">Sonara {version}</p>
    </div>
  );
}
