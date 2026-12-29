import type { MediaProvider } from "./provider";
import { LIKED_ID } from "./types";
import type {
  Album, AlbumSummary, Artist, ArtistSummary, Artwork, CollectionSummary, HomeFeed,
  Library, Playlist, PlaylistSummary, SearchResults, Track,
} from "./types";
import { hash, random } from "../random";

/** Invented artists and albums, so the interface can be built without a server. */
const CATALOG: [artist: string, album: string, year: number, tracks: string][] = [
  ["Halden Pass", "Switchback", 2024, "Trailhead|Loose Gravel|Switchback|Cairn|Thin Air|False Summit|Glissade|Headlamp|Down by Dark"],
  ["Halden Pass", "Base Camp Tapes", 2021, "Kettle On|Frost Line|Guy Ropes|Second Sunrise|Whiteout|Pack It Out"],
  ["Mirelle Voss", "Paper Lanterns", 2025, "Say It Slower|Paper Lanterns|Corner Table|Rain Check|Your Other Coat|Last Tram|Porch Light|Keep the Change"],
  ["Mirelle Voss", "Small Hours", 2022, "Small Hours|Hallway|Borrowed Umbrella|Cold Tea|Window Seat|Every Other Sunday|Leave It Running"],
  ["Night Ferry", "Harbour Static", 2023, "Cast Off|Sodium Lights|Channel 16|Harbour Static|Diesel and Salt|Lower Deck|Buoy Bells|Landfall"],
  ["Night Ferry", "Crossing", 2026, "Boarding|Open Water|Night Shift|Crossing|Radar|Slack Tide|Customs"],
  ["Okonkwo Quartet", "Tuesday at the Alder Room", 2019, "Opening Remarks|Brass Tacks|Alder Room Blues|Five for Ines|Slow Elevator|Change for the Meter|One More Then Home"],
  ["Velvet Transit", "Interchange", 2025, "Mind the Gap|Interchange|Platform 9 PM|Turnstile|Express|Missed Connection|Neon Timetable|Terminus|Night Bus Home"],
  ["Velvet Transit", "Off Peak", 2023, "Off Peak|Day Pass|Escalator|Quiet Carriage|Loop Line|Transfer"],
  ["Sable & Finch", "The Orchard Year", 2020, "Bare Branches|Graft|First Blossom|Ladder Song|Windfall|Cider Press|Smoke in the Rows|Dormant"],
  ["Iron Meridian", "Faultline", 2024, "Pressure|Faultline|Shear|Magnitude|Aftershock|Bedrock|Subduction|Hold the Ground"],
  ["Low Orbit Radio", "Signals for Nobody", 2022, "Carrier Wave|Perigee|Signals for Nobody|Solar Panel|Drift Correction|Loss of Signal|Handover|Re-entry"],
];

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const art = (key: string): Artwork => ({ kind: "generated", seed: hash(key) });

const albums: Album[] = CATALOG.map(([artistName, title, year, list]) => {
  const id = slug(`${artistName} ${title}`);
  const artistId = slug(artistName);
  const artwork = art(id);
  const next = random(hash(id));
  const tracks = list.split("|").map((name, i): Track => ({
    id: `${id}-${i + 1}`,
    title: name,
    artistId, artistName, albumId: id, albumTitle: title,
    trackNumber: i + 1,
    discNumber: 1,
    durationMs: Math.round(135 + next() * 190) * 1000,
    liked: next() > 0.82,
    artwork,
  }));
  return { type: "album", id, title, artistId, artistName, year, artwork, tracks };
});

const allTracks = albums.flatMap((album) => album.tracks);

const artists: ArtistSummary[] = [...new Map(albums.map((a) => [a.artistId, a.artistName]))].map(
  ([id, title]) => ({ type: "artist", id, title, artwork: art(`artist ${id}`) }),
);

function pick(key: string, count: number): Track[] {
  const next = random(hash(key));
  return allTracks
    .map((track) => ({ track, order: next() }))
    .sort((a, b) => a.order - b.order)
    .slice(0, count)
    .map(({ track }) => track);
}

const PLAYLISTS = (
  [
    ["Late Night Drive", "Empty roads and long bridges.", 18],
    ["Deep Work", "Nothing that asks for attention.", 24],
    ["Sunday Kitchen", "Coffee first, then the dishes.", 15],
    ["Warm Up", "Ten minutes before the match starts.", 9],
    ["Road to Ocean City", "Windows down after the bridge.", 21],
  ] as [string, string, number][]
).map(([title, description, count]) => ({
  id: slug(title), title, description, tracks: pick(title, count),
}));

const summary = ({ tracks: _tracks, ...rest }: Album): AlbumSummary => rest;

function playlistSummaries(): PlaylistSummary[] {
  return [
    {
      type: "playlist", id: LIKED_ID, title: "Liked songs", description: "Every song you've liked.",
      trackCount: allTracks.filter((t) => t.liked).length, artwork: { kind: "liked" },
    },
    ...PLAYLISTS.map((p): PlaylistSummary => ({
      type: "playlist", id: p.id, title: p.title, description: p.description,
      trackCount: p.tracks.length, artwork: art(p.id),
    })),
  ];
}

function found<T>(item: T | undefined, what: string): T {
  if (!item) throw new Error(`That ${what} isn't on this server anymore.`);
  return item;
}

export class DemoProvider implements MediaProvider {
  readonly serverName = "Demo library";

  async getHome(): Promise<HomeFeed> {
    const playlists = playlistSummaries();
    const list = albums.map(summary);
    const byYear = [...list].sort((a, b) => b.year - a.year);
    const jumpBackIn: CollectionSummary[] = [
      playlists[0], list[4], playlists[1], list[7], list[2], playlists[2], list[10], list[0],
    ];
    return {
      jumpBackIn,
      shelves: [
        { id: "recent", title: "Recently added", items: byYear.slice(0, 8) },
        { id: "playlists", title: "Your playlists", items: playlists.slice(1) },
        { id: "artists", title: "Artists you play most", items: artists },
        { id: "forgotten", title: "Not played in a while", items: byYear.slice(6).reverse() },
      ],
    };
  }

  async getLibrary(): Promise<Library> {
    const byTitle = (a: { title: string }, b: { title: string }) => a.title.localeCompare(b.title);
    return {
      playlists: playlistSummaries(),
      albums: albums.map(summary).sort(byTitle),
      artists: [...artists].sort(byTitle),
    };
  }

  async getAlbum(id: string): Promise<Album> {
    return found(albums.find((a) => a.id === id), "album");
  }

  async getArtist(id: string): Promise<Artist> {
    const artist = found(artists.find((a) => a.id === id), "artist");
    const own = albums.filter((a) => a.artistId === id);
    const next = random(hash(id));
    const topTracks = own.flatMap((a) => a.tracks).map((t) => ({ t, o: next() }))
      .sort((a, b) => a.o - b.o).slice(0, 5).map(({ t }) => t);
    return { ...artist, topTracks, albums: own.map(summary).sort((a, b) => b.year - a.year) };
  }

  async getPlaylist(id: string): Promise<Playlist> {
    const info = found(playlistSummaries().find((p) => p.id === id), "playlist");
    const tracks = id === LIKED_ID
      ? allTracks.filter((t) => t.liked)
      : PLAYLISTS.find((p) => p.id === id)!.tracks;
    return { ...info, tracks };
  }

  async search(query: string): Promise<SearchResults> {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = (...fields: string[]) => {
      const text = fields.join(" ").toLowerCase();
      return words.every((word) => text.includes(word));
    };
    if (!words.length) return { tracks: [], albums: [], artists: [], playlists: [] };
    return {
      tracks: allTracks.filter((t) => hit(t.title, t.artistName, t.albumTitle)).slice(0, 12),
      albums: albums.filter((a) => hit(a.title, a.artistName)).map(summary),
      artists: artists.filter((a) => hit(a.title)),
      playlists: playlistSummaries().filter((p) => hit(p.title)),
    };
  }

  artworkUrl() {
    return null;
  }

  stream() {
    return null;
  }

  async reconnect() {}

  async report() {}

  async addPlay() {}

  async canDownload() {
    return false;
  }

  async setLiked(trackId: string, liked: boolean): Promise<void> {
    found(allTracks.find((t) => t.id === trackId), "song").liked = liked;
  }
}
