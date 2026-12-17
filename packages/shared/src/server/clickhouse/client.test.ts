import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ClickHouseSettings } from "@clickhouse/client";

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  close: vi.fn(async () => undefined),
  env: {
    CLICKHOUSE_URL: "http://localhost:8123",
    CLICKHOUSE_READ_ONLY_URL: undefined as string | undefined,
    CLICKHOUSE_EVENTS_READ_ONLY_URL: undefined as string | undefined,
    CLICKHOUSE_USER: "default",
    CLICKHOUSE_PASSWORD: "",
    CLICKHOUSE_AUTH_MODE: "password" as "password" | "jwt",
    CLICKHOUSE_JWT_TOKEN: undefined as string | undefined,
    CLICKHOUSE_DB: "default",
    LANGFUSE_JSON_BAD_UNICODE_ESCAPE: undefined as
      | "auto"
      | "no_throw"
      | "sanitize"
      | undefined,
    CLICKHOUSE_KEEP_ALIVE_IDLE_SOCKET_TTL: 9000,
    CLICKHOUSE_MAX_OPEN_CONNECTIONS: 25,
    CLICKHOUSE_ASYNC_INSERT_MAX_DATA_SIZE: undefined,
    CLICKHOUSE_ASYNC_INSERT_BUSY_TIMEOUT_MS: undefined,
    CLICKHOUSE_ASYNC_INSERT_BUSY_TIMEOUT_MIN_MS: undefined,
    CLICKHOUSE_LIGHTWEIGHT_DELETE_MODE: "alter_update",
    CLICKHOUSE_UPDATE_PARALLEL_MODE: "auto",
    CLICKHOUSE_DISABLE_LAZY_MATERIALIZATION: "auto",
    CLICKHOUSE_DISABLE_TOP_K_THROUGH_JOIN: "auto",
    CLICKHOUSE_DISABLE_FINAL_ON_JOINED_TABLES: "auto",
    LANGFUSE_LOG_LEVEL: "error",
    NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: undefined,
  },
}));

vi.mock("../../env", () => ({ env: mocks.env }));
vi.mock("@clickhouse/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@clickhouse/client")>();

  return {
    ...actual,
    createClient: mocks.createClient,
  };
});

import {
  ClickHouseClientManager,
  clickhouseClient,
  resolveClickhouseService,
  type PreferredClickhouseService,
} from "./client";
import { setClickHouseCompatibilityVersionForTests } from "./compatibility";
import { resetClickhouseAuthForTests } from "./auth";

describe("ClickHouseClientManager compatibility settings", () => {
  beforeEach(async () => {
    await ClickHouseClientManager.getInstance().closeAllConnections();
    mocks.env.LANGFUSE_JSON_BAD_UNICODE_ESCAPE = undefined;

    mocks.close.mockClear();
    mocks.createClient.mockReset();
    mocks.createClient.mockReturnValue({ close: mocks.close });
    mocks.env.CLICKHOUSE_DISABLE_LAZY_MATERIALIZATION = "auto";
    mocks.env.CLICKHOUSE_DISABLE_TOP_K_THROUGH_JOIN = "auto";
    setClickHouseCompatibilityVersionForTests(null);
  });

  it("applies resolved compatibility settings globally", () => {
    setClickHouseCompatibilityVersionForTests("26.5.5.8");

    clickhouseClient();

    expect(mocks.createClient).toHaveBeenCalledTimes(1);
    expect(
      mocks.createClient.mock.calls[0][0].clickhouse_settings,
    ).toMatchObject({
      query_plan_top_k_through_join: 0,
    });
  });

  it("sends settings of server-checked rules only when the server knows them", () => {
    const setting = "analyzer_compatibility_apply_final_to_all_joined_tables";

    setClickHouseCompatibilityVersionForTests("26.6.1.1193", new Set());
    clickhouseClient();
    setClickHouseCompatibilityVersionForTests(
      "26.6.1.9000",
      new Set([setting]),
    );
    clickhouseClient();

    expect(mocks.createClient).toHaveBeenCalledTimes(2);
    expect(
      mocks.createClient.mock.calls[0][0].clickhouse_settings,
    ).not.toHaveProperty(setting);
    expect(
      mocks.createClient.mock.calls[1][0].clickhouse_settings[setting],
    ).toBe(0);
  });

  it("lets explicit client settings override compatibility settings", () => {
    setClickHouseCompatibilityVersionForTests("26.5.5.8");

    clickhouseClient({
      clickhouse_settings: {
        query_plan_top_k_through_join: 1,
      } as ClickHouseSettings,
    });

    expect(mocks.createClient).toHaveBeenCalledTimes(1);
    expect(
      mocks.createClient.mock.calls[0][0].clickhouse_settings
        .query_plan_top_k_through_join,
    ).toBe(1);
  });

  it("uses a new cached client key after compatibility settings change", () => {
    clickhouseClient();
    setClickHouseCompatibilityVersionForTests("26.5.5.8");
    clickhouseClient();

    expect(mocks.createClient).toHaveBeenCalledTimes(2);
  });

  it("sets ClickHouse server timeout after the default client request timeout", () => {
    clickhouseClient();

    expect(
      mocks.createClient.mock.calls[0][0].clickhouse_settings,
    ).toMatchObject({
      timeout_before_checking_execution_speed: 0,
      max_execution_time: 35,
    });
  });

  it("sets ClickHouse server timeout just after the client request timeout", () => {
    clickhouseClient({ request_timeout: 120_000 });

    expect(
      mocks.createClient.mock.calls[0][0].clickhouse_settings,
    ).toMatchObject({
      timeout_before_checking_execution_speed: 0,
      max_execution_time: 125,
    });
  });

  it("uses a new cached client when response compression is enabled", () => {
    clickhouseClient();
    clickhouseClient({ compression: { response: true } });

    expect(mocks.createClient).toHaveBeenCalledTimes(2);
    expect(mocks.createClient.mock.calls[0][0].compression).toBeUndefined();
    expect(mocks.createClient.mock.calls[1][0].compression).toEqual({
      response: true,
    });
  });

  it("lets explicit client settings override derived timeout settings", () => {
    clickhouseClient({
      request_timeout: 120_000,
      clickhouse_settings: {
        timeout_before_checking_execution_speed: 10,
        max_execution_time: 60,
      } as ClickHouseSettings,
    });

    expect(
      mocks.createClient.mock.calls[0][0].clickhouse_settings,
    ).toMatchObject({
      timeout_before_checking_execution_speed: 10,
      max_execution_time: 60,
    });
  });

  it.each([
    ["no_throw", null, 0, "undefined"],
    ["auto", "24.3.0.0", undefined, "function"],
  ] as const)(
    "configures %s JSON handling",
    (
      mode,
      clickHouseVersion,
      expectedClickHouseSetting,
      expectedStringifyType,
    ) => {
      mocks.env.LANGFUSE_JSON_BAD_UNICODE_ESCAPE = mode;
      setClickHouseCompatibilityVersionForTests(clickHouseVersion);

      clickhouseClient();

      const config = mocks.createClient.mock.calls[0][0];
      expect(
        config.clickhouse_settings
          .input_format_json_throw_on_bad_escape_sequence,
      ).toBe(expectedClickHouseSetting);
      expect(typeof config.json?.stringify).toBe(expectedStringifyType);
    },
  );

  it("uses a new cached client when automatic JSON handling changes", () => {
    mocks.env.LANGFUSE_JSON_BAD_UNICODE_ESCAPE = "auto";
    const opts = {
      clickhouse_settings: {
        input_format_json_throw_on_bad_escape_sequence: 0,
      } as ClickHouseSettings,
    };

    clickhouseClient(opts);
    setClickHouseCompatibilityVersionForTests("24.4.0.0");
    clickhouseClient(opts);

    expect(mocks.createClient).toHaveBeenCalledTimes(2);
  });
});

describe("resolveClickhouseService", () => {
  const MAIN = "http://main:8123";
  const READ_REPLICA = "http://read-replica:8123";
  const EVENTS_READ_REPLICA = "http://events-read-replica:8123";

  beforeEach(async () => {
    await ClickHouseClientManager.getInstance().closeAllConnections();
    mocks.createClient.mockReset();
    mocks.createClient.mockReturnValue({ close: mocks.close });
  });

  // The label must name the node the client actually connects to, including
  // when an unset replica URL falls back to a less specific one.
  it.each<
    [
      PreferredClickhouseService | undefined,
      string | undefined,
      string | undefined,
      string,
      string,
    ]
  >([
    [undefined, READ_REPLICA, EVENTS_READ_REPLICA, "main", MAIN],
    ["ReadWrite", READ_REPLICA, EVENTS_READ_REPLICA, "main", MAIN],
    [
      "ReadOnly",
      READ_REPLICA,
      EVENTS_READ_REPLICA,
      "read_replica",
      READ_REPLICA,
    ],
    ["ReadOnly", undefined, EVENTS_READ_REPLICA, "main", MAIN],
    [
      "EventsReadOnly",
      READ_REPLICA,
      EVENTS_READ_REPLICA,
      "events_read_replica",
      EVENTS_READ_REPLICA,
    ],
    ["EventsReadOnly", READ_REPLICA, "", "read_replica", READ_REPLICA],
    ["EventsReadOnly", undefined, undefined, "main", MAIN],
  ])(
    "resolves %s (read_only=%s, events_read_only=%s) to %s",
    (
      preferred,
      readOnlyUrl,
      eventsReadOnlyUrl,
      expectedService,
      expectedUrl,
    ) => {
      const originalUrl = mocks.env.CLICKHOUSE_URL;
      mocks.env.CLICKHOUSE_URL = MAIN;
      mocks.env.CLICKHOUSE_READ_ONLY_URL = readOnlyUrl;
      mocks.env.CLICKHOUSE_EVENTS_READ_ONLY_URL = eventsReadOnlyUrl;
      try {
        expect(resolveClickhouseService(preferred)).toBe(expectedService);

        clickhouseClient({}, preferred);
        expect(mocks.createClient.mock.calls[0][0].url).toBe(expectedUrl);
      } finally {
        mocks.env.CLICKHOUSE_URL = originalUrl;
        mocks.env.CLICKHOUSE_READ_ONLY_URL = undefined;
        mocks.env.CLICKHOUSE_EVENTS_READ_ONLY_URL = undefined;
      }
    },
  );
});

describe("ClickHouseClientManager JWT authentication", () => {
  beforeEach(async () => {
    await ClickHouseClientManager.getInstance().closeAllConnections();
    mocks.close.mockClear();
    mocks.createClient.mockReset();
    mocks.createClient.mockImplementation(() => ({ close: mocks.close }));
    mocks.env.CLICKHOUSE_AUTH_MODE = "jwt";
    mocks.env.CLICKHOUSE_JWT_TOKEN = "token-a";
    resetClickhouseAuthForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
    mocks.env.CLICKHOUSE_AUTH_MODE = "password";
    mocks.env.CLICKHOUSE_JWT_TOKEN = undefined;
    resetClickhouseAuthForTests();
  });

  it("sends the access token instead of a username and password", () => {
    clickhouseClient();

    const config = mocks.createClient.mock.calls[0][0];
    expect(config.access_token).toBe("token-a");
    expect(config).not.toHaveProperty("username");
    expect(config).not.toHaveProperty("password");
  });

  it("replaces the client when the token changes and leaves the old one open", async () => {
    vi.useFakeTimers();
    const first = clickhouseClient({ request_timeout: 60_000 });

    mocks.env.CLICKHOUSE_JWT_TOKEN = "token-b";
    resetClickhouseAuthForTests();
    const second = clickhouseClient({ request_timeout: 60_000 });

    expect(second).not.toBe(first);
    expect(mocks.createClient.mock.calls[1][0].access_token).toBe("token-b");
    expect(clickhouseClient({ request_timeout: 60_000 })).toBe(second);

    // A response can stream on the old client for longer than its request
    // timeout, and closing the client would cut it.
    vi.advanceTimersByTime(24 * 3_600_000);
    expect(mocks.close).not.toHaveBeenCalled();

    // By now the old client is forgotten: shutdown closes only the current one.
    await ClickHouseClientManager.getInstance().closeAllConnections();
    expect(mocks.close).toHaveBeenCalledTimes(1);
  });
});
