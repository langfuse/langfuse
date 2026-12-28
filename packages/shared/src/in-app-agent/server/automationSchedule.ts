import { setImmediate } from "node:timers/promises";

const MINUTE = 60_000;
const DAY = 1_440 * MINUTE;
const MINIMUM_SPACING = 360 * MINUTE;
// Keep cold calendar and time-zone scans from monopolizing the event loop.
const VALIDATION_BATCH_DAYS = 512;
const schedules = new Map<string, AutomationSchedule>();
const forwardTransitions = new Map<
  string,
  { day: number; advance: number }[]
>();

const months = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];
const weekdays = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

function parseField(
  field: string,
  min: number,
  max: number,
  names: string[] = [],
): Set<number> {
  const values = new Set<number>();
  const parseValue = (token: string) => {
    const nameIndex = names.indexOf(token.toLowerCase());
    if (nameIndex >= 0) return nameIndex + min;
    const value = /^\d+$/.test(token) ? Number(token) : NaN;
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new Error(`Invalid cron field: ${field}`);
    }
    return value;
  };

  for (const part of field.split(",")) {
    const [range, stepText, extra] = part.split("/");
    const step = stepText === undefined ? 1 : Number(stepText);
    if (
      extra !== undefined ||
      (stepText !== undefined && !/^\d+$/.test(stepText)) ||
      !Number.isSafeInteger(step) ||
      step < 1
    ) {
      throw new Error(`Invalid cron step: ${part}`);
    }

    const [start, end, extraBound] = range.split("-");
    const first = start === "*" ? min : parseValue(start);
    const defaultLast = start === "*" || stepText !== undefined ? max : first;
    const last = end === undefined ? defaultLast : parseValue(end);
    if (
      extraBound !== undefined ||
      first > last ||
      (start === "*" && end !== undefined)
    ) {
      throw new Error(`Invalid cron range: ${part}`);
    }
    for (let value = first; value <= last; value += step) values.add(value);
  }
  return values;
}

function compileAutomationSchedule(cron: string, timeZone: string) {
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5) {
    throw new Error("Enter a five-field cron expression.");
  }
  if (/^[+-]/.test(timeZone)) {
    throw new Error("Enter an IANA time zone.");
  }

  const [minute, hour, day, month, weekday] = fields;
  const minutes = parseField(minute, 0, 59);
  const hours = parseField(hour, 0, 23);
  const days = parseField(day, 1, 31);
  const allowedMonths = parseField(month, 1, 12, months);
  const allowedWeekdays = parseField(weekday, 0, 7, weekdays);
  // Sunday may be written as 0 or 7; keep one value per weekday.
  if (allowedWeekdays.delete(7)) allowedWeekdays.add(0);
  // A day field is unrestricted when it covers its whole range. A step such
  // as */2 is a restriction, while */1 and 1-31 are not.
  const dateIsWildcard = days.size === 31;
  const weekdayIsWildcard = allowedWeekdays.size === 7;
  const times = [...hours]
    .flatMap((hour) => [...minutes].map((minute) => hour * 60 + minute))
    .sort((a, b) => a - b);
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    calendar: "iso8601",
    numberingSystem: "latn",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });

  function matchesDay(date: Date) {
    if (!allowedMonths.has(date.getUTCMonth() + 1)) return false;
    const matchesDate = days.has(date.getUTCDate());
    const matchesWeekday = allowedWeekdays.has(date.getUTCDay());
    return dateIsWildcard || weekdayIsWildcard
      ? matchesDate && matchesWeekday
      : matchesDate || matchesWeekday;
  }

  return {
    timesOnDay: (date: Date) => (matchesDay(date) ? times : []),
    formatter,
    timeZone,
  };
}

async function parseAutomationSchedule(cron: string, timeZone: string) {
  const key = JSON.stringify([cron, timeZone]);
  const cached = schedules.get(key);
  if (cached) return cached;
  const schedule = compileAutomationSchedule(cron, timeZone);
  await validateScheduleSpacing(schedule);
  if (schedules.size >= 256) schedules.clear();
  schedules.set(key, schedule);
  return schedule;
}

type AutomationSchedule = {
  timesOnDay: (date: Date) => readonly number[];
  formatter: Intl.DateTimeFormat;
  timeZone: string;
};

export async function parseAutomationTriggers(
  triggers: readonly string[],
  timeZone: string,
) {
  const key = JSON.stringify([triggers, timeZone]);
  const cached = schedules.get(key);
  if (cached) return cached;
  const parsed: AutomationSchedule[] = [];
  for (const cron of new Set(triggers)) {
    parsed.push(await parseAutomationSchedule(cron, timeZone));
  }
  const schedule = combineSchedules(parsed);
  if (parsed.length > 1) await validateScheduleSpacing(schedule);
  if (schedules.size >= 256) schedules.clear();
  schedules.set(key, schedule);
  return schedule;
}

// Saved schedules have already passed spacing validation in the write path.
export function compileAutomationTriggers(
  triggers: readonly string[],
  timeZone: string,
) {
  return combineSchedules(
    [...new Set(triggers)].map((cron) =>
      compileAutomationSchedule(cron, timeZone),
    ),
  );
}

function combineSchedules(parsed: AutomationSchedule[]): AutomationSchedule {
  const first = parsed[0];
  if (!first) throw new Error("Add at least one trigger.");
  if (parsed.length === 1) return first;
  return {
    ...first,
    timesOnDay: (date) =>
      [...new Set(parsed.flatMap((trigger) => trigger.timesOnDay(date)))].sort(
        (a, b) => a - b,
      ),
  };
}

async function validateScheduleSpacing(schedule: AutomationSchedule) {
  // Gregorian dates and weekdays repeat every 400 years.
  const cycleStart = Date.UTC(2000, 0, 1);
  const cycleEnd = Date.UTC(2400, 0, 1);
  let firstTick: number | undefined;
  let previousTick: number | undefined;
  let minimumLocalSpacing = Infinity;
  function checkSpacing(first: number, second: number) {
    const spacing = second - first;
    if (spacing < MINIMUM_SPACING) {
      throw new Error("An automation can run at most once every six hours.");
    }
    minimumLocalSpacing = Math.min(minimumLocalSpacing, spacing);
  }
  const batchDuration = VALIDATION_BATCH_DAYS * DAY;
  for (
    let batchStart = cycleStart;
    batchStart < cycleEnd;
    batchStart += batchDuration
  ) {
    const batchEnd = Math.min(batchStart + batchDuration, cycleEnd);
    for (let date = batchStart; date < batchEnd; date += DAY) {
      for (const time of schedule.timesOnDay(new Date(date))) {
        const tick = date + time * MINUTE;
        if (firstTick === undefined) firstTick = tick;
        if (previousTick !== undefined) checkSpacing(previousTick, tick);
        previousTick = tick;
      }
    }
    await setImmediate();
  }
  if (firstTick === undefined || previousTick === undefined) {
    throw new Error("The schedule has no occurrences.");
  }
  checkSpacing(previousTick, firstTick + cycleEnd - cycleStart);

  if (minimumLocalSpacing < DAY + MINIMUM_SPACING) {
    await validateTransitionSpacing(schedule, minimumLocalSpacing);
  }
}

async function validateTransitionSpacing(
  schedule: AutomationSchedule,
  minimumLocalSpacing: number,
) {
  const timeZone = schedule.formatter.resolvedOptions().timeZone;
  if (timeZone === "UTC" || timeZone.startsWith("Etc/")) return;
  let transitions = forwardTransitions.get(timeZone);
  if (!transitions) {
    transitions = [];
    const year = new Date().getUTCFullYear();
    const start = Date.UTC(year, 0, 1);
    const end = Date.UTC(year + 400, 0, 2);
    const offsetFormatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      timeZoneName: "longOffset",
      hour: "numeric",
      hourCycle: "h23",
    });
    const offsetAt = (instant: number) => {
      const text = offsetFormatter.format(instant);
      const match = /GMT([+-])(\d\d):(\d\d)/.exec(text);
      if (!match) return 0;
      return (
        (match[1] === "-" ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3]))
      );
    };
    let precedingOffset = offsetAt(start - DAY);
    for (let instant = start; instant < end; instant += DAY) {
      if ((instant - start) % (VALIDATION_BATCH_DAYS * DAY) === 0) {
        await setImmediate();
      }
      const offset = offsetAt(instant);
      if (offset > precedingOffset) {
        transitions.push({
          day: instant,
          advance: (offset - precedingOffset) * MINUTE,
        });
      }
      precedingOffset = offset;
    }
    if (forwardTransitions.size >= 64) forwardTransitions.clear();
    forwardTransitions.set(timeZone, transitions);
  }

  for (const { day, advance } of transitions) {
    if (minimumLocalSpacing - advance >= MINIMUM_SPACING) continue;
    await setImmediate();
    let previous: number | undefined;
    for (const tick of automationOccurrences(
      schedule,
      new Date(day - 2 * DAY),
      new Date(day + DAY),
    )) {
      if (!tick.scheduledAt) continue;
      const instant = tick.scheduledAt.getTime();
      if (previous !== undefined && instant - previous < MINIMUM_SPACING) {
        throw new Error(
          "An automation can run at most once every six hours, including daylight saving time changes.",
        );
      }
      previous = instant;
    }
  }
}

function localMinute(formatter: Intl.DateTimeFormat, instant: number) {
  const parts = Object.fromEntries(
    formatter
      .formatToParts(instant)
      .map(({ type, value }) => [type, Number(value)]),
  );
  return Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
  );
}

export function* automationOccurrences(
  schedule: AutomationSchedule,
  after: Date,
  through: Date,
) {
  const afterMs = after.getTime();
  const throughMs = through.getTime();
  // Local calendar minutes are encoded as UTC timestamps for date arithmetic.
  const start =
    Math.floor(localMinute(schedule.formatter, afterMs) / DAY) * DAY - DAY;
  const end =
    Math.floor(localMinute(schedule.formatter, throughMs) / DAY) * DAY + DAY;
  for (let day = start; day <= end; day += DAY) {
    const times = schedule.timesOnDay(new Date(day));
    if (times.length === 0) continue;
    // Sample either side of the local day to collect offsets from both sides of a transition.
    const offsets = new Set<number>();
    for (let hour = -36; hour <= 60; hour += 6) {
      const instant = day + hour * 60 * MINUTE;
      offsets.add(localMinute(schedule.formatter, instant) - instant);
    }
    const scheduledInstants = (local: number) =>
      [...offsets]
        .map((offset) => local - offset)
        .filter(
          (instant) => localMinute(schedule.formatter, instant) === local,
        );

    for (const time of times) {
      const local = day + time * MINUTE;
      const candidates = scheduledInstants(local);
      // During a fall-back overlap, run only at the first matching instant.
      const scheduledAt =
        candidates.length > 0 ? new Date(Math.min(...candidates)) : null;
      let observedAt = scheduledAt?.getTime();
      if (observedAt === undefined) {
        // Missing ticks become observable when the clock first reaches a valid local minute.
        let nextLocal = local;
        do {
          nextLocal += MINUTE;
          const next = scheduledInstants(nextLocal);
          if (next.length > 0) observedAt = Math.min(...next);
        } while (observedAt === undefined && nextLocal < local + 2 * DAY);
      }
      if (
        observedAt !== undefined &&
        observedAt > afterMs &&
        observedAt <= throughMs
      ) {
        yield {
          intendedLocalTime: new Date(local).toISOString().slice(0, 16),
          timeZone: schedule.timeZone,
          scheduledAt,
        };
      }
    }
  }
}

export function previewAutomationSchedule(
  schedule: AutomationSchedule,
  after: Date,
) {
  const preview = [];
  // Three occurrences of any viable five-field cron fit within 32 years,
  // including February 29 across a non-leap century.
  const through = new Date(after);
  through.setUTCFullYear(through.getUTCFullYear() + 32);
  for (const occurrence of automationOccurrences(schedule, after, through)) {
    preview.push(occurrence);
    if (preview.length === 3) break;
  }
  return preview;
}
