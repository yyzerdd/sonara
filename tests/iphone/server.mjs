// A small stand-in for Jellyfin, with made-up music. Also takes the pictures for
// tour.ts, which runs inside the app. Prints everything the app does.
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";

const APP = "app.sonara.ios";
const SECONDS = 12;
const id = (text) => createHash("md5").update(text).digest("hex");
const started = Date.now();
const say = (...words) => console.log(((Date.now() - started) / 1000).toFixed(1).padStart(6), ...words);
const phone = (...args) => {
  try {
    return execFileSync("xcrun", ["simctl", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    say("simctl", args.join(" "), "failed:", String(error.stderr ?? error).trim());
  }
};

const artists = ["Northern Relay", "Mara Quill", "The Paper Lanterns", "Oslo Transit"].map((Name) => ({ Id: id(Name), Name }));
const albums = ["Signal Fires", "A Long Way Down the Coast", "Glasshouse", "Night Bus", "Undertow", "Cartography", "Second Winter", "Low Season"].map((Name, i) => ({
  Id: id(Name), Name, Type: "MusicAlbum", ProductionYear: 2016 + i, AlbumArtists: [artists[i % 4]], ImageTags: { Primary: id(`cover ${Name}`) }, hue: i * 45 + 10,
}));
const names = ["Harbour Lights", "Slow Arithmetic", "Everything Is Louder After Midnight in the Rain", "Fold", "Kite String", "Ember"];
const songs = albums.flatMap((album) => names.map((Name, i) => ({
  Id: id(album.Name + Name), Name, Type: "Audio", Album: album.Name, AlbumId: album.Id, AlbumPrimaryImageTag: album.ImageTags.Primary,
  AlbumArtists: album.AlbumArtists, ArtistItems: album.AlbumArtists, IndexNumber: i + 1, RunTimeTicks: SECONDS * 1e7, UserData: { IsFavorite: i === 0 }, pitch: 220 * 2 ** (i / 6),
})));
const playlists = ["Morning coffee", "Long drives"].map((Name) => ({ Id: id(Name), Name, Type: "Playlist", ChildCount: 8, ImageTags: {} }));
const byId = new Map([...artists, ...albums, ...songs, ...playlists].map((item) => [item.Id, item]));

function wav({ pitch }) {
  const rate = 22050, count = rate * SECONDS, out = Buffer.alloc(44 + count * 2);
  out.write("RIFF", 0); out.writeUInt32LE(36 + count * 2, 4); out.write("WAVEfmt ", 8); out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(rate, 24); out.writeUInt32LE(rate * 2, 28);
  out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34); out.write("data", 36); out.writeUInt32LE(count * 2, 40);
  for (let i = 0; i < count; i++) out.writeInt16LE(Math.round(6000 * Math.sin((2 * Math.PI * pitch * i) / rate)), 44 + i * 2);
  return out;
}

function png({ hue }) {
  const size = 300, rows = Buffer.alloc(size * (size * 3 + 1));
  const color = (h, light) => [0, 8, 4].map((n) => { const k = (n + h / 30) % 12; return Math.round(255 * (light - 0.35 * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); });
  const back = color(hue, 0.35), front = color(hue + 40, 0.65);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) rows.set(Math.hypot(x - 190, y - 170) < 90 || y > 230 ? front : back, y * (size * 3 + 1) + 1 + x * 3);
  const chunk = (name, data) => {
    const body = Buffer.concat([Buffer.from(name), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13); head.writeUInt32BE(size); head.writeUInt32BE(size, 4); head.set([8, 2], 8);
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

/** How long the server takes to answer, as if it were far away. */
let slow = 0;
let starts = [];
let failed = 0;
const wait = (seconds) => new Promise((done) => setTimeout(done, seconds * 1000));

/** What tour.ts asks for. */
const tour = {
  picture({ name }) { phone("io", "booted", "screenshot", `screenshots/${name}.png`); say("picture", name); },
  check({ name, ok, detail }) { if (!ok) failed++; say(ok ? "PASS" : "FAIL", name, JSON.stringify(detail ?? "")); },
  /** The last thing audio/session.rs did. */
  sound({ name, want }) {
    const lines = readFileSync("app.log", "utf8").split("\n").filter((line) => line.startsWith("sound "));
    this.check({ name, ok: lines.at(-1) === `sound ${want} true`, detail: lines.slice(-4) });
  },
  slow({ ms }) { slow = ms; },
  /** Real fingers, by way of Maestro. */
  async touch({ steps }) {
    writeFileSync("touch.yaml", `appId: ${APP}\n---\n${steps.map((step) => `- ${JSON.stringify(step)}\n`).join("")}`);
    try {
      await promisify(execFile)("maestro", ["test", "touch.yaml"], { timeout: 380_000 });
      say("touched");
    } catch (error) {
      say("maestro failed:", String(error.stdout ?? "").slice(-1500), String(error.stderr ?? error).slice(-600));
    }
  },
  /** Leaves the app for another one, and sees how long the music goes on. */
  leave({ seconds }) {
    starts = [];
    void (async () => {
      await wait(1);
      say("--- another app in front");
      phone("launch", "booted", "com.apple.Preferences");
      await wait(seconds);
      say("--- songs started meanwhile:", starts.length ? starts.join(", ") : "none");
      phone("launch", "booted", APP);
      say("--- back in Sonara");
    })();
  },
  done() { say(failed ? `${failed} checks failed` : "all checks passed"); setTimeout(() => process.exit(failed ? 1 : 0), 500); },
};

mkdirSync("screenshots", { recursive: true });
createServer(async (req, res) => {
  let body = "";
  for await (const part of req) body += part;
  const url = new URL(req.url, "http://x"), path = url.pathname, q = Object.fromEntries(url.searchParams);
  const json = (value, status = 200) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(value)); };
  const file = (data, type) => {
    const from = Number(/bytes=(\d+)-/.exec(req.headers.range ?? "")?.[1] ?? 0);
    const part = data.subarray(from);
    res.writeHead(req.headers.range ? 206 : 200, { "Content-Type": type, "Content-Length": part.length, "Accept-Ranges": "bytes", ...(req.headers.range && { "Content-Range": `bytes ${from}-${data.length - 1}/${data.length}` }) });
    res.end(part);
  };
  const list = (items) => json({ Items: items.slice(Number(q.startIndex ?? 0), Number(q.startIndex ?? 0) + Number(q.limit ?? 1e9)), TotalRecordCount: items.length });

  if (path.startsWith("/Tour/")) { await tour[path.slice(6)](JSON.parse(body)); return json({}); }
  if (path === "/System/Info/Public") return json({ Id: id("server"), ServerName: "Attic server", Version: "12.4.0" });
  if (path === "/Users/AuthenticateByName") { say("sign in from", decodeURIComponent(req.headers.authorization)); return json({ AccessToken: "token", User: { Id: id("user"), Name: "jack" } }); }
  const [, kind, key] = path.split("/");
  if (slow && ["Items", "Playlists"].includes(kind)) await wait(slow / 1000);
  if (path.endsWith("/Images/Primary")) return byId.get(key)?.hue === undefined ? json({}, 404) : file(png(byId.get(key)), "image/png");
  if (!/Token="?token/.test(req.headers.authorization ?? "")) return json({}, 401);
  if (path === "/Users/Me") return json({ Policy: { EnableContentDownloading: true } });
  if (kind === "Audio") return file(wav(byId.get(key)), "audio/wav");
  if (kind === "Sessions") {
    const { ItemId, PositionTicks } = JSON.parse(body || "{}");
    if (path.endsWith("/Playing")) starts.push(byId.get(ItemId).Name);
    say(path.slice(9) || path, byId.get(ItemId)?.Name, (PositionTicks ?? 0) / 1e7);
    return json({});
  }
  if (kind === "UserFavoriteItems") return json({});
  if (kind === "Playlists") return list(songs.slice(3, 11));
  if (kind === "Items" && key) return byId.has(key) ? json(byId.get(key)) : json({}, 404);
  if (kind === "Items") {
    let items = { Audio: songs, MusicAlbum: albums, Playlist: playlists }[q.includeItemTypes];
    if (q.parentId) items = items.filter((x) => x.AlbumId === q.parentId);
    const artist = q.albumArtistIds ?? q.artistIds;
    if (artist) items = items.filter((x) => x.AlbumArtists?.[0].Id === artist);
    if (q.isFavorite) items = items.filter((x) => x.UserData?.IsFavorite);
    if (q.searchTerm) items = items.filter((x) => x.Name.toLowerCase().includes(q.searchTerm.toLowerCase()));
    return list(items);
  }
  say("not answered:", req.method, req.url);
  json({}, 404);
}).listen(8096, () => say("ready"));
setTimeout(() => { say("the app never finished"); phone("io", "booted", "screenshot", "screenshots/stuck.png"); process.exit(1); }, 1_800_000);
