import { create } from "zustand";
import type { CollectionSummary } from "./media/types";

export type Route =
  | { name: "home" }
  | { name: "settings" }
  /** The sidebar as a page of its own, on phones. */
  | { name: "library" }
  | { name: "search"; query: string }
  | { name: CollectionSummary["type"]; id: string };

interface NavState {
  route: Route;
  past: Route[];
  future: Route[];
  /** Got here with back or forward. */
  returning: boolean;
  go(route: Route): void;
  back(): void;
  forward(): void;
}

const same = (a: Route, b: Route) => JSON.stringify(a) === JSON.stringify(b);

export const useNav = create<NavState>((set) => ({
  route: { name: "home" },
  past: [],
  future: [],
  returning: false,
  go: (route) =>
    set((s) => {
      if (same(route, s.route)) return s;
      // Typing in search edits one history entry instead of adding one per key.
      const typing = route.name === "search" && s.route.name === "search";
      return { route, past: typing ? s.past : [...s.past, s.route], future: [], returning: false };
    }),
  back: () =>
    set((s) =>
      s.past.length
        ? { route: s.past.at(-1)!, past: s.past.slice(0, -1), future: [s.route, ...s.future], returning: true }
        : s,
    ),
  forward: () =>
    set((s) =>
      s.future.length
        ? { route: s.future[0], past: [...s.past, s.route], future: s.future.slice(1), returning: true }
        : s,
    ),
}));
