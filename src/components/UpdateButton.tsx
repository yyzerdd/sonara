import { Download } from "lucide-react";
import { installUpdate, useUpdate } from "../updates";

/** Shows up beside the window buttons only when there's something to install. */
export function UpdateButton() {
  const { version, progress } = useUpdate();
  if (!version) return null;
  const busy = progress !== null;
  const label = busy ? `Downloading ${version}` : `Update to ${version}. Sonara will restart.`;
  return (
    <button className="icon-button update" aria-label={label} title={label} disabled={busy} onClick={() => void installUpdate()}>
      {busy && (
        <svg className="update-ring" viewBox="0 0 34 34" aria-hidden="true">
          <circle cx="17" cy="17" r="15" pathLength="1" strokeDasharray={`${Math.max(0.03, progress)} 1`} />
        </svg>
      )}
      <Download size={18} />
    </button>
  );
}
