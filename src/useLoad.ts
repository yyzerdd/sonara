import { useEffect, useState } from "react";

/**
 * Runs an async request whenever `key` changes and ignores stale answers.
 * `delay` holds it back a moment, so typing doesn't send a request per letter.
 */
export function useLoad<T>(key: string, request: () => Promise<T>, delay = 0) {
  const [state, setState] = useState<{ key: string; data?: T; error?: string }>({ key });
  useEffect(() => {
    let live = true;
    const start = () =>
      request().then(
        (data) => live && setState({ key, data }),
        (error: unknown) =>
          live && setState({ key, error: error instanceof Error ? error.message : String(error) }),
      );
    const timer = delay ? setTimeout(start, delay) : void start();
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // `key` stands in for `request`, which is a new function on every render.
  }, [key]);
  return state;
}
