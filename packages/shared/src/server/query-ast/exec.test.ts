import { describe, expect, it, vi } from "vitest";

import { queryClickhouse } from "../repositories/clickhouse";
import { getClickhouseKysely } from "./dialect";
import { queryClickhouseAst } from "./exec";

vi.mock("../repositories/clickhouse", () => ({
  queryClickhouse: vi.fn().mockResolvedValue([]),
}));

describe("queryClickhouseAst request_timeout", () => {
  it.each([
    {
      when: "derives it from max_execution_time, rounded up, plus slack",
      opts: { clickhouseSettings: { max_execution_time: 10.2 } },
      expected: { request_timeout: 26_000 },
    },
    {
      when: "keeps an explicit request_timeout",
      opts: {
        clickhouseSettings: { max_execution_time: 10 },
        clickhouseConfigs: { request_timeout: 5_000 },
      },
      expected: { request_timeout: 5_000 },
    },
    {
      when: "derives none when max_execution_time is 0 (no limit)",
      opts: { clickhouseSettings: { max_execution_time: 0 } },
      expected: undefined,
    },
  ])("$when", async ({ opts, expected }) => {
    vi.mocked(queryClickhouse).mockClear();
    await queryClickhouseAst(
      getClickhouseKysely().selectFrom("events as e").select("e.span_id"),
      { projectId: "p", ...opts },
    );
    expect(
      vi.mocked(queryClickhouse).mock.calls[0][0].clickhouseConfigs,
    ).toEqual(expected);
  });
});
