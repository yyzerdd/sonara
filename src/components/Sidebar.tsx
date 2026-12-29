import { CloudOff, Settings, Volume2 } from "lucide-react";
import { useState } from "react";
import { collectionKey, open } from "../collections";
import { count } from "../format";
import { useLikes } from "../likes";
import { provider } from "../media/provider";
import { DOWNLOADS_ID } from "../media/types";
import type { CollectionSummary, Library } from "../media/types";
import { useNav } from "../nav";
import { downloadsEntry, useDownloads } from "../offline/downloads";
import { usePlayer } from "../player/store";
import { useSession } from "../server/session";
import { load, save } from "../storage";
import { useLoad } from "../useLoad";
import { Cover } from "./Cover";

const TABS = ["playlists", "albums", "artists"] as const;
type Tab = (typeof TABS)[number];
const NAMES: Record<Tab, string> = { playlists: "Playlists", albums: "Albums", artists: "Artists" };

const NARROW = 76;
const MIN = 230;
const MAX = 420;

function detail(item: CollectionSummary) {
  if (item.type === "playlist") return item.trackCount === undefined ? "Playlist" : count(item.trackCount, "song");
  return item.type === "album" ? item.artistName : "Artist";
}

function DownloadsDetail() {
  const { allowed, count: here, waiting } = useDownloads();
  const away = useSession((s) => s.away);
  return waiting && allowed && !away ? `Downloading, ${waiting} left` : count(here, "song");
}

function Row({ item }: { item: CollectionSummary }) {
  const here = useNav((s) => s.route.name === item.type && "id" in s.route && s.route.id === item.id);
  const active = usePlayer((s) => s.source?.key === collectionKey(item));
  const playing = usePlayer((s) => s.playing);
  return (
    <li>
      <button
        className={`library-row ${here ? "open" : ""} ${active ? "active" : ""}`} title={item.title}
        aria-current={here ? "page" : undefined} onClick={() => open(item)}
      >
        <Cover artwork={item.artwork} round={item.type === "artist"} />
        <span className="library-text">
          <span className="name">{item.title}</span>
          <span className="sub">{item.id === DOWNLOADS_ID ? <DownloadsDetail /> : detail(item)}</span>
        </span>
        {active && playing && <Volume2 className="library-playing" size={16} aria-label="Playing" />}
      </button>
    </li>
  );
}

/** `page` fills the screen instead of sitting at the side. */
export function Sidebar({ page = false }: { page?: boolean }) {
  const [tab, setTab] = useState<Tab>(() => load("libraryTab", "playlists"));
  const [width, setWidth] = useState<number>(() => load("sidebarWidth", 288));
  const saved = useLikes((s) => s.saved);
  const away = useSession((s) => s.away);
  const here = useDownloads((s) => s.count);
  const waiting = useDownloads((s) => s.waiting);
  const account = useSession((s) => s.server?.userId ?? "demo");
  const { data, error } = useLoad<Library>(`library ${saved} ${away} ${away ? here : 0}`, () => provider.getLibrary(), { place: `library ${account} ${away}`, keep: true });
  const go = useNav((s) => s.go);
  const narrow = !page && width === NARROW;

  const resize = (value: number) => {
    const next = value < (NARROW + MIN) / 2 ? NARROW : Math.min(MAX, Math.max(MIN, value));
    setWidth(next);
    save("sidebarWidth", next);
  };

  let items: CollectionSummary[] = data?.[tab] ?? [];
  // Right after Liked songs, which is first when it's there.
  if (tab === "playlists" && data && here + waiting > 0) {
    const at = data.playlists[0]?.artwork.kind === "liked" ? 1 : 0;
    items = [...items.slice(0, at), downloadsEntry(here), ...items.slice(at)];
  }
  return (
    <nav className={`sidebar ${narrow ? "narrow" : ""} ${page ? "sidebar-page" : ""}`} style={page ? undefined : { width }} aria-label="Library">
      {!narrow && (
        <div className="tabs" role="tablist">
          {TABS.map((name) => (
            <button key={name} role="tab" aria-selected={tab === name}
              onClick={() => { setTab(name); save("libraryTab", name); }}>
              {NAMES[name]}
            </button>
          ))}
        </div>
      )}
      <ul className="library-list scroll">
        {!data && !error && Array.from({ length: 9 }, (_, i) => (
          <li className="bone-row" key={i}><span className="bone bone-cover" />{!narrow && <span><span className="bone bone-text" style={{ width: `${45 + ((i * 17) % 35)}%` }} /><span className="bone bone-text" style={{ width: "30%" }} /></span>}</li>
        ))}
        {items.map((item) => <Row key={item.id} item={item} />)}
        {error && !narrow && <li className="note">Couldn't load your library. {error}</li>}
      </ul>
      <button className="server-name" aria-label={`Settings, ${provider.serverName}${away ? ", offline" : ""}`}
        title={away ? "Your server can't be reached. Showing your downloads until it's back." : "Settings"} onClick={() => go({ name: "settings" })}>
        {away && <CloudOff size={17} />}
        {!narrow && <span className="name">{away ? "Offline" : provider.serverName}</span>}
        <Settings size={17} />
      </button>
      {!page && <div
        className="resizer" role="separator" aria-orientation="vertical" aria-label="Library width" tabIndex={0}
        aria-valuenow={width} aria-valuemin={NARROW} aria-valuemax={MAX}
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && resize(e.clientX)}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") resize(width === MIN ? NARROW : width - 20);
          if (e.key === "ArrowRight") resize(narrow ? MIN : width + 20);
        }}
      />}
    </nav>
  );
}
