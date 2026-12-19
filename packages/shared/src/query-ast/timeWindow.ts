/**
 * A time range a read may scan: `from` before `to`, and at most a
 * caller-chosen span long. The brand makes the schema the only producer, so a
 * query helper that takes a `TimeWindow` (`within` in the server query AST)
 * can't be handed raw dates, an inverted range, or one longer than its cap.
 * A deliberate `as TimeWindow` still forges one.
 */
import { z } from "zod";

import { InvalidRequestError } from "../errors/InvalidRequestError";

const DAY_MS = 86_400_000;

/**
 * Dates outside years 0000-9999 print with a signed six-digit year
 * (`-000001-…`, `+010000-…`), which ClickHouse rejects as a bind.
 */
const dateWithFourDigitYear = z.coerce
  .date()
  .min(new Date("0000-01-01T00:00:00.000Z"), {
    message: "Choose a date between the years 0000 and 9999.",
  })
  .max(new Date("9999-12-31T23:59:59.999Z"), {
    message: "Choose a date between the years 0000 and 9999.",
  });

/**
 * Validates `{ from, to }` (dates or date strings) as a {@link TimeWindow} at
 * most `maxSpanMs` long. Put it in a router input, so an invalid range is a
 * 400 before any query runs; elsewhere use {@link parseTimeWindow}.
 */
export function timeWindowSchema({ maxSpanMs }: { maxSpanMs: number }) {
  return z
    .object({ from: dateWithFourDigitYear, to: dateWithFourDigitYear })
    .refine(({ from, to }) => from < to, {
      message: "Choose an end time after the start time.",
      path: ["to"],
    })
    .refine(({ from, to }) => to.getTime() - from.getTime() <= maxSpanMs, {
      message: `Select a time range of at most ${formatSpan(maxSpanMs)}.`,
      path: ["to"],
    })
    .brand<"TimeWindow">();
}

/** A checked `{ from, to }`: `from < to`, span capped. `within` reads `from <= t < to`. */
export type TimeWindow = z.output<ReturnType<typeof timeWindowSchema>>;

/**
 * Parses `input` with {@link timeWindowSchema}. Throws `InvalidRequestError`
 * (a 400 on tRPC and the public API) with the first failed check's message,
 * not a `ZodError`, which tRPC reports as a 500.
 */
export function parseTimeWindow(
  input: unknown,
  options: { maxSpanMs: number },
): TimeWindow {
  const parsed = timeWindowSchema(options).safeParse(input);
  if (!parsed.success) {
    throw new InvalidRequestError(parsed.error.issues[0]?.message);
  }
  return parsed.data;
}

/** The cap in days: `93 days`, `1 day`, `0.5 days`. */
function formatSpan(ms: number): string {
  const days = ms / DAY_MS;
  return `${days} day${days === 1 ? "" : "s"}`;
}
