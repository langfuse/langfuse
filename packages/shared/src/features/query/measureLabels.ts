/**
 * Display names for measures whose id, read as words, would mislead. The
 * observations and events tables call output tokens per second "Tokens per
 * second", so the dashboard measure over all tokens says "Total".
 */
const MEASURE_LABEL_OVERRIDES: Readonly<Record<string, string>> = {
  tokensPerSecond: "Total tokens per second",
};

/**
 * A measure's display name in sentence case when its id must not be shown as
 * words, else undefined; callers format the id themselves.
 */
export function measureLabelOverride(measure: string): string | undefined {
  return MEASURE_LABEL_OVERRIDES[measure];
}
