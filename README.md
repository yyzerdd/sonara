# Sonara

A music player for your own [Jellyfin](https://jellyfin.org) server, for Windows,
Linux and the web.

![Sonara's home screen, with playlists on the left and album covers in the middle](docs/screenshot.png)

- No gaps between songs that belong together
- Playlists, albums, artists, liked songs, search and a queue
- Media keys, the system's now-playing panel and a tray icon
- Connects straight to your server. No account, no tracking

## Install

Get the newest version from [Releases](https://github.com/yyzerdd/sonara/releases/latest).

- **Windows:** download the file ending in `-setup.exe` and open it. Windows may
  say it protected your PC, because the installer isn't signed with a paid
  certificate. Choose **More info**, then **Run anyway**. After that, Sonara
  updates itself: click the download icon at the top right when it appears.
- **Debian and Ubuntu:** download the `.deb`, then `sudo apt install ./Sonara*.deb`
- **Fedora and openSUSE:** download the `.rpm`, then `sudo dnf install ./Sonara*.rpm`
  or `sudo zypper install ./Sonara*.rpm`

You need Jellyfin 10.9 or newer.

---

The rest is for working on Sonara itself.

## Quick look in a browser

Install [Node.js](https://nodejs.org) (LTS), then in this folder:

    npm install
    npm run dev

Open http://localhost:1420.

## Put it on a website

    npm run build:web

This makes `dist-web`, a folder of plain files. Upload everything in it to any
web host. There is no database and nothing to run. It works in a subfolder too.

- **Use https.** Sound and staying signed in need it.
- **Give it its own subdomain**, such as sonara.example.com. Pages on one address
  share browser storage, so other scripts on that address could read visitors'
  sign-ins.
- **Don't add analytics or other scripts to the page.** Its security policy
  blocks them, for the same reason.

Visitors sign in with their own Jellyfin address, which must also use https.
Their browser talks straight to their server. Nothing goes through the website.

## Run it as a desktop app

Windows also needs these, once:

    winget install Rustlang.Rustup
    winget install Microsoft.VisualStudio.2022.BuildTools --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"

On Linux, install Rust from https://rustup.rs and the packages listed for your
distro at https://tauri.app/start/prerequisites/, plus the ALSA headers
(`libasound2-dev` on Debian and Ubuntu, `alsa-lib-devel` on Fedora).

Open a new terminal, then:

    npm run tauri dev

The first run compiles for a few minutes. Later runs are quick.

## Release a new version

1. Change `version` in `package.json`, and describe what's new in
   `docs/releases/v<version>.md`.
2. Commit and push. Wait for the Check run to pass.
3. On GitHub, open **Actions**, then **Release**, and click **Run workflow**.

GitHub builds the packages and publishes them. Installed Windows copies offer the
update within a few hours.

This needs a signing key, made once with `npm run setup-updates`. Keep a backup of
it: without that key, installed copies can't be updated.

## Shortcuts

| Key | Action |
| --- | --- |
| Space | Play or pause |
| Ctrl K | Search |
| Double-click a song | Play it |
| Right-click a song | Play next, add to queue, go to album or artist |
