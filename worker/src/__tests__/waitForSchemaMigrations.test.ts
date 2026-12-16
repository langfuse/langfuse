import { describe, expect, it } from "vitest";
import { findPendingMigrations } from "../utils/waitForSchemaMigrations";

const bundledPostgres = ["20260101_a", "20260102_b"];

describe("findPendingMigrations", () => {
  it.each([
    {
      name: "nothing applied yet",
      appliedPostgres: [],
      clickhouse: null,
      expected: {
        postgres: bundledPostgres,
        clickhouse: "version 3 (database at none)",
      },
    },
    {
      name: "web still migrating",
      appliedPostgres: ["20260101_a"],
      clickhouse: { version: 2, dirty: false },
      expected: {
        postgres: ["20260102_b"],
        clickhouse: "version 3 (database at 2)",
      },
    },
    {
      name: "latest ClickHouse migration failed",
      appliedPostgres: bundledPostgres,
      clickhouse: { version: 3, dirty: true },
      expected: {
        postgres: [],
        clickhouse: "version 3 is dirty: its migration failed",
      },
    },
    {
      name: "up to date",
      appliedPostgres: bundledPostgres,
      clickhouse: { version: 3, dirty: false },
      expected: { postgres: [], clickhouse: undefined },
    },
    {
      name: "database ahead of the worker",
      appliedPostgres: [...bundledPostgres, "20260103_c"],
      clickhouse: { version: 4, dirty: true },
      expected: { postgres: [], clickhouse: undefined },
    },
  ])("$name", ({ appliedPostgres, clickhouse, expected }) => {
    expect(
      findPendingMigrations({
        bundledPostgres,
        appliedPostgres,
        bundledClickhouseVersion: 3,
        clickhouse,
      }),
    ).toEqual(expected);
  });
});
