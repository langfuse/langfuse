import { z } from "zod";

/** ChartThresholdOperator picks which side of a value counts as a breach. */
export const chartThresholdOperatorSchema = z.enum([
  "GT",
  "GTE",
  "LT",
  "LTE",
  "EQ",
  "NEQ",
]);

/**
 * ChartThreshold is the shared threshold line charts already draw: a raw
 * value, a comparison operator, a Tailwind palette colour, and an optional
 * label. Number tiles store the same shape and paint the tile from the
 * matching band.
 */
export const chartThresholdSchema = z.object({
  value: z.number(),
  operator: chartThresholdOperatorSchema,
  color: z.string().min(1).max(40),
  label: z.string().max(80).optional(),
});

export type ChartThreshold = z.infer<typeof chartThresholdSchema>;

export const chartThresholdListSchema = z.array(chartThresholdSchema).max(8);
