export function clock(ms: number): string {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor(total / 60) % 60;
  const s = String(total % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

export function runtime(ms: number): string {
  const minutes = Math.round(ms / 60000);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} hr ${minutes % 60} min`;
}

export const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function size(bytes: number): string {
  const mb = bytes / 1e6;
  if (mb < 1000) return `${Math.max(1, Math.round(mb))} MB`;
  return `${(mb / 1000).toFixed(mb < 100_000 ? 1 : 0)} GB`;
}
