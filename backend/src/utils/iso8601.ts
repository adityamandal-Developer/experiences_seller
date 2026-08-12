export function parseIsoDurationMs(duration: string | undefined, fallbackSeconds: number): number {
  if (!duration) return fallbackSeconds * 1000;
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(duration);
  if (!match) return fallbackSeconds * 1000;
  const [, days, hours, minutes, seconds] = match;
  const totalSeconds =
    Number(days ?? 0) * 86_400 +
    Number(hours ?? 0) * 3_600 +
    Number(minutes ?? 0) * 60 +
    Number(seconds ?? 0);
  return Math.max(totalSeconds, fallbackSeconds) * 1000;
}

export function ttlDeadline(timestamp: string, ttl: string | undefined, fallbackSeconds: number): Date {
  const start = Number.isNaN(Date.parse(timestamp)) ? Date.now() : Date.parse(timestamp);
  return new Date(start + parseIsoDurationMs(ttl, fallbackSeconds));
}
