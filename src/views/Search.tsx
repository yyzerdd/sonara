import { Card } from "../components/Card";
import { TrackTable } from "../components/TrackTable";
import type { AlbumSummary, CollectionSummary, SearchResults } from "../media/types";

function Shelf({ title, items }: { title: string; items: CollectionSummary[] }) {
  if (!items.length) return null;
  return (
    <section className="shelf">
      <h2>{title}</h2>
      <div className="cards">{items.map((item) => <Card key={item.id} item={item} />)}</div>
    </section>
  );
}

export function Search({ query, results, albums }: { query: string; results: SearchResults; albums: AlbumSummary[] }) {
  if (!query.trim()) return <div className="search-page"><Shelf title="All albums" items={albums} /></div>;
  const { tracks, artists, playlists } = results;
  const empty = !tracks.length && !results.albums.length && !artists.length && !playlists.length;
  if (empty) {
    return (
      <div className="page search-page">
        <h2>Nothing matches “{query}”</h2>
        <p className="note">Try fewer words, or search by artist instead of song.</p>
      </div>
    );
  }
  return (
    <div className="search-page">
      <Shelf title="Artists" items={artists} />
      {tracks.length > 0 && (
        <div className="page">
          <h2>Songs</h2>
          <TrackTable tracks={tracks} source={{ key: `search:${query}`, title: `“${query}”` }} />
        </div>
      )}
      <Shelf title="Albums" items={results.albums} />
      <Shelf title="Playlists" items={playlists} />
    </div>
  );
}
