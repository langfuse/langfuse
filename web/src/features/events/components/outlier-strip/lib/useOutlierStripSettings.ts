import { useMemo } from "react";
import { z } from "zod";
import useLocalStorage from "@/src/components/useLocalStorage";

/**
 * The strip's per-user chart settings as ONE zod-validated localStorage
 * object. localStorage is user-editable and cross-tab-writable; validating at
 * a single seam (instead of per-key ad-hoc sanitizers) makes corrupted or
 * legacy values structurally incapable of crashing the page — every field
 * independently falls back to its default via `.catch`.
 */
const modeSchema = z.enum(["count", "cost", "latency"]);
type OutlierStripMode = z.infer<typeof modeSchema>;

const outlierStripSettingsSchema = (defaultMode: OutlierStripMode) =>
  z
    .object({
      mode: modeSchema.catch(defaultMode),
      latencyAgg: z.enum(["p95", "p50"]).catch("p95"),
      costAgg: z.enum(["sum"]).catch("sum"),
    })
    .catch({ mode: defaultMode, latencyAgg: "p95", costAgg: "sum" });

export type OutlierStripSettings = z.infer<
  ReturnType<typeof outlierStripSettingsSchema>
>;

const OUTLIER_STRIP_SETTINGS_VERSION = 1;
const STORAGE_KEY = "events-pulse-chart-settings";

const parseOutlierStripSettings = (
  raw: unknown,
  defaultMode: OutlierStripMode,
) => {
  const settings = outlierStripSettingsSchema(defaultMode).parse(raw ?? {});
  const isCurrentVersion = z
    .object({ version: z.literal(OUTLIER_STRIP_SETTINGS_VERSION) })
    .safeParse(raw).success;

  return isCurrentVersion ? settings : { ...settings, mode: defaultMode };
};

/**
 * `defaultMode` is the metric shown until the user picks one. A strip with its
 * own default also keeps its own saved choice.
 */
export function useOutlierStripSettings(
  defaultMode: OutlierStripMode = "count",
): {
  settings: OutlierStripSettings;
  update: (patch: Partial<OutlierStripSettings>) => void;
} {
  const [raw, setRaw] = useLocalStorage<unknown>(
    defaultMode === "count" ? STORAGE_KEY : STORAGE_KEY + ":" + defaultMode,
    {},
  );
  const settings = useMemo(
    () => parseOutlierStripSettings(raw, defaultMode),
    [raw, defaultMode],
  );
  return {
    settings,
    update: (patch) =>
      setRaw({
        version: OUTLIER_STRIP_SETTINGS_VERSION,
        ...settings,
        ...patch,
      }),
  };
}
