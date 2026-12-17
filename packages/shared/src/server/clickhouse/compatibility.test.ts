import { beforeEach, describe, expect, it, vi } from "vitest";

const envMock = vi.hoisted(() => ({
  env: {
    CLICKHOUSE_DISABLE_LAZY_MATERIALIZATION: "auto",
    CLICKHOUSE_DISABLE_TOP_K_THROUGH_JOIN: "auto",
    CLICKHOUSE_ENABLE_SKIP_INDEXES_ON_DATA_READ: "auto",
    CLICKHOUSE_DISABLE_FINAL_ON_JOINED_TABLES: "auto",
  },
}));

const clientMock = vi.hoisted(() => ({
  createClient: vi.fn(),
}));

vi.mock("../../env", () => envMock);
vi.mock("@clickhouse/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clickhouse/client")>()),
  createClient: clientMock.createClient,
}));

import {
  getClickHouseCompatibilitySettings,
  initializeClickhouseCompatibility,
  resolveClickHouseJsonBadUnicodeEscapeMode,
  isClickHouseVersionInBand,
  parseClickHouseVersion,
  resolveClickHouseCompatibility,
  setClickHouseCompatibilityVersionForTests,
} from "./compatibility";

const noCompatibilitySettings = {};
const disableLazyMaterialization = {
  query_plan_optimize_lazy_materialization: 0,
};
const disableTopKThroughJoin = { query_plan_top_k_through_join: 0 };
const enableSkipIndexesOnDataRead = { use_skip_indexes_on_data_read: 1 };
const finalJoinSetting =
  "analyzer_compatibility_apply_final_to_all_joined_tables";
const disableFinalOnJoinedTables = { [finalJoinSetting]: 0 };
const knowsFinalJoinSetting = new Set([finalJoinSetting]);

describe("ClickHouse compatibility version parsing", () => {
  it("parses and compares ClickHouse build components", () => {
    expect(parseClickHouseVersion("26.5.1.882")).toMatchObject({
      major: 26,
      minor: 5,
      patch: 1,
      build: 882,
      tuple: [26, 5, 1, 882],
    });

    const band = {
      minInclusive: "26.5.1.651",
      maxExclusive: "26.5.6.70",
    };

    expect(isClickHouseVersionInBand("26.5.1.650", band)).toBe(false);
    expect(isClickHouseVersionInBand("26.5.1.651", band)).toBe(true);
    expect(isClickHouseVersionInBand("26.5.6.69", band)).toBe(true);
    expect(isClickHouseVersionInBand("26.5.6.70", band)).toBe(false);
  });

  it("parses dotted vendor suffixes after the build component", () => {
    expect(parseClickHouseVersion("25.4.1.1.altinitystable")).toMatchObject({
      major: 25,
      minor: 4,
      patch: 1,
      build: 1,
      tuple: [25, 4, 1, 1],
    });
  });
});

describe("resolveClickHouseCompatibility", () => {
  it.each([
    // Patch-parts lower bound and upstream fix.
    ["25.3.99.9999", noCompatibilitySettings],
    ["25.4.0.0", disableLazyMaterialization],
    ["26.4.1.1005", enableSkipIndexesOnDataRead],
    // Read-time skip-index evaluation, from the release that fixes the
    // patch-part read. It must stay off on 25.12, the Langfuse v4 minimum,
    // where it breaks reads of lightweight-update patch parts.
    ["25.12.11.4", disableLazyMaterialization],
    ["26.1.99.9999", disableLazyMaterialization],
    [
      "26.2.0.0",
      { ...disableLazyMaterialization, ...enableSkipIndexesOnDataRead },
    ],
    // Top-K introduction and the exact fix on each release line.
    ["26.5.1.650", enableSkipIndexesOnDataRead],
    [
      "26.5.1.651",
      { ...disableTopKThroughJoin, ...enableSkipIndexesOnDataRead },
    ],
    ["26.5.6.70", enableSkipIndexesOnDataRead],
    ["26.6.0.0", { ...disableTopKThroughJoin, ...enableSkipIndexesOnDataRead }],
    ["26.6.2.108", enableSkipIndexesOnDataRead],
    ["26.7.0.0", { ...disableTopKThroughJoin, ...enableSkipIndexesOnDataRead }],
    ["26.7.1.1334", enableSkipIndexesOnDataRead],
    ["26.7.2.0", { ...disableTopKThroughJoin, ...enableSkipIndexesOnDataRead }],
    ["26.7.2.11", enableSkipIndexesOnDataRead],
    ["26.7.99.9999", enableSkipIndexesOnDataRead],
    ["26.8.0.0", enableSkipIndexesOnDataRead],
    ["26.8.1.2041", enableSkipIndexesOnDataRead],
  ])("resolves automatic settings for %s", (version, expectedSettings) => {
    expect(resolveClickHouseCompatibility({ version }).settings).toEqual(
      expectedSettings,
    );
  });

  it("reports each independently computed compatibility flag", () => {
    const resolved = resolveClickHouseCompatibility({
      version: "26.5.5.8",
    });

    expect(resolved.settings).toEqual({
      ...disableTopKThroughJoin,
      ...enableSkipIndexesOnDataRead,
    });
    expect(resolved.flags).toEqual([
      expect.objectContaining({
        id: "disable-lazy-materialization-for-patch-parts",
        setting: "query_plan_optimize_lazy_materialization",
        matchesVersionBand: false,
        applied: false,
      }),
      expect.objectContaining({
        id: "disable-top-k-through-join",
        setting: "query_plan_top_k_through_join",
        matchesVersionBand: true,
        applied: true,
      }),
      expect.objectContaining({
        id: "enable-skip-indexes-on-data-read",
        setting: "use_skip_indexes_on_data_read",
        matchesVersionBand: true,
        applied: true,
      }),
      expect.objectContaining({
        id: "disable-final-on-joined-tables",
        setting: finalJoinSetting,
        matchesVersionBand: false,
        applied: false,
      }),
    ]);
  });

  it("applies compatibility overrides independently", () => {
    expect(
      resolveClickHouseCompatibility({
        version: "26.5.5.8",
        overrides: {
          CLICKHOUSE_DISABLE_LAZY_MATERIALIZATION: "true",
          CLICKHOUSE_DISABLE_TOP_K_THROUGH_JOIN: "false",
        },
      }).settings,
    ).toEqual({
      ...disableLazyMaterialization,
      ...enableSkipIndexesOnDataRead,
    });
  });
});

describe("disable-final-on-joined-tables", () => {
  // A 26.6 build with the backport knows the setting; open-source 26.6.1.1193
  // does not. The version alone cannot tell them apart.
  it.each([
    ["26.6.1.9000", knowsFinalJoinSetting, true],
    ["26.6.1.1193", new Set<string>(), false],
    ["26.8.1.2041", knowsFinalJoinSetting, true],
    // Detection failed or has not run.
    ["26.8.1.2041", null, false],
    ["26.8.1.2041", undefined, false],
    // Below the version band.
    ["26.5.99.9999", knowsFinalJoinSetting, false],
  ] as const)(
    "on %s with server settings %s applies: %s",
    (version, serverSettings, expected) => {
      const { settings } = resolveClickHouseCompatibility({
        version,
        serverSettings,
      });
      expect(finalJoinSetting in settings).toBe(expected);
      if (expected) expect(settings).toMatchObject(disableFinalOnJoinedTables);
    },
  );

  it("follows the override regardless of detection", () => {
    expect(
      resolveClickHouseCompatibility({
        version: "25.12.11.4",
        serverSettings: null,
        overrides: { CLICKHOUSE_DISABLE_FINAL_ON_JOINED_TABLES: "true" },
      }).settings,
    ).toMatchObject(disableFinalOnJoinedTables);
    expect(
      resolveClickHouseCompatibility({
        version: "26.8.1.2041",
        serverSettings: knowsFinalJoinSetting,
        overrides: { CLICKHOUSE_DISABLE_FINAL_ON_JOINED_TABLES: "false" },
      }).settings,
    ).not.toHaveProperty(finalJoinSetting);
  });
});

describe("initializeClickhouseCompatibility", () => {
  const mockServer = (options: {
    version: string;
    knownSettings?: string[];
    settingsQueryFails?: boolean;
  }) => {
    const query = vi.fn(async ({ query }: { query: string }) => {
      if (query.includes("version()")) {
        return { json: async () => [{ version: options.version }] };
      }
      if (options.settingsQueryFails) throw new Error("not allowed");
      return {
        json: async () =>
          (options.knownSettings ?? []).map((name) => ({ name })),
      };
    });
    clientMock.createClient.mockReturnValue({
      query,
      close: vi.fn(async () => undefined),
    });
    return query;
  };

  beforeEach(() => {
    clientMock.createClient.mockReset();
    setClickHouseCompatibilityVersionForTests(null);
  });

  it("asks system.settings for the settings the rules need", async () => {
    const query = mockServer({
      version: "26.6.1.9000",
      knownSettings: [finalJoinSetting],
    });

    await initializeClickhouseCompatibility();

    expect(query).toHaveBeenCalledWith(
      expect.objectContaining({
        query: expect.stringContaining("FROM system.settings"),
        query_params: { names: [finalJoinSetting] },
      }),
    );
    expect(getClickHouseCompatibilitySettings()).toMatchObject(
      disableFinalOnJoinedTables,
    );
  });

  it("leaves the setting off when the server does not know it", async () => {
    mockServer({ version: "26.6.1.1193", knownSettings: [] });

    await initializeClickhouseCompatibility();

    expect(getClickHouseCompatibilitySettings()).not.toHaveProperty(
      finalJoinSetting,
    );
  });

  it("keeps version rules when the settings lookup fails", async () => {
    mockServer({ version: "26.6.1.9000", settingsQueryFails: true });

    await initializeClickhouseCompatibility();

    const settings = getClickHouseCompatibilitySettings();
    expect(settings).not.toHaveProperty(finalJoinSetting);
    expect(settings).toMatchObject(enableSkipIndexesOnDataRead);
  });
});

describe("resolveClickHouseJsonBadUnicodeEscapeMode", () => {
  it.each([
    ["24.3.0.0", undefined, "v3.225.4", "sanitize"],
    ["24.4.0.0", "auto", "v3.225.4", "no_throw"],
    [null, "auto", "v3.225.4", "sanitize"],
    ["24.3.0.0", "no_throw", "v3.225.4", "no_throw"],
    ["25.12.0.0", "sanitize", "v4.17.0", "sanitize"],
    ["24.3.0.0", undefined, "v4.17.0", "no_throw"],
  ] as const)(
    "resolves %s / %s / %s to %s",
    (version, configuredMode, applicationVersion, expected) => {
      expect(
        resolveClickHouseJsonBadUnicodeEscapeMode({
          version,
          configuredMode,
          applicationVersion,
        }),
      ).toBe(expected);
    },
  );
});
