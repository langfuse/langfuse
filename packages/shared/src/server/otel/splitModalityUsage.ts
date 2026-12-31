const MODALITIES = ["text", "audio", "image"] as const;

type UsageCounts = Record<string, number>;

/**
 * Replaces an aggregate with its modality counts when they add up to it.
 *
 * LiveKit and Microsoft.Extensions.AI send `input_tokens` together with
 * `input_text_tokens` and `input_audio_tokens`. Those are usage types and
 * include cached tokens, so keeping all of them counts and prices the same
 * tokens more than once. Semantic-convention names (`audio.input_tokens`)
 * repeat the counts, but only they carry images and the cached share.
 *
 * `covered` holds the tokens to take out of each aggregate.
 */
export function splitModalityUsage(
  raw: UsageCounts,
  aggregates: { input: number | undefined; output: number | undefined },
) {
  const buckets: UsageCounts = {};
  const covered = { input: 0, cachedInput: 0, output: 0 };
  const rest = { ...raw };

  for (const direction of ["input", "output"] as const) {
    const parts = MODALITIES.map((modality) => {
      const usageType = `${direction}_${modality}_tokens`;
      const semconvKey = `${modality}.${direction}_tokens`;
      const count = raw[usageType] ?? raw[semconvKey] ?? 0;
      return { modality, usageType, semconvKey, count };
    });
    const isBreakdown =
      parts.some(({ usageType }) => raw[usageType] !== undefined) &&
      parts.reduce((total, { count }) => total + count, 0) ===
        aggregates[direction];
    if (!isBreakdown) continue;

    // Text on its own is what the aggregate already holds.
    const isTextOnly = parts.every(
      ({ modality, count }) => modality === "text" || count === 0,
    );

    for (const { modality, usageType, semconvKey, count } of parts) {
      // Only input has a cached share.
      const cachedKey =
        direction === "input"
          ? `${modality}.cache_read.input_tokens`
          : undefined;
      const cached = cachedKey === undefined ? 0 : (raw[cachedKey] ?? 0);
      const uncached = Math.max(count - cached, 0);

      if (uncached > 0 && !isTextOnly) {
        buckets[usageType] = uncached;
        covered[direction] += uncached;
      }
      if (cached > 0) {
        buckets[`input_cached_${modality}_tokens`] = cached;
        covered.cachedInput += cached;
      }
      delete rest[usageType];
      delete rest[semconvKey];
      if (cachedKey !== undefined) delete rest[cachedKey];
    }
  }

  return { buckets, covered, rest };
}
