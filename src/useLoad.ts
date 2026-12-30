import { useEffect, useState } from "react";

/** What each place showed last, so coming back to it doesn't start from nothing. */
const remembered = new Map<string, unknown>();
const LIMIT = 60;

function remember(place: string, data: unknown) {
  remembered.delete(place);
  remembered.set(place, data);
  if (remembered.size > LIMIT) remembered.delete(remembered.keys().next().value!);
}

interface Options {
  /**
   * What the data is for, such as a page. While the key changes and the place
   * stays the same, the old data stays up until the new data is in. Data from
   * another place is never shown. The key itself, unless given.
   */
  place?: string;
  /** Show what this place had last time while asking again. */
  keep?: boolean;
  /** Holds the request back a moment, so typing doesn't send one per letter. */
  delay?: number;
}

/** Runs an async request whenever `key` changes and ignores stale answers. */
export function useLoad<T>(key: string, request: () => Promise<T>, { place = key, keep = false, delay = 0 }: Options = {}) {
  const [state, setState] = useState<{ place: string; data?: T; error?: string }>({ place });
  useEffect(() => {
    let live = true;
    const start = () =>
      request().then(
        (data) => {
          if (keep) remember(place, data);
          if (live) setState({ place, data });
        },
        (error: unknown) =>
          live && setState({ place, error: error instanceof Error ? error.message : String(error) }),
      );
    const timer = delay ? setTimeout(start, delay) : void start();
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // `key` stands in for `request`, which is a new function on every render.
  }, [key]);
  if (state.place === place && (state.data !== undefined || state.error !== undefined)) return state;
  return { place, data: keep ? (remembered.get(place) as T | undefined) : undefined, error: undefined };
}
