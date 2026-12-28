/** Small per-device settings. Falls back quietly if storage is unavailable. */
export function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(`sonara.${key}`);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export function save(key: string, value: unknown) {
  try {
    localStorage.setItem(`sonara.${key}`, JSON.stringify(value));
  } catch {
    // Not worth interrupting anyone over.
  }
}
