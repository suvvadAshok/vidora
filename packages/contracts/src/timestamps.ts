export function formatMs(ms: number): string {
  const safeMs = Math.max(0, Math.floor(Number.isFinite(ms) ? ms : 0));
  const totalSeconds = Math.floor(safeMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const pad = (n: number) => String(n).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
}

export function clampTimestampMs(ms: number, maxDurationMs?: number): number {
  const safe = Math.max(0, Math.floor(Number.isFinite(ms) ? ms : 0));
  if (maxDurationMs !== undefined && maxDurationMs > 0) {
    return Math.min(safe, Math.floor(maxDurationMs));
  }
  return safe;
}
