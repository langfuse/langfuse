const PROPERTY_SEED_ENV = "FAST_CHECK_SEED";

/**
 * Returns the fast-check seed for one property: its checked-in seed, or the
 * `FAST_CHECK_SEED` override. Gating CI must replay the same inputs on every
 * run. The scheduled property-exploration workflow runs every test file that
 * imports this helper with one random seed; a failing file reproduces locally
 * with `FAST_CHECK_SEED=<seed>`.
 */
export function propertySeed(label: string, checkedInSeed: number): number {
  const override = process.env[PROPERTY_SEED_ENV]?.trim();
  const seed = override ? Number(override) : checkedInSeed;
  if (!Number.isSafeInteger(seed)) {
    throw new TypeError(
      `${PROPERTY_SEED_ENV} must be an integer, got ${override}`,
    );
  }
  // Log before running so a Vitest timeout still leaves the input sequence reproducible.
  process.stderr.write(
    `${label}: seed=${seed}${override ? ` (from ${PROPERTY_SEED_ENV})` : ""}\n`,
  );
  return seed;
}
