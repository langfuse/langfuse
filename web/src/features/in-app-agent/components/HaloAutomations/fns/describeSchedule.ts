const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const weekdayList = new Intl.ListFormat("en", { style: "short" });

export function describeSchedule(cron: string) {
  const normalized = cron.trim().replace(/\s+/g, " ");
  if (normalized === "0 * * * *") {
    return "Every hour";
  }
  const intervalHoursMatch = /^0 \*\/(\d+) \* \* \*$/.exec(normalized);
  if (intervalHoursMatch) {
    const hours = Number(intervalHoursMatch[1]);
    if (hours === 1) {
      return "Every hour";
    }
    if (hours > 1 && hours < 24) {
      return `Every ${hours} hours`;
    }
  }
  const match =
    /^([0-5]?\d) ([01]?\d|2[0-3]) \* \* (\*|[0-7](?:,[0-7])*)$/.exec(
      normalized,
    );
  if (!match) {
    return null;
  }

  const [, minute, hour, days] = match;
  const time = `${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`;
  if (days === "*") {
    return `Daily at ${time}`;
  }

  const selectedDays = new Set(days.split(",").map((day) => Number(day) % 7));
  if (selectedDays.size === 7) {
    return `Daily at ${time}`;
  }
  const orderedDays = [1, 2, 3, 4, 5, 6, 0].filter((day) =>
    selectedDays.has(day),
  );
  const label =
    orderedDays.join(",") === "1,2,3,4,5"
      ? "Weekdays"
      : weekdayList.format(orderedDays.map((day) => weekdays[day]));
  return `${label} at ${time}`;
}
