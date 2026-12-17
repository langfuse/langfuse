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
// with `analyzer_compatibility_apply_final_to_all_joined_tables = 0` the left
// table's FINAL no longer applies to it. Merges stay stopped so each trace
// keeps two unmerged rows.
describe("queries joining traces with duplicate rows", () => {
  beforeAll(async () => {
    await clickhouseClient().command({ query: "SYSTEM STOP MERGES traces" });
  });

  afterAll(async () => {
    await clickhouseClient().command({ query: "SYSTEM START MERGES traces" });
  });

  const insertTraceTwice = async (projectId: string, timestamp: Date) => {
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

    const result = await clickhouseClient().query({
      query:
        "SELECT count() AS rows FROM traces WHERE project_id = {projectId: String} AND id = {id: String}",
      query_params: { projectId, id: trace.id },
      format: "JSONEachRow",
    });
    const [{ rows }] = await result.json<{ rows: string }>();
    expect(Number(rows)).toBe(2);

    return trace;
  };

  it("sums each observation's cost and usage once", async () => {
    const { projectId } = await createOrgProjectAndApiKey();
    const start = new Date("2024-01-01T01:00:00Z");
    const trace = await insertTraceTwice(projectId, start);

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
        value: trace.name ?? "",
      },
    ];

    const sumsAtStart = (
      rows: { intervalStart: Date; key: string; sum: number }[],
    ) =>
      Object.fromEntries(
        rows
          .filter((row) => row.intervalStart.getTime() === start.getTime())
          .map((row) => [row.key, row.sum]),
      );

    expect(
      sumsAtStart(await getObservationUsageByTypeByTime(projectId, filter)),
    ).toEqual({ input: 1, output: 2, total: 3 });

    const cost = sumsAtStart(
      await getObservationCostByTypeByTime(projectId, filter),
    );
    expect(cost.input).toBeCloseTo(0.1);
    expect(cost.output).toBeCloseTo(0.2);
    expect(cost.total).toBeCloseTo(0.3);
  });

  it("lists each score once in the scores table", async () => {
    const { projectId } = await createOrgProjectAndApiKey();
    const trace = await insertTraceTwice(projectId, new Date());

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

    expect(rows.map((row) => row.id)).toEqual([score.id]);
  });
});
