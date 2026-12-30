import {
  clickhouseClient,
  createObservation,
  createObservationsCh,
  createOrgProjectAndApiKey,
  createTrace,
  createTraceScore,
  createScoresCh,
  createTracesCh,
  getObservationCostByTypeByTime,
  getObservationUsageByTypeByTime,
  getScoresUiTable,
} from "@langfuse/shared/src/server";
import { v4 } from "uuid";

// Queries that join `traces` to a FINAL table must dedupe `traces` themselves:
// from ClickHouse 26.6 the left table's FINAL no longer applies to joined
// tables (`analyzer_compatibility_apply_final_to_all_joined_tables = 0`).
describe("queries joining traces with duplicate rows", () => {
  const countTraceRows = async (projectId: string, traceId: string) => {
    const result = await clickhouseClient().query({
      query:
        "SELECT count() AS rows FROM traces WHERE project_id = {projectId: String} AND id = {traceId: String}",
      query_params: { projectId, traceId },
      format: "JSONEachRow",
    });
    const [{ rows }] = await result.json<{ rows: string }>();
    return Number(rows);
  };

  // Inserts a trace twice, so it has two rows until a background merge, and
  // passes it to `run`. Merges only remove rows: two rows after `run` prove it
  // read both. Otherwise the rows merged too early, and it retries.
  const withDuplicatedTrace = async <T>(
    timestamp: Date,
    run: (projectId: string, trace: { id: string; name: string }) => Promise<T>,
  ): Promise<T> => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const { projectId } = await createOrgProjectAndApiKey();
      const trace = createTrace({
        id: v4(),
        project_id: projectId,
        name: `trace-${v4()}`,
        timestamp: timestamp.getTime(),
        event_ts: timestamp.getTime(),
      });
      await createTracesCh([trace]);
      await createTracesCh([
        createTrace({ ...trace, event_ts: timestamp.getTime() + 1000 }),
      ]);

      const result = await run(projectId, {
        id: trace.id,
        name: trace.name ?? "",
      });
      if ((await countTraceRows(projectId, trace.id)) === 2) return result;
    }
    throw new Error("The duplicate trace rows merged before every attempt");
  };

  it("sums each observation's cost and usage once", async () => {
    const start = new Date("2024-01-01T01:00:00Z");
    const sumsAtStart = (
      rows: { intervalStart: Date; key: string; sum: number }[],
    ) =>
      Object.fromEntries(
        rows
          .filter((row) => row.intervalStart.getTime() === start.getTime())
          .map((row) => [row.key, row.sum]),
      );

    const { usage, cost } = await withDuplicatedTrace(
      start,
      async (projectId, trace) => {
        await createObservationsCh([
          createObservation({
            trace_id: trace.id,
            project_id: projectId,
            start_time: start.getTime(),
            usage_details: { input: 1, output: 2, total: 3 },
            cost_details: { input: 0.1, output: 0.2, total: 0.3 },
          }),
        ]);
        const filter = [
          {
            type: "datetime" as const,
            column: "timestamp",
            operator: ">=" as const,
            value: new Date("2024-01-01T00:00:00Z"),
          },
          {
            type: "datetime" as const,
            column: "timestamp",
            operator: "<=" as const,
            value: new Date("2024-01-01T02:00:00Z"),
          },
          {
            type: "string" as const,
            column: "traceName",
            operator: "=" as const,
            value: trace.name,
          },
        ];
        return {
          usage: sumsAtStart(
            await getObservationUsageByTypeByTime(projectId, filter),
          ),
          cost: sumsAtStart(
            await getObservationCostByTypeByTime(projectId, filter),
          ),
        };
      },
    );

    expect(usage).toEqual({ input: 1, output: 2, total: 3 });
    expect(cost.input).toBeCloseTo(0.1);
    expect(cost.output).toBeCloseTo(0.2);
    expect(cost.total).toBeCloseTo(0.3);
  });

  it("lists each score once in the scores table", async () => {
    const { scoreId, rowIds } = await withDuplicatedTrace(
      new Date(),
      async (projectId, trace) => {
        const score = createTraceScore({
          project_id: projectId,
          trace_id: trace.id,
          name: "accuracy",
          source: "API",
          data_type: "NUMERIC",
        });
        await createScoresCh([score]);
        const rows = await getScoresUiTable({
          projectId,
          filter: [],
          orderBy: { column: "timestamp", order: "DESC" },
          limit: 10,
          offset: 0,
        });
        return { scoreId: score.id, rowIds: rows.map((row) => row.id) };
      },
    );

    expect(rowIds).toEqual([scoreId]);
  });
});
