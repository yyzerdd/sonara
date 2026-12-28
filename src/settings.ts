import { create } from "zustand";
import { load, save } from "./storage";

/** What the user can switch on or off. Kept on this device. */
interface Settings {
  /** Show the current song on Discord. */
  discord: boolean;
}

const DEFAULTS: Settings = { discord: false };

export const useSettings = create<Settings>(() => ({ ...DEFAULTS, ...load<Partial<Settings>>("settings", {}) }));

export function change(settings: Partial<Settings>) {
  useSettings.setState(settings);
  save("settings", useSettings.getState());
}
