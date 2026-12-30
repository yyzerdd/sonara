import { device, isDesktopApp, isMobileApp, openSongMenu } from "../platform";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { version } from "../../package.json";
import { RemoveButton } from "../components/DownloadButton";
import { count, size } from "../format";
import { removeAll, useDownloads } from "../offline/downloads";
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
  const { data: available } = useLoad("discord", async () => isDesktopApp && (await invoke<boolean>("discord_available")));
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

function Downloads() {
  const { account, allowed, count: here, bytes, waiting, problem } = useDownloads();
  const away = useSession((s) => s.away);
  if (!account) return null;
  return (
    <section>
      <h2>Downloads</h2>
      {here > 0 && <p className="note strong">{count(here, "song")} on this {device}, {size(bytes)}</p>}
      {waiting > 0 && allowed && <p className="note">{count(waiting, "song")} left to download{away ? ", once your server is back" : ""}.</p>}
      <p className="note">
        {allowed
          ? `Downloaded music plays without a connection. Use the Download button on an album or playlist, or ${openSongMenu}. Downloaded playlists stay up to date by themselves.`
          : "This account isn't allowed to download from this server. Whoever runs the server can change that in Jellyfin's user settings."}
      </p>
      {problem && <p className="warning">{problem}</p>}
      {here + waiting > 0 && <RemoveButton className="quiet" label="Remove all downloads" ask="Remove them all? Click again" onRemove={removeAll} />}
    </section>
  );
}

function Account() {
  const server = useSession((s) => s.server);
  const kept = useSession((s) => s.kept);
  const downloads = useDownloads((s) => s.count);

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
            ? `This ${device}'s keychain didn't save your sign-in, so Sonara will ask again next time.${isMobileApp ? "" : " On Linux, check that KWallet or GNOME Keyring is running."}`
            : "This browser didn't save your sign-in, so Sonara will ask again next time. Private windows often do this."}
        </p>
      )}
      {!isTauri() && (
        <p className="note">
          Your sign-in is stored only in this browser. On a shared computer, sign out when you're done.
        </p>
      )}
      {downloads > 0 && <p className="note">Signing out leaves your downloads on this {device} for when you sign in again. To free the space, remove them first.</p>}
      <button className="quiet" onClick={() => void signOut()}>Sign out</button>
    </section>
  );
}

export function Settings() {
  return (
    <div className="page settings">
      <h1>Settings</h1>
      <Downloads />
      <Discord />
      <Account />
      <p className="version">Sonara {version}</p>
    </div>
  );
}
