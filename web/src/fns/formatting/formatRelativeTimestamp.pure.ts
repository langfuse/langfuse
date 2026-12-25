const pluralize = (count: number, unit: string): string =>
  `${count} ${unit}${count === 1 ? "" : "s"} ago`;

export const formatRelativeTimestamp = (
  timestamp: Date,
  now: number,
): string => {
  const diffInMs = Math.max(0, now - timestamp.getTime());
  const diffInMinutes = diffInMs / (1000 * 60);
  const diffInHours = diffInMinutes / 60;
  const diffInDays = diffInHours / 24;

  if (diffInMinutes < 1) {
    return "just now";
  } else if (diffInHours < 1) {
    return pluralize(Math.floor(diffInMinutes), "minute");
  } else if (diffInHours < 24) {
    return pluralize(Math.floor(diffInHours), "hour");
  } else if (diffInDays < 7) {
    return pluralize(Math.floor(diffInDays), "day");
  }
  return timestamp.toLocaleDateString("en-US", {
    year: "2-digit",
    month: "numeric",
    day: "numeric",
  });
};
