/**
 * Parses 24-hour (`14:45`, `9:30`, `1445`, `9`) or 12-hour (`2:45 pm`) time
 * text into canonical 24-hour `HH:mm` format, or `null` when invalid.
 */
export function parseTimeInput(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) {
    return null;
  }

  const amPmMatch = /^(\d{1,2})(?::?(\d{2}))?\s*(am|pm)$/.exec(trimmed);
  if (amPmMatch) {
    const rawHours = Number(amPmMatch[1]);
    const minutes = amPmMatch[2] ? Number(amPmMatch[2]) : 0;
    const period = amPmMatch[3];
    if (rawHours < 1 || rawHours > 12 || minutes > 59) {
      return null;
    }
    const hours = (rawHours % 12) + (period === "pm" ? 12 : 0);
    return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
  }

  const colonMatch = /^(\d{1,2}):(\d{1,2})$/.exec(trimmed);
  if (colonMatch) {
    const hours = Number(colonMatch[1]);
    const minutes = Number(colonMatch[2]);
    if (hours > 23 || minutes > 59) {
      return null;
    }
    return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
  }

  const compactMatch = /^(\d{1,4})$/.exec(trimmed);
  if (compactMatch) {
    const digits = compactMatch[1];
    const hours =
      digits.length <= 2
        ? Number(digits)
        : Number(digits.slice(0, digits.length - 2));
    const minutes =
      digits.length <= 2 ? 0 : Number(digits.slice(digits.length - 2));
    if (hours > 23 || minutes > 59) {
      return null;
    }
    return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
  }

  return null;
}
