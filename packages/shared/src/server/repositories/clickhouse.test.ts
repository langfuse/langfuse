import { ClickHouseError } from "@clickhouse/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  recordOutcome: vi.fn(),
  recordElapsed: vi.fn(),
}));

vi.mock("../clickhouse/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../clickhouse/client")>()),
  clickhouseClient: () => ({ query: mocks.query }),
}));

vi.mock("../clickhouse/queryOutcome", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../clickhouse/queryOutcome")>()),
  recordClickHouseQueryOutcome: mocks.recordOutcome,
  recordClickHouseQueryElapsed: mocks.recordElapsed,
}));

import { clickHouseQueryErrorCode } from "../clickhouse/queryOutcome";
import {
  ClickHouseQueryAbortedError,
  isProgressRow,
  queryClickhouse,
  queryClickhouseWithProgress,
} from "./clickhouse";

const summary = { elapsed_ns: "1000000" };

function response(events: unknown[], afterStream?: () => void) {
  return {
    query_id: "query-id",
    response_headers: { "x-clickhouse-summary": JSON.stringify(summary) },
    stream: async function* () {
      yield events.map((event) => ({ json: () => event }));
      afterStream?.();
    },
  };
}

async function collect(
  opts: Parameters<typeof queryClickhouseWithProgress>[0] = {
    query: "SELECT 1",
  },
) {
  const events = [];
  for await (const event of queryClickhouseWithProgress(opts)) {
    events.push(event);
  }
  return events;
}

beforeEach(() => vi.resetAllMocks());

describe("queryClickhouseWithProgress", () => {
  it("retries a request failure and records success once", async () => {
    mocks.query
      .mockRejectedValueOnce(new Error("socket hang up"))
      .mockResolvedValueOnce(response([{ row: { id: "row-1" } }]));

    expect(await collect()).toEqual([{ row: { id: "row-1" } }]);
    expect(mocks.query).toHaveBeenCalledTimes(2);
    expect(mocks.recordOutcome).toHaveBeenCalledOnce();
    expect(mocks.recordOutcome.mock.calls[0][0]).toBe("success");
    expect(mocks.recordElapsed).toHaveBeenCalledOnce();
    expect(mocks.recordElapsed.mock.calls[0][0]).toEqual(summary);
  });

  it.each([
    ["10", "13"],
    ["0", "0"],
    [undefined, undefined],
  ])("preserves progress totals on retry: %s", async (total, retriedTotal) => {
    const first = Object.freeze({
      read_rows: "3",
      read_bytes: "30",
      elapsed_ns: "10",
      total_rows_to_read: total,
    });
    const second = Object.freeze({
      ...first,
      read_rows: "8",
      read_bytes: "80",
      elapsed_ns: "20",
    });
    mocks.query
      .mockResolvedValueOnce(
        response([{ progress: first }], () => {
          throw new Error("connection reset");
        }),
      )
      .mockResolvedValueOnce(response([{ progress: second }]));

    const events = await collect();

    expect(mocks.query).toHaveBeenCalledTimes(2);
    expect(events.filter(isProgressRow).map((event) => event.progress)).toEqual(
      [
        first,
        {
          ...second,
          read_rows: "11",
          read_bytes: "110",
          elapsed_ns: "30",
          total_rows_to_read: retriedTotal,
        },
      ],
    );
  });

  it.each([1, 3])(
    "honors abort with %i buffered rows, including at EOF",
    async (count) => {
      const controller = new AbortController();
      mocks.query.mockResolvedValueOnce(
        response(Array.from({ length: count }, (_, id) => ({ row: { id } }))),
      );
      const stream = queryClickhouseWithProgress({
        query: "SELECT 1",
        abortSignal: controller.signal,
      });
      expect((await stream.next()).value).toEqual({ row: { id: 0 } });
      controller.abort();
      await expect(stream.next()).rejects.toBeInstanceOf(
        ClickHouseQueryAbortedError,
      );
      expect(mocks.query).toHaveBeenCalledOnce();
      expect(mocks.recordOutcome).toHaveBeenCalledOnce();
      expect(mocks.recordOutcome.mock.calls[0][0]).toBe("client_closed");
      expect(mocks.recordElapsed).not.toHaveBeenCalled();
    },
  );

  it.each([
    [{ row: { id: "row-1" } }, "error"],
    [{ exception: "Code: 159. DB::Exception: Timeout exceeded" }, "timeout"],
  ])("counts closure without an abort once: %j", async (event, outcome) => {
    mocks.query.mockResolvedValueOnce(response([event]));
    const stream = queryClickhouseWithProgress({ query: "SELECT 1" });
    await stream.next();
    await stream.return(undefined);
    expect(mocks.recordOutcome).toHaveBeenCalledOnce();
    expect(mocks.recordOutcome.mock.calls[0][0]).toBe(outcome);
    expect(mocks.recordElapsed).not.toHaveBeenCalled();
  });

  it("counts an abort followed by an early return as client_closed", async () => {
    const controller = new AbortController();
    mocks.query.mockResolvedValueOnce(
      response([{ row: { id: 0 } }, { row: { id: 1 } }]),
    );
    const stream = queryClickhouseWithProgress({
      query: "SELECT 1",
      abortSignal: controller.signal,
    });
    await stream.next();
    controller.abort();
    await stream.return(undefined);
    expect(mocks.recordOutcome).toHaveBeenCalledOnce();
    expect(mocks.recordOutcome.mock.calls[0][0]).toBe("client_closed");
  });

  it.each([
    ["the caller's deadline abort", "client_timeout"],
    ["ClickHouse's max_execution_time", "timeout_exceeded"],
  ])(
    "counts a caller deadline enforced by %s as deadline",
    async (_side, errorCode) => {
      const controller = new AbortController();
      const clickhouseFirst = errorCode === "timeout_exceeded";
      mocks.query.mockResolvedValueOnce(
        response(
          clickhouseFirst
            ? [
                { row: { id: 0 } },
                {
                  exception:
                    "Code: 159. DB::Exception: Timeout exceeded: elapsed 9.33 ms, maximum: 5 ms. (TIMEOUT_EXCEEDED) (version 26.6.1.2455 (official build))",
                },
              ]
            : [{ row: { id: 0 } }, { row: { id: 1 } }],
        ),
      );
      const stream = queryClickhouseWithProgress({
        query: "SELECT 1",
        abortSignal: controller.signal,
        callerDeadline: true,
      });
      await stream.next();
      if (clickhouseFirst) {
        await stream.next();
      } else {
        controller.abort(
          new DOMException(
            "The operation was aborted due to timeout",
            "TimeoutError",
          ),
        );
        await expect(stream.next()).rejects.toBeInstanceOf(
          ClickHouseQueryAbortedError,
        );
      }
      expect(mocks.recordOutcome).toHaveBeenCalledOnce();
      const [outcome, , , , , error] = mocks.recordOutcome.mock.calls[0];
      expect(outcome).toBe("deadline");
      expect(clickHouseQueryErrorCode(error)).toBe(errorCode);
    },
  );

  it("keeps a socket timeout under a caller deadline a timeout", async () => {
    mocks.query.mockResolvedValueOnce(
      response([
        { row: { id: 0 } },
        {
          exception:
            "Code: 209. DB::NetException: Timeout exceeded while reading from socket (10.0.0.1:9000, 300000 ms). (SOCKET_TIMEOUT) (version 26.6.1.2455 (official build))",
        },
      ]),
    );
    const stream = queryClickhouseWithProgress({
      query: "SELECT 1",
      abortSignal: new AbortController().signal,
      callerDeadline: true,
    });
    await stream.next();
    await stream.next();
    expect(mocks.recordOutcome).toHaveBeenCalledOnce();
    const [outcome, , , , , error] = mocks.recordOutcome.mock.calls[0];
    expect(outcome).toBe("timeout");
    expect(clickHouseQueryErrorCode(error)).toBe("socket_timeout");
  });

  it("keeps a resource error that arrives together with an abort", async () => {
    const controller = new AbortController();
    mocks.query.mockResolvedValueOnce(
      response([{ row: { id: 0 } }], () => {
        controller.abort();
        throw new Error("Code: 159. DB::Exception: Timeout exceeded");
      }),
    );
    const stream = queryClickhouseWithProgress({
      query: "SELECT 1",
      abortSignal: controller.signal,
    });
    await stream.next();
    await expect(stream.next()).rejects.toBeInstanceOf(
      ClickHouseQueryAbortedError,
    );
    expect(mocks.recordOutcome).toHaveBeenCalledOnce();
    expect(mocks.recordOutcome.mock.calls[0][0]).toBe("timeout");
  });

  it("does not retry after the first data row has been emitted", async () => {
    mocks.query.mockResolvedValueOnce(
      response([{ row: { id: "row-1" } }], () => {
        throw new Error("socket hang up");
      }),
    );

    await expect(collect()).rejects.toThrow("socket hang up");
    expect(mocks.query).toHaveBeenCalledTimes(1);
  });

  it("does not retry an aborted request", async () => {
    const abortController = new AbortController();
    mocks.query.mockResolvedValueOnce(
      response(
        [{ progress: { read_rows: "3", read_bytes: "30", elapsed_ns: "1" } }],
        () => {
          abortController.abort();
          throw new Error("socket hang up");
        },
      ),
    );

    await expect(
      collect({ query: "SELECT 1", abortSignal: abortController.signal }),
    ).rejects.toBeInstanceOf(ClickHouseQueryAbortedError);
    expect(mocks.query).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])(
    "records an exception frame once when followed by abort: %s",
    async (abortAfterException) => {
      const controller = new AbortController();
      mocks.query.mockResolvedValueOnce(
        response(
          [{ exception: "Code: 159. DB::Exception: Timeout exceeded" }],
          () => {
            if (abortAfterException) {
              controller.abort();
              throw new Error("socket hang up");
            }
          },
        ),
      );

      const result = collect({
        query: "SELECT 1",
        abortSignal: controller.signal,
      });
      if (abortAfterException) {
        await expect(result).rejects.toBeInstanceOf(
          ClickHouseQueryAbortedError,
        );
      } else {
        await result;
      }

      expect(mocks.query).toHaveBeenCalledOnce();
      expect(mocks.recordOutcome).toHaveBeenCalledOnce();
      expect(mocks.recordOutcome.mock.calls[0][0]).toBe("timeout");
      expect(mocks.recordElapsed).not.toHaveBeenCalled();
    },
  );
});

describe("invalid query outcome", () => {
  it.each([
    [
      "buffered rejection",
      async () => {
        mocks.query.mockRejectedValueOnce(
          new ClickHouseError({
            message: "Column `name` is not under aggregate function",
            code: "215",
            type: "NOT_AN_AGGREGATE",
          }),
        );
        await queryClickhouse({ query: "SELECT 1" }).catch(() => undefined);
      },
    ],
    [
      "streamed exception row",
      async () => {
        mocks.query.mockResolvedValueOnce(
          response([
            {
              exception:
                "Code: 47. DB::Exception: Unknown expression identifier `foo`. (UNKNOWN_IDENTIFIER)",
            },
          ]),
        );
        await collect();
      },
    ],
  ])("records a rejected SQL as invalid_query: %s", async (_, run) => {
    await run();
    expect(mocks.recordOutcome).toHaveBeenCalledOnce();
    expect(mocks.recordOutcome.mock.calls[0][0]).toBe("invalid_query");
  });
});
