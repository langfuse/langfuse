/* eslint-disable @typescript-eslint/no-use-before-define */
import { createClient, type ClickHouseSettings } from "@clickhouse/client";
import type { NodeClickHouseClientConfigOptions } from "@clickhouse/client/dist/config";

import { VERSION } from "../../constants/VERSION";
import { env } from "../../env";
import { logger } from "../logger";
import { compareParsedVersions } from "../utils/compareVersions";
import { ClickHouseLogger, mapLogLevel } from "./clickhouse-logger";
import { getClickhouseAuth } from "./auth";

type ClickHouseVersionTuple = readonly [number, number, number, number];

type ClickHouseVersion = {
  raw: string;
  major: number;
  minor: number;
  patch: number;
  build: number;
  tuple: ClickHouseVersionTuple;
};

type ClickHouseVersionBand = {
  minInclusive: string;
  maxExclusive?: string;
};

type ClickHouseCompatibilityEnvKey =
  | "CLICKHOUSE_DISABLE_LAZY_MATERIALIZATION"
  | "CLICKHOUSE_DISABLE_TOP_K_THROUGH_JOIN"
  | "CLICKHOUSE_ENABLE_SKIP_INDEXES_ON_DATA_READ"
  | "CLICKHOUSE_DISABLE_FINAL_ON_JOINED_TABLES";

type ClickHouseCompatibilityEnvValue = "auto" | "true" | "false";

type ClickHouseCompatibilityRule = {
  id: string;
  setting: string;
  value: ClickHouseSettings[string];
  reason: string;
  versionBands: ClickHouseVersionBand[];
  /**
   * In "auto", apply only if every configured server lists `setting` in
   * `system.settings`: for settings in some patch releases only, which the
   * version cannot tell.
   */
  requiresServerSetting?: boolean;
  overrideEnvKey: ClickHouseCompatibilityEnvKey;
};

type ComputedClickHouseCompatibilityFlag = {
  id: string;
  setting: string;
  value: ClickHouseSettings[string];
  reason: string;
  override: ClickHouseCompatibilityEnvValue;
  versionBands: ClickHouseVersionBand[];
  matchesVersionBand: boolean;
  applied: boolean;
};

type ResolveClickHouseCompatibilityParams = {
  version?: string | null;
  /**
   * The `requiresServerSetting` settings every server knows; null or missing
   * if unknown, which keeps those rules off in "auto".
   */
  serverSettings?: ReadonlySet<string> | null;
  overrides?: Partial<
    Record<ClickHouseCompatibilityEnvKey, ClickHouseCompatibilityEnvValue>
  >;
};

type ResolvedClickHouseCompatibility = {
  settings: ClickHouseSettings;
  appliedRules: ClickHouseCompatibilityRule[];
  parsedVersion: ClickHouseVersion | null;
  flags: ComputedClickHouseCompatibilityFlag[];
};

const CLICKHOUSE_COMPATIBILITY_RULES: ClickHouseCompatibilityRule[] = [
  {
    id: "disable-lazy-materialization-for-patch-parts",
    setting: "query_plan_optimize_lazy_materialization",
    value: 0,
    reason:
      "Work around ClickHouse #102904, where lazy materialization can lose `_block_number` while reading lightweight-update patch parts.",
    versionBands: [{ minInclusive: "25.4.0.0", maxExclusive: "26.4.1.1005" }],
    overrideEnvKey: "CLICKHOUSE_DISABLE_LAZY_MATERIALIZATION",
  },
  {
    id: "disable-top-k-through-join",
    setting: "query_plan_top_k_through_join",
    value: 0,
    reason:
      "Work around ClickHouse #109210, where top-K-through-join can leave lazy materialization with a dangling filter input.",
    versionBands: [
      { minInclusive: "26.5.1.651", maxExclusive: "26.5.6.70" },
      { minInclusive: "26.6.0.0", maxExclusive: "26.6.2.108" },
      { minInclusive: "26.7.0.0", maxExclusive: "26.7.1.1334" },
      { minInclusive: "26.7.2.0", maxExclusive: "26.7.2.11" },
    ],
    overrideEnvKey: "CLICKHOUSE_DISABLE_TOP_K_THROUGH_JOIN",
  },
  {
    id: "enable-skip-indexes-on-data-read",
    setting: "use_skip_indexes_on_data_read",
    value: 1,
    reason:
      "Evaluate skip indexes at granule read time to cut query startup latency. Held back below 26.2, where reading a column patched by a lightweight update fails with `Not found column _part_offset in block`.",
    versionBands: [{ minInclusive: "26.2.0.0" }],
    overrideEnvKey: "CLICKHOUSE_ENABLE_SKIP_INDEXES_ON_DATA_READ",
  },
  {
    id: "disable-final-on-joined-tables",
    setting: "analyzer_compatibility_apply_final_to_all_joined_tables",
    value: 0,
    reason:
      "Apply FINAL only to the table it is written on. With `compatibility` below 26.6, FINAL on the left-most table of a JOIN also applies to the joined tables, e.g. `scores FINAL JOIN events_core` (ClickHouse #108979).",
    versionBands: [{ minInclusive: "26.6.0.0" }],
    requiresServerSetting: true,
    overrideEnvKey: "CLICKHOUSE_DISABLE_FINAL_ON_JOINED_TABLES",
  },
];

/** The settings that rules with `requiresServerSetting` need the server to know. */
const SERVER_SETTINGS_TO_DETECT = CLICKHOUSE_COMPATIBILITY_RULES.filter(
  (rule) => rule.requiresServerSetting,
).map((rule) => rule.setting);

type ClickHouseCompatibilityState = {
  version: string | null;
  serverSettings: ReadonlySet<string> | null;
  initialization: Promise<void> | null;
};

declare global {
  var clickhouseCompatibilityState: ClickHouseCompatibilityState | undefined;
}

// One state per process, not per copy of this module: the web server bundles
// its startup hook and its route handlers separately, and the settings
// resolved at startup must be the ones the route handlers send.
const getCompatibilityState = (): ClickHouseCompatibilityState => {
  if (!globalThis.clickhouseCompatibilityState) {
    globalThis.clickhouseCompatibilityState = {
      version: null,
      serverSettings: null,
      initialization: null,
    };
  }
  return globalThis.clickhouseCompatibilityState;
};

/** @internal */
export const parseClickHouseVersion = (
  rawVersion: string,
): ClickHouseVersion | null => {
  const match = rawVersion
    .trim()
    .match(/^v?(\d+)\.(\d+)\.(\d+)(?:\.(\d+))?(?:[.+-].+)?$/);
  if (!match) return null;

  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  const build = Number(match[4] ?? 0);

  if (![major, minor, patch, build].every(Number.isSafeInteger)) return null;

  return {
    raw: rawVersion,
    major,
    minor,
    patch,
    build,
    tuple: [major, minor, patch, build],
  };
};

const parsedVersionBoundCache = new Map<string, ClickHouseVersion>();
const parseVersionBound = (version: string): ClickHouseVersion => {
  const cached = parsedVersionBoundCache.get(version);
  if (cached) return cached;

  const parsed = parseClickHouseVersion(version);
  if (!parsed) {
    throw new Error(
      `Invalid ClickHouse compatibility version bound: ${version}`,
    );
  }

  parsedVersionBoundCache.set(version, parsed);
  return parsed;
};

/** @internal */
export const isClickHouseVersionInBand = (
  version: string | ClickHouseVersion,
  band: ClickHouseVersionBand,
): boolean => {
  const parsedVersion =
    typeof version === "string" ? parseClickHouseVersion(version) : version;
  if (!parsedVersion) return false;

  const min = parseVersionBound(band.minInclusive);
  if (compareParsedVersions(parsedVersion, min) < 0) {
    return false;
  }

  if (band.maxExclusive) {
    const max = parseVersionBound(band.maxExclusive);
    return compareParsedVersions(parsedVersion, max) < 0;
  }

  return true;
};

// The setting was introduced in ClickHouse 24.4.
const CLICKHOUSE_JSON_BAD_UNICODE_ESCAPE_MIN_VERSION = "24.4.0.0";

type ClickHouseJsonBadUnicodeEscapeMode = NonNullable<
  typeof env.LANGFUSE_JSON_BAD_UNICODE_ESCAPE
>;

type ResolvedClickHouseJsonBadUnicodeEscapeMode = Exclude<
  ClickHouseJsonBadUnicodeEscapeMode,
  "auto"
>;

/** @internal */
export const resolveClickHouseJsonBadUnicodeEscapeMode = ({
  version,
  configuredMode,
  applicationVersion = VERSION,
}: {
  version?: string | null;
  configuredMode?: ClickHouseJsonBadUnicodeEscapeMode;
  applicationVersion?: string;
} = {}): ResolvedClickHouseJsonBadUnicodeEscapeMode => {
  const mode =
    configuredMode ??
    (applicationVersion.startsWith("v4.") ? "no_throw" : "auto");

  if (mode !== "auto") return mode;

  return version &&
    isClickHouseVersionInBand(version, {
      minInclusive: CLICKHOUSE_JSON_BAD_UNICODE_ESCAPE_MIN_VERSION,
    })
    ? "no_throw"
    : "sanitize";
};

export const getClickHouseJsonBadUnicodeEscapeMode = () =>
  resolveClickHouseJsonBadUnicodeEscapeMode({
    version: getCompatibilityState().version,
    configuredMode: env.LANGFUSE_JSON_BAD_UNICODE_ESCAPE,
  });

/** @internal */
export const resolveClickHouseCompatibility = ({
  version,
  serverSettings,
  overrides,
}: ResolveClickHouseCompatibilityParams = {}): ResolvedClickHouseCompatibility => {
  const parsedVersion = version ? parseClickHouseVersion(version) : null;
  const settings: ClickHouseSettings = {};
  const appliedRules: ClickHouseCompatibilityRule[] = [];
  const flags: ComputedClickHouseCompatibilityFlag[] = [];

  for (const rule of CLICKHOUSE_COMPATIBILITY_RULES) {
    const override =
      overrides?.[rule.overrideEnvKey] ?? env[rule.overrideEnvKey] ?? "auto";
    const matchesVersionBand =
      parsedVersion !== null &&
      rule.versionBands.some((band) =>
        isClickHouseVersionInBand(parsedVersion, band),
      );

    const serverKnowsSetting =
      !rule.requiresServerSetting ||
      (serverSettings?.has(rule.setting) ?? false);

    const applied =
      override === "true" ||
      (override === "auto" && matchesVersionBand && serverKnowsSetting);

    flags.push({
      id: rule.id,
      setting: rule.setting,
      value: rule.value,
      reason: rule.reason,
      override,
      versionBands: rule.versionBands,
      matchesVersionBand,
      applied,
    });

    if (applied) {
      settings[rule.setting] = rule.value;
      appliedRules.push(rule);
    }
  }

  return { settings, appliedRules, parsedVersion, flags };
};

export const getClickHouseCompatibilitySettings = (): ClickHouseSettings => {
  const { version, serverSettings } = getCompatibilityState();
  return resolveClickHouseCompatibility({ version, serverSettings }).settings;
};

/**
 * ClickHouse server version detected at startup, or null when detection
 * failed or has not run.
 */
export const getDetectedClickHouseVersion = (): string | null =>
  getCompatibilityState().version;

export const initializeClickhouseCompatibility = async (): Promise<void> => {
  const state = getCompatibilityState();
  if (state.initialization) return state.initialization;

  state.initialization = (async () => {
    try {
      const clickHouseVersion = await fetchClickHouseVersion();
      const serverSettings = await fetchSettingsKnownByAllServers();
      const resolved = resolveClickHouseCompatibility({
        version: clickHouseVersion,
        serverSettings,
      });

      logger.info("Resolved ClickHouse compatibility", {
        clickhouseVersion: clickHouseVersion,
        parsedClickHouseVersion: resolved.parsedVersion,
        detectedServerSettings: serverSettings ? [...serverSettings] : null,
        computedCompatibilityFlags: resolved.flags,
        settings: resolved.settings,
      });

      if (!resolved.parsedVersion) {
        throw new Error(
          `ClickHouse returned an unsupported version: ${clickHouseVersion}`,
        );
      }

      state.version = clickHouseVersion;
      state.serverSettings = serverSettings;

      if (resolved.appliedRules.length > 0) {
        logger.info("Applying ClickHouse compatibility settings", {
          clickhouseVersion: clickHouseVersion,
          settings: resolved.settings,
          rules: resolved.appliedRules.map((rule) => ({
            id: rule.id,
            setting: rule.setting,
            reason: rule.reason,
          })),
        });
      } else {
        logger.info("No ClickHouse compatibility settings required", {
          clickhouseVersion: clickHouseVersion,
        });
      }
    } catch (error) {
      logger.warn(
        "Failed to detect ClickHouse version; continuing without automatic compatibility settings",
        {
          error: error instanceof Error ? error.message : String(error),
        },
      );
    }
  })();

  return state.initialization;
};

const fetchClickHouseVersion = async (): Promise<string> => {
  const client = createClient(getProbeClientConfig(env.CLICKHOUSE_URL));

  try {
    const result = await client.query({
      query: "SELECT version() AS version",
      format: "JSONEachRow",
    });
    const rows = await result.json<{ version: string }>();
    const version = rows[0]?.version;

    if (!version) {
      throw new Error("ClickHouse version query returned no version");
    }

    return version;
  } finally {
    await client.close();
  }
};

/**
 * The SERVER_SETTINGS_TO_DETECT that the main and every read-only server know,
 * since queries go to all of them; null if a lookup fails.
 */
const fetchSettingsKnownByAllServers =
  async (): Promise<ReadonlySet<string> | null> => {
    const urls = new Set([
      env.CLICKHOUSE_URL,
      ...[
        env.CLICKHOUSE_READ_ONLY_URL,
        env.CLICKHOUSE_EVENTS_READ_ONLY_URL,
      ].filter((url): url is string => Boolean(url)),
    ]);
    let common: ReadonlySet<string> = new Set(SERVER_SETTINGS_TO_DETECT);
    for (const known of await Promise.all(
      [...urls].map(fetchKnownServerSettings),
    )) {
      if (!known) return null;
      common = new Set([...common].filter((setting) => known.has(setting)));
    }
    return common;
  };

/** The subset of SERVER_SETTINGS_TO_DETECT the server knows, or null if the lookup fails. */
const fetchKnownServerSettings = async (
  url: string,
): Promise<ReadonlySet<string> | null> => {
  const client = createClient(getProbeClientConfig(url));
  try {
    const result = await client.query({
      query:
        "SELECT name FROM system.settings WHERE name IN {names:Array(String)}",
      query_params: { names: SERVER_SETTINGS_TO_DETECT },
      format: "JSONEachRow",
    });
    const rows = await result.json<{ name: string }>();
    return new Set(rows.map((row) => row.name));
  } catch (error) {
    logger.warn(
      "Failed to read ClickHouse settings; compatibility rules that need a server setting stay off",
      {
        settings: SERVER_SETTINGS_TO_DETECT,
        error: error instanceof Error ? error.message : String(error),
      },
    );
    return null;
  } finally {
    await client.close();
  }
};

const getProbeClientConfig = (
  url: string,
): NodeClickHouseClientConfigOptions => {
  return {
    url,
    ...getClickhouseAuth().config,
    database: env.CLICKHOUSE_DB,
    application: `langfuse/${VERSION.replace("v", "")}`,
    request_timeout: 10_000,
    log: {
      LoggerClass: ClickHouseLogger,
      level: mapLogLevel(env.LANGFUSE_LOG_LEVEL ?? "info"),
    },
  };
};

/** @internal */
export const setClickHouseCompatibilityVersionForTests = (
  version: string | null,
  serverSettings: ReadonlySet<string> | null = null,
): void => {
  globalThis.clickhouseCompatibilityState = {
    version,
    serverSettings,
    initialization: null,
  };
};
