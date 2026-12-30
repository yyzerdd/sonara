import { isTauri } from "@tauri-apps/api/core";

const agent = navigator.userAgent;

/** The app on a phone or tablet. iPads call themselves Macs, and there's no Mac app. */
export const isMobileApp = isTauri() && /iPhone|iPad|iPod|Macintosh|Android/.test(agent);
export const isDesktopApp = isTauri() && !isMobileApp;

/** What to call the thing Sonara is running on. */
export const device = !isMobileApp ? "computer" : /iPhone/.test(agent) ? "iPhone" : /Android/.test(agent) ? "phone" : "iPad";

/** Touch screens have no right-click. The dots open the same menu. */
export const openSongMenu = window.matchMedia("(hover: none)").matches ? "tap the dots beside a song" : "right-click a song";
