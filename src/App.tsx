import { useEffect, useState, type ReactNode } from "react";
import { PhoneTabs, usePhone } from "./components/Phone";
import { PlayerBar } from "./components/PlayerBar";
import { QueuePanel } from "./components/QueuePanel";
import { Sidebar } from "./components/Sidebar";
import { TitleBar } from "./components/TitleBar";
import { useLikes } from "./likes";
import { provider } from "./media/provider";
import { LIKED_ID } from "./media/types";
import { useNav, type Route } from "./nav";
import { usePlayer } from "./player/store";
import { resume, useSession, watchNetwork } from "./server/session";
import { useLoad } from "./useLoad";
import { AlbumView, ArtistView, PlaylistView } from "./views/Collection";
import { Home } from "./views/Home";
import { Search } from "./views/Search";
import { Settings } from "./views/Settings";
import { Offline, SignIn, Starting } from "./views/SignIn";

async function render(route: Route): Promise<ReactNode> {
  switch (route.name) {
    case "home":
      return <Home feed={await provider.getHome()} />;
    case "library":
      return <Sidebar page />;
    case "settings":
      return <Settings />;
    case "album":
      return <AlbumView album={await provider.getAlbum(route.id)} />;
    case "artist":
      return <ArtistView artist={await provider.getArtist(route.id)} />;
    case "playlist":
      return <PlaylistView playlist={await provider.getPlaylist(route.id)} />;
    case "search": {
      const [results, library] = await Promise.all([provider.search(route.query), provider.getLibrary()]);
      return <Search query={route.query} results={results} albums={library.albums} />;
    }
  }
}

function Main() {
  const route = useNav((s) => s.route);
  const [tries, setTries] = useState(0);
  const typing = route.name === "search" && route.query !== "";
  // Liked songs and Home both show what's liked, so they follow changes to it.
  const showsLikes = route.name === "home" || (route.name === "playlist" && route.id === LIKED_ID);
  const saved = useLikes((s) => (showsLikes ? s.saved : 0));
  const { data, error } = useLoad(`${JSON.stringify(route)} ${tries} ${saved}`, () => render(route), typing ? 200 : 0);
  // A new page starts at the top, but typing in search doesn't rebuild the scroller.
  const page = route.name === "search" ? "search" : JSON.stringify(route);
  return (
    <main className="main scroll" key={page}>
      {error ? (
        <div className="page search-page"><h2>This page didn't load</h2><p className="note">{error}</p><button className="button" onClick={() => setTries((n) => n + 1)}>Try again</button></div>
      ) : (
        data
      )}
    </main>
  );
}

/** Space plays and pauses, unless the key belongs to whatever has focus. */
function useKeyboard() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.code !== "Space" || el.closest("button, input:not([type=range]), textarea")) return;
      e.preventDefault();
      usePlayer.getState().toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

function Shell() {
  const [queueOpen, setQueueOpen] = useState(false);
  const route = useNav((s) => s.route);
  const phone = usePhone();
  // On a phone the queue covers the page, so going somewhere closes it.
  useEffect(() => { if (phone) setQueueOpen(false); }, [route, phone]);
  useKeyboard();
  useEffect(watchNetwork, []);
  return (
    <div className="app">
      <TitleBar />
      <div className="middle">
        {!phone && <Sidebar />}
        <Main />
        {queueOpen && <QueuePanel onClose={() => setQueueOpen(false)} />}
      </div>
      <PlayerBar queueOpen={queueOpen} onToggleQueue={() => setQueueOpen((open) => !open)} />
      {phone && <PhoneTabs queueOpen={queueOpen} onQueue={setQueueOpen} />}
    </div>
  );
}

export function App() {
  const status = useSession((s) => s.status);
  // A different account means different data, so nothing on screen carries over.
  const account = useSession((s) => (s.server ? `${s.server.id} ${s.server.userId}` : "demo"));
  useEffect(() => void resume(), []);
  if (status === "ready") return <Shell key={account} />;
  return (
    <div className="app app-gate">
      <TitleBar plain />
      {status === "starting" ? <Starting /> : status === "offline" ? <Offline /> : <SignIn />}
    </div>
  );
}
