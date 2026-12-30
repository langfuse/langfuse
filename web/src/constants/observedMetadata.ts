// Bounds — metadata is user-shaped and unbounded, so every axis is capped:
// sampled rows per fetch, key string length, keys kept per project, values
// kept per key, and values kept per project in total (the store enforces the
// per-project caps on merge; entries beyond a cap are dropped, first-observed
// wins).
export const METADATA_SAMPLE_ROWS = 30;
export const MAX_PATHS_PER_PROJECT = 200;
export const MAX_VALUES_PER_KEY = 5;
// Hard per-project total. With today's caps the effective bound is the
// product 200 × 5 = 1000; this backstop binds only against drifted persisted
// state (older schema, tampered localStorage) or a future per-key cap raise.
export const MAX_VALUES_PER_PROJECT = 1024;
