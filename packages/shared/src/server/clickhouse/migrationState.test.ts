import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  close: vi.fn(async () => undefined),
  env: {
    CLICKHOUSE_URL: "http://localhost:8123",
    CLICKHOUSE_DB: "default",
    CLICKHOUSE_AUTH_MODE: "jwt" as "password" | "jwt",
    CLICKHOUSE_JWT_TOKEN: "token-a",
    LANGFUSE_LOG_LEVEL: "error",
  },
}));

vi.mock("../../env", () => ({ env: mocks.env }));
vi.mock("@clickhouse/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@clickhouse/client")>();
  return { ...actual, createClient: mocks.createClient };
});

import { resetClickhouseAuthForTests } from "./auth";
import { openClickhouseMigrationStateReader } from "./migrationState";

describe("openClickhouseMigrationStateReader", () => {
  afterEach(() => {
    mocks.env.CLICKHOUSE_JWT_TOKEN = "token-a";
    resetClickhouseAuthForTests();
  });

  it("opens a new client when the access token changes during a wait", async () => {
    // No schema_migrations table yet: every read is one query.
    mocks.createClient.mockImplementation(() => ({
      query: async () => ({ json: async () => [] }),
      close: mocks.close,
    }));
    const reader = openClickhouseMigrationStateReader();

    await reader.read();
    await reader.read();
    expect(mocks.createClient).toHaveBeenCalledTimes(1);

    mocks.env.CLICKHOUSE_JWT_TOKEN = "token-b";
    resetClickhouseAuthForTests();
    await reader.read();

    expect(mocks.createClient).toHaveBeenCalledTimes(2);
    expect(mocks.createClient.mock.calls[1][0].access_token).toBe("token-b");
    expect(mocks.close).toHaveBeenCalledTimes(1);

    await reader.close();
    expect(mocks.close).toHaveBeenCalledTimes(2);
  });
});
