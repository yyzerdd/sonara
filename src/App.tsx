import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { PhoneTabs, usePhone } from "./components/Phone";
import { PlayerBar } from "./components/PlayerBar";
import { QueuePanel } from "./components/QueuePanel";
import { AppSkeleton, Skeleton } from "./components/Skeleton";
import { Sidebar } from "./components/Sidebar";
import { TitleBar } from "./components/TitleBar";
import { useLikes } from "./likes";
import { provider } from "./media/provider";
import { DOWNLOADS_ID, LIKED_ID } from "./media/types";
import { refresh, useDownloads } from "./offline/downloads";
import { useNav, type Route } from "./nav";
import { usePlayer } from "./player/store";
import { resume, useSession, watchNetwork } from "./server/session";
import { useLoad } from "./useLoad";
import { AlbumView, ArtistView, PlaylistView } from "./views/Collection";
import { Home } from "./views/Home";
import { Search } from "./views/Search";
import { Settings } from "./views/Settings";
import { Offline, SignIn } from "./views/SignIn";

async function render(route: Route): Promise<ReactNode> {
  switch (route.name) {
    case "home":
      return <Home feed={await provider.getHome()} />;
    case "library":
    case "settings":
      return null;
    case "album": {
      const album = await provider.getAlbum(route.id);
      if (!useSession.getState().away) refresh(album);
      return <AlbumView album={album} />;
    }
    case "artist":
      return <ArtistView artist={await provider.getArtist(route.id)} />;
    case "playlist": {
      const playlist = await provider.getPlaylist(route.id);
      if (!useSession.getState().away) refresh(playlist);
      return <PlaylistView playlist={playlist} />;
    }
    case "search": {
      const [results, library] = await Promise.all([provider.search(route.query), provider.getLibrary()]);
      return <Search query={route.query} results={results} albums={library.albums} />;
    }
  }
}

function Main() {
  const route = useNav((s) => s.route);
  const [tries, setTries] = useState(0);
  const searching = route.name === "search" && route.query !== "";
  // Liked songs and Home both show what's liked, so they follow changes to it.
  const showsLikes = route.name === "home" || (route.name === "playlist" && route.id === LIKED_ID);
  const saved = useLikes((s) => (showsLikes ? s.saved : 0));
  const away = useSession((s) => s.away);
  // Downloads fills up as songs arrive.
  const here = useDownloads((s) => (away || (route.name === "playlist" && route.id === DOWNLOADS_ID) ? s.count : 0));
  const account = useSession((s) => s.server?.userId ?? "demo");
  // Typing in search stays on one page, so it doesn't rebuild the scroller.
  const page = route.name === "search" ? "search" : JSON.stringify(route);
  const { data, error } = useLoad(
    `${JSON.stringify(route)} ${tries} ${saved} ${away} ${here}`, () => render(route),
    { place: `${page} ${account} ${away}`, keep: route.name !== "search", delay: searching ? 200 : 0 },
  );
  const scroller = useRef<HTMLElement>(null);
  const returning = useNav((s) => s.returning);
  const enter = returning ? "enter-pop" : "id" in route ? "enter-push" : route.name === "search" ? "" : "enter-tab";
  // Going back lands where you left off. Anything else starts at the top.
  useLayoutEffect(() => {
    const el = scroller.current!;
    el.scrollTop = returning ? (places.get(page) ?? 0) : 0;
  }, [page]);
  return (
    <main className="main scroll" key={page} ref={scroller} onScroll={(e) => e.target === e.currentTarget && places.set(page, e.currentTarget.scrollTop)}>
      {route.name === "library" ? <Sidebar page /> : <div className={`sheet ${enter}`}>{route.name === "settings" ? (
        <Settings />
      ) : error !== undefined ? (
        <div className="page search-page"><h2>This page didn't load</h2><p className="note">{error}</p><button className="button" onClick={() => setTries((n) => n + 1)}>Try again</button></div>
      ) : (
        data ?? <Skeleton route={route} />
      )}</div>}
    </main>
  );
}

/** How far down each page was. */
const places = new Map<string, number>();

/** Whether a space would be typed. An empty search has no use for one. */
const typing = (target: EventTarget | null) =>
  (target instanceof HTMLInputElement && target.type !== "range" && target.value !== "") || target instanceof HTMLTextAreaElement;

/**
 * Space always plays and pauses. Without this it would press whichever button
 * was used last, such as Next or Minimize. Enter still presses buttons.
 */
function useKeyboard() {
  useEffect(() => {
    // Buttons act when the key comes up, so both halves are taken. First in
    // line, before anything on the page sees them.
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.ctrlKey || e.altKey || e.metaKey || typing(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.type === "keydown" && !e.repeat) usePlayer.getState().toggle();
    };
    // Coming back from another window, space should play and not type.
    const onLeave = () => document.activeElement instanceof HTMLInputElement && document.activeElement.blur();
    window.addEventListener("blur", onLeave);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKey, true);
    return () => {
      window.removeEventListener("blur", onLeave);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKey, true);
    };
  }, []);
}

function Shell() {
  const [queueOpen, setQueueOpen] = useState(false);
  const route = useNav((s) => s.route);
  const phone = usePhone();
  // On a phone the queue covers the page, so going somewhere closes it.
  useEffect(() => { if (phone) setQueueOpen(false); }, [route, phone]);
  useKeyboard();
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
  useEffect(watchNetwork, []);
  const returning = useSession((s) => s.server !== null);
  if (status === "starting") return returning ? <AppSkeleton /> : null;
  if (status === "ready") return <Shell key={account} />;
  return (
    <div className="app app-gate">
      <TitleBar plain />
      {status === "offline" ? <Offline /> : <SignIn />}
    </div>
  );
}
