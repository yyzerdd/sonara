import { version } from "../../package.json";
import { isTauri } from "@tauri-apps/api/core";
import { signOut, useSession } from "../server/session";

export function Server() {
  const server = useSession((s) => s.server);
  const kept = useSession((s) => s.kept);

  if (!server) {
    return (
      <div className="page settings">
        <h1>Demo library</h1>
        <p className="note">These artists are made up. Connect to Jellyfin to see your own music.</p>
        <button className="button" onClick={() => void signOut()}>Connect to a server</button>
      </div>
    );
  }

  return (
    <div className="page settings">
      <h1>{server.name}</h1>
      <dl>
        <dt>Signed in as</dt><dd>{server.userName}</dd>
        <dt>Server</dt><dd>Jellyfin {server.version}</dd>
        <dt>Address</dt><dd>{server.mainAddress}</dd>
        <dt>Sonara</dt><dd>{version}</dd>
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
      <button className="quiet sign-out" onClick={() => void signOut()}>Sign out</button>
    </div>
  );
}
