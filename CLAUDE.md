# Sonara

A desktop music client for Jellyfin, meant to replace Spotify for its owner.
Tauri 2 (Rust shell) with React and TypeScript. Zustand for state, plain CSS.

## Product guidelines (from the owner)

- Layout heavily inspired by Spotify: library management on the left; playlist,
  album or song info in the center; the playing song along the full bottom.
- The top bar, including minimize, maximize and close, is styled as part of the
  app, like Discord and Spotify.
- Subtle topographic contour lines behind the bottom bar, and elsewhere when it
  looks good, like Counter-Strike 2's menus. Keep them subtle.
- Works as a Jellyfin client. Leave room for Plex and Navidrome later.
- Windows and Linux first. Android and iOS later.
- Opens on a home screen, never on a default album.
- Violet accent. A thumbs up for likes, never hearts: they looked too Valentine's Day. Gapless playback, media keys and a tray icon matter most for
  the first version.

## Where things are

- `src/media/provider.ts` is the interface every media server implements.
  Views and components only use it, never a server's own API or field names.
  Implementations: `media/jellyfin/` and `media/demo.ts`.
- `src/server/session.ts` handles sign in, sign out and resuming. It swaps the
  provider. `connection.ts` keeps to the address the user signed in with, and
  falls back to the server's home-network address, which is learned by listening
  for it. The user never sees or sets this. It retries when the network changes. `address.ts` guesses full addresses.
- `src/server/transport.ts` is the only place that sends requests. In the app
  they go through Rust (`src-tauri/src/network.rs`), because webviews restrict
  pages that call plain-http or home-network addresses. In `npm run dev` they
  use the browser. Covers use the `cover:` scheme for the same reason.
- `src-tauri/src/keychain.rs` stores the sign-in token.
- `src/player/store.ts` owns the queue, shuffle and repeat, and calls
  `prepareNext` whenever the next song changes. `engine.ts` is the interface for
  whatever makes sound. `streaming.ts` is the real one: it follows along,
  recovers broken streams and reports plays. It drives a backend: `native.ts`
  (Rust) in the desktop app, `web/` in a browser. `SilentEngine` only keeps
  time, for the demo library.
- `src/player/web/` is the browser backend. `worker.ts` mirrors the engine in
  `src-tauri/src/audio/mod.rs`, `source.ts` mirrors `source.rs`, and `worklet.js`
  mirrors `output.rs`. Change both sides together. `decoder.wasm` is built from
  `web-decoder/`, which compiles the desktop app's own `decode.rs`. After
  changing `decode.rs`, run `web-decoder/build.sh` and commit the new file.
  `mediaSession.ts` gives browsers media keys and lock screen controls.
- `src-tauri/src/audio/` plays music. `source.rs` streams a file into memory and
  jumps with Range requests. `decode.rs` decodes (Symphonia) and converts sample
  rates (rubato). `output.rs` is the sample queue and sound card (cpal). `mod.rs`
  is the engine thread. Gapless works because the next song is decoded into the
  same queue, through the same converter, right behind the current one.
- `src/offline/` is downloads and offline mode, desktop only. `downloads.ts` decides
  what's kept: the user picks, `sweep` deletes what nothing asks for and `pump`
  fetches what's missing. `provider.ts` is the library made from what's on disk.
  `session.ts` swaps it in when the server can't be reached (`away`) and back again
  in `arrive`. `src-tauri/src/offline.rs` moves the files. Covers on disk use
  `offline:` addresses.
- `src/contours.ts` generates the terrain. The album id is the seed, so an album
  has the same terrain in its header and the player bar.
- `src/styles.css` starts with the color tokens. Use those, not new hex values.
- `src-tauri/src/lib.rs` has the tray icon and `media.rs` the media keys. Both send
  `player-command`, handled in `src/player/systemControls.ts`.
- `src/settings.ts` holds the switches on the Settings page, all off or safe by default.
- `src-tauri/src/discord.rs` shows the current song on Discord, fed by
  `src/player/discord.ts`. Off by default. Never send Discord a cover address: it
  would show everyone where the user's server is.

## Jellyfin

- Built against 12.4. Servers may be reached over the internet or a home network.
  Oldest supported is 10.9. Never add a newest.
- Only `Authorization: MediaBrowser ...` works on 12. `X-Emby-*` headers and
  `?api_key=` are off by default there.
- Use only endpoints and parameters in the server's OpenAPI document that aren't
  marked obsolete. `/Artists` and `/Artists/AlbumArtists` are obsolete, so the
  artist list is read from albums.
- Read fields defensively. Real libraries miss years, artists and covers.
- Check a server's id before sending it a token.

- Accounts can be barred from downloading (`EnableContentDownloading`). Respect it.

## iPhone

- Same app. `.github/workflows/iphone.yml`, started by hand or by a push to the
  `iphone` branch, builds an unsigned IPA for sideloading. No Mac is needed: the Xcode project is made
  there each time, from `tauri.ios.conf.json`, `Info.ios.plist` and `icons/ios`.
- It then opens the app in Apple's simulator. `src/tour.ts` finds its way around and
  `tests/iphone/server.mjs` plays the server. The pictures are in the job's log too.
- `src/platform.ts` tells phone and desktop apart. `usePhone` is only about width.
- Only hold the sound session while music plays (`audio/session.rs`). Holding it, or
  taking it back while paused, keeps other apps from using the microphone.
- The top bar and player never move. Lists bounce (`overscroll-behavior: contain`).
- `:hover` rules go inside `@media (hover: hover)`, or they stick after a tap.
- No Discord, tray, updater or window buttons. Volume is the phone's own.
- Finding servers on the home network needs a permission Apple rarely gives.

## Website

- `npm run build:web` makes `dist-web`. It's hosted for anyone to use with
  their own server, so it must never send anything to any server but the visitor's.
- Its security policy is in `vite.config.ts`. Don't loosen `script-src`. Sign-ins
  are in localStorage, and that rule is what protects them.
- https pages can't call http servers, except home addresses in some browsers.
- Servers don't let other sites read `Content-Range`. Don't rely on it.
- Phones are 700px and narrower: `components/Phone.tsx` and the end of `styles.css`.
  Nothing may depend on hovering. `(hover: none)` rules show it instead.

## Rules

- Space always plays and pauses, whatever has focus. See `useKeyboard` in `App.tsx`.
- Never delete downloads because a server answered with an empty list or an error.
- No buttons that do nothing. Leave a control out until it works.
- `npm run dev` must keep working in a plain browser: guard Tauri calls with
  `isTauri()`.
- New Tauri window calls need a permission in `src-tauri/capabilities/default.json`.
- Blocking Rust work goes in `spawn_blocking`. `command(async)` isn't enough.
- Never store a password. The token goes in the keychain, never in a file.
- Only real sound is reported to the server's play history.
- Never block or allocate for long in the sound card callback in `output.rs`.
- Run `npm run build` before calling a change finished.

## Known limits

- Songs in AAC (.m4a) can have a tiny gap where they join. Symphonia doesn't
  trim AAC's padding.
- Formats Symphonia lacks, such as Opus and WMA, are converted to FLAC by the server.

## Releases and updates

- `package.json` holds the version. `tauri.conf.json` reads it from there.
- The owner releases by running `.github/workflows/release.yml` from the Actions tab.
  It builds, signs, tags and publishes the version in `package.json`. Notes come from `docs/releases/v1.0.1.md`.
- Windows copies read `latest.json` from the newest GitHub release. The check is in
  `src/updates.ts`, the icon in `components/UpdateButton.tsx`.
- Never change `plugins.updater.pubkey` after v1.0.0, the app's identifier, or the
  installer type. Any of these would cut off everyone who has Sonara installed.
- `check.yml` tests a real update on Windows on every push to main. Don't
  release while it's failing.

## Next steps

1. Playlist editing, lyrics.
2. Updates from inside the app on Linux.
3. Android.
