const MILLISECONDS_PER_DAY = 86_400_000;

/** Below this a timestamp cannot be milliseconds (it would be before 1973), so it is seconds. */
const SECONDS_CEILING = 100_000_000_000;

/**
 * When a chat was last used, in milliseconds.
 * The computer reports milliseconds; the phone's own store reports seconds, which read as a day in January 1970.
 */
export function conversationTimestampMs(updatedAt: number): number {
  if (!Number.isFinite(updatedAt) || updatedAt <= 0) {
    return 0;
  }
  return updatedAt < SECONDS_CEILING ? updatedAt * 1000 : updatedAt;
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** A short time for a list row: the clock time today, "yesterday", otherwise the day (with the year once it differs). */
export function formatConversationTime(updatedAt: number, language: string, now: Date = new Date()): string {
  const timestamp = conversationTimestampMs(updatedAt);
  if (!timestamp) {
    return "";
  }
  const locale = language.replace("_", "-");
  const date = new Date(timestamp);
  const daysAgo = Math.round((startOfDay(now) - startOfDay(date)) / MILLISECONDS_PER_DAY);
  if (daysAgo === 0) {
    return new Intl.DateTimeFormat(locale, { hour: "2-digit", hourCycle: "h23", minute: "2-digit" }).format(date);
  }
  if (daysAgo === 1) {
    return new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(-1, "day");
  }
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  }).format(date);
}
