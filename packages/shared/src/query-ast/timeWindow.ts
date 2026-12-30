/**
 * A time range a read may scan, at most a caller-chosen span long. It
 * carries how it ends:
 *
 * - {@link TimeWindow}: `from < to`, read `< to`.
 * - {@link InclusiveTimeWindow}: `from <= to`, read `<= to`.
 *
 * The brands make the schema the only producer, so `within` in the server
 * query AST can't be handed raw dates, an inverted or over-long range, or an
 * empty range read with an exclusive end. A deliberate `as TimeWindow` still
 * forges one.
 */
import { z } from "zod";

import { InvalidRequestError } from "../errors/InvalidRequestError";

const DAY_MS = 86_400_000;

/**
 * A span cap for a read whose range has no product limit: years 0000-9999,
 * the range every window's dates already fall in.
 */
export const NO_PRACTICAL_TIME_WINDOW_CAP_MS = 10_000 * 366 * DAY_MS;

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

/** `{ from, to }` in order (`ordered`), at most `maxSpanMs` apart. */
const checkedRange = (
  maxSpanMs: number,
  ordered: (from: Date, to: Date) => boolean,
  orderMessage: string,
) =>
  z
    .object({ from: dateWithFourDigitYear, to: dateWithFourDigitYear })
    .refine(({ from, to }) => ordered(from, to), {
      message: orderMessage,
      path: ["to"],
    })
    .refine(({ from, to }) => to.getTime() - from.getTime() <= maxSpanMs, {
      message: `Select a time range of at most ${formatSpan(maxSpanMs)}.`,
      path: ["to"],
    });

const exclusiveWindowSchema = (maxSpanMs: number) =>
  checkedRange(
    maxSpanMs,
    (from, to) => from < to,
    "Choose an end time after the start time.",
  )
    .transform(({ from, to }) => ({ from, to, end: "exclusive" as const }))
    .brand<"TimeWindow">();

const inclusiveWindowSchema = (maxSpanMs: number) =>
  checkedRange(
    maxSpanMs,
    (from, to) => from <= to,
    "Choose an end time at or after the start time.",
  )
    .transform(({ from, to }) => ({ from, to, end: "inclusive" as const }))
    .brand<"InclusiveTimeWindow">();

/** A checked `{ from, to }`: `from < to`, span capped. `within` reads `from <= t < to`. */
export type TimeWindow = z.output<ReturnType<typeof exclusiveWindowSchema>>;

/**
 * A checked `{ from, to }`: `from <= to`, span capped. `within` reads
 * `from <= t <= to`, so `from == to` keeps the rows at that instant.
 */
export type InclusiveTimeWindow = z.output<
  ReturnType<typeof inclusiveWindowSchema>
>;

/**
 * Either window, as `within` takes it. Only {@link parseTimeWindow} and
 * {@link timeWindowSchema} produce one; a raw `{ from, to }` is rejected.
 */
export type ParsedTimeWindow = TimeWindow | InclusiveTimeWindow;

/** The schema producing each window end. */
const windowSchemas = {
  exclusive: exclusiveWindowSchema,
  inclusive: inclusiveWindowSchema,
} satisfies Record<"exclusive" | "inclusive", (maxSpanMs: number) => z.ZodType>;

/** The span cap, and which window to produce (default `"exclusive"`). */
type WindowOptions = { maxSpanMs: number; end?: keyof typeof windowSchemas };

/**
 * Validates `{ from, to }` (dates or date strings) as a window at most
 * `maxSpanMs` long: a {@link TimeWindow} by default, an
 * {@link InclusiveTimeWindow} with `end: "inclusive"`. Put it in a router
 * input, so an invalid range is a 400 before any query runs; elsewhere use
 * {@link parseTimeWindow}.
 */
export function timeWindowSchema(options: {
  maxSpanMs: number;
  end?: "exclusive";
}): ReturnType<typeof exclusiveWindowSchema>;
export function timeWindowSchema(options: {
  maxSpanMs: number;
  end: "inclusive";
}): ReturnType<typeof inclusiveWindowSchema>;
export function timeWindowSchema({
  maxSpanMs,
  end = "exclusive",
}: WindowOptions) {
  return windowSchemas[end](maxSpanMs);
}

/**
 * Parses `input` with {@link timeWindowSchema}. Throws `InvalidRequestError`
 * (a 400 on tRPC and the public API) with the first failed check's message,
 * not a `ZodError`, which tRPC reports as a 500.
 */
export function parseTimeWindow(
  input: unknown,
  options: { maxSpanMs: number; end?: "exclusive" },
): TimeWindow;
export function parseTimeWindow(
  input: unknown,
  options: { maxSpanMs: number; end: "inclusive" },
): InclusiveTimeWindow;
export function parseTimeWindow(
  input: unknown,
  { maxSpanMs, end = "exclusive" }: WindowOptions,
): ParsedTimeWindow {
  const parsed = windowSchemas[end](maxSpanMs).safeParse(input);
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
