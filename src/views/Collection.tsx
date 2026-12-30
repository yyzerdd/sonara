import { openSongMenu } from "../platform";
import type { CSSProperties, ReactNode } from "react";
import { collectionKey } from "../collections";
import { Card, PlayButton, ShuffleButton } from "../components/Card";
import { DownloadButton } from "../components/DownloadButton";
import { Contours } from "../components/Contours";
import { pageTop } from "../components/pageTop";
import { Cover, coverColor } from "../components/Cover";
import { TrackTable } from "../components/TrackTable";
import { count, runtime } from "../format";
import { useLikes } from "../likes";
import { DOWNLOADS_ID, LIKED_ID } from "../media/types";
import type { Album, Artist, CollectionSummary, Playlist, Track } from "../media/types";
import { useNav } from "../nav";
import { hash } from "../random";

const total = (tracks: Track[]) => runtime(tracks.reduce((sum, t) => sum + t.durationMs, 0));

export function Header({ item, children, actions }: { item: CollectionSummary; children: ReactNode; actions?: ReactNode }) {
  return (
    <header className="hero" ref={pageTop(`color-mix(in srgb, ${coverColor(item.artwork)} 34%, var(--ground))`)} style={{ "--tint": coverColor(item.artwork) } as CSSProperties}>
      {/* Same seed as the player bar, so an album keeps its terrain everywhere. */}
      <Contours seed={hash(item.id)} feature={300} />
      <Cover artwork={item.artwork} round={item.type === "artist"} size={400} />
      <div className="hero-text">
        <h1 className={item.title.length > 18 ? "long" : ""}>{item.title}</h1>
        <div className="facts">{children}</div>
        <div className="hero-actions"><PlayButton item={item} className="hero-play" />{actions}</div>
      </div>
    </header>
  );
}

export function AlbumView({ album }: { album: Album }) {
  const go = useNav((s) => s.go);
  return (
    <>
      <Header item={album} actions={<><ShuffleButton item={album} /><DownloadButton item={album} /></>}>
        <button className="link strong" disabled={!album.artistId} onClick={() => go({ name: "artist", id: album.artistId })}>{album.artistName}</button>
        {album.year > 0 && <span>{album.year}</span>}
        <span>{count(album.tracks.length, "song")}, {total(album.tracks)}</span>
      </Header>
      <div className="page"><TrackTable album tracks={album.tracks} source={{ key: collectionKey(album), title: album.title }} /></div>
    </>
  );
}

export function PlaylistView({ playlist }: { playlist: Playlist }) {
  // An unliked song leaves this list at once, before the server has answered.
  const changed = useLikes((s) => s.changed);
  const tracks = playlist.id === LIKED_ID ? playlist.tracks.filter((t) => changed[t.id] ?? t.liked) : playlist.tracks;
  return (
    <>
      <Header item={playlist} actions={<>{tracks.length > 1 && <ShuffleButton item={playlist} />}<DownloadButton item={playlist} /></>}>
        {playlist.description && <span className="strong">{playlist.description}</span>}
        <span>{count(tracks.length, "song")}, {total(tracks)}</span>
      </Header>
      <div className="page">
        {tracks.length ? (
          <TrackTable tracks={tracks} source={{ key: collectionKey(playlist), title: playlist.title }} />
        ) : (
          <p className="note">{playlist.id === LIKED_ID ? "Like a song and it shows up here." : playlist.id === DOWNLOADS_ID ? `Nothing downloaded yet. Open an album or playlist and choose Download, or ${openSongMenu}.` : "No songs here yet."}</p>
        )}
      </div>
    </>
  );
}

export function ArtistView({ artist }: { artist: Artist }) {
  return (
    <>
      <Header item={artist}>
        <span>{count(artist.albums.length, "album")} in your library</span>
      </Header>
      {artist.topTracks.length > 0 && <div className="page">
        <h2>Songs</h2>
        <TrackTable tracks={artist.topTracks} source={{ key: collectionKey(artist), title: artist.title }} />
      </div>}
      {artist.albums.length > 0 && <section className="shelf">
        <h2>Albums</h2>
        <div className="cards">{artist.albums.map((a) => <Card key={a.id} item={a} />)}</div>
      </section>}
    </>
  );
}
