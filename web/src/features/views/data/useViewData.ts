import { RESOURCE_CATALOG, resourceRows, runResourceCall } from "./resources";
import { sampleRequestTable } from "@/src/features/views/gallery/sampleRequest";
import { useQueries } from "@tanstack/react-query";
import { api } from "@/src/utils/api";
import { type ViewPage } from "@/src/features/views/definition/schema";
import {
  buildRequestCall,
  metricsRowsToTable,
  observationsToTable,
  traceToTable,
  type RequestCall,
  type RequestContext,
} from "@/src/features/views/data/requests";
import { computeTable, joinTables } from "@/src/features/views/data/transforms";
import {
  tableFromRows,
  EMPTY_TABLE,
  type DataTable,
} from "@/src/features/views/data/table";

type NodeStatus = "waiting" | "loading" | "ready" | "error";

export type DataNodeState = {
  id: string;
  label: string;
  role: "request" | "transform";
  kind: string;
  inputs: string[];
  status: NodeStatus;
  table: DataTable;
  error?: string;
  call?: RequestCall;
  durationMs?: number;
};

type Utils = ReturnType<typeof api.useUtils>;
const MAX_TRACE_IO = 100;

async function runCall(
  call: RequestCall,
  request: ViewPage["requests"][number],
  utils: Utils,
): Promise<DataTable> {
  if (call.procedure === "resource") {
    const rows = resourceRows(
      call.input.resource,
      await runResourceCall(call.input.call, utils),
    ).slice(0, call.input.limit);
    const hints =
      rows.length === 0
        ? Object.fromEntries(
            RESOURCE_CATALOG[call.input.resource].fields.map((field) => [
              field,
              "string" as const,
            ]),
          )
        : {};
    return tableFromRows(rows, hints);
  }
  if (call.procedure === "invalid") throw new Error(call.error);
  if (call.procedure === "sample") return sampleRequestTable(call.input);
  if (call.procedure === "dashboard.executeQuery") {
    if (request.kind !== "metrics") return EMPTY_TABLE;
    const rows = await utils.dashboard.executeQuery.fetch(call.input);
    return metricsRowsToTable(request, rows);
  }
  if (call.procedure === "events.all") {
    return observationsToTable(await utils.events.all.fetch(call.input));
  }
  const trace = await utils.events.byTraceId.fetch(call.input);
  const observations = trace.observations as unknown as Record<
    string,
    unknown
  >[];
  const times = observations
    .map((row) => row.startTime)
    .filter((value): value is Date => value instanceof Date)
    .map((value) => value.getTime());
  const io = new Map<string, { input: unknown; output: unknown }>();
  if (times.length > 0) {
    const batch = await utils.events.batchIO.fetch({
      projectId: call.input.projectId,
      traceId: call.input.traceId,
      observations: observations.slice(0, MAX_TRACE_IO).map((row) => ({
        id: String(row.id),
        traceId: call.input.traceId,
      })),
      minStartTime: new Date(Math.min(...times)),
      maxStartTime: new Date(Math.max(...times)),
    });
    for (const row of batch)
      io.set(row.id, { input: row.input, output: row.output });
  }
  return traceToTable(observations, io);
}

export function useViewData(page: ViewPage, context: RequestContext) {
  const utils = api.useUtils();
  const calls = page.requests.map((request) => ({
    request,
    call: buildRequestCall(request, context),
  }));

  const results = useQueries({
    queries: calls.map(({ request, call }) => ({
      queryKey: ["view-request", request, call],
      enabled: call !== null,
      staleTime: 60_000,
      queryFn: async () => {
        const started = performance.now();
        const table = await runCall(call!, request, utils);
        return { table, durationMs: Math.round(performance.now() - started) };
      },
    })),
  });

  return deriveNodes(page, calls, results);
}

function requestStatus(
  call: RequestCall | null,
  result: { isError: boolean; data?: unknown },
): NodeStatus {
  if (!call) return "waiting";
  if (result.isError) return "error";
  return result.data ? "ready" : "loading";
}

function deriveNodes(
  page: ViewPage,
  calls: { request: ViewPage["requests"][number]; call: RequestCall | null }[],
  results: {
    isError: boolean;
    error: unknown;
    data?: { table: DataTable; durationMs: number };
  }[],
) {
  const map = new Map<string, DataNodeState>();
  calls.forEach(({ request, call }, index) => {
    const result = results[index]!;
    map.set(request.id, {
      id: request.id,
      label: request.label,
      role: "request",
      kind: request.kind,
      inputs: [],
      call: call ?? undefined,
      status: requestStatus(call, result),
      error: result.error instanceof Error ? result.error.message : undefined,
      table: result.data?.table ?? EMPTY_TABLE,
      durationMs: result.data?.durationMs,
    });
  });
  for (const transform of page.transforms) {
    const inputs =
      transform.kind === "join"
        ? [transform.left, transform.right]
        : [transform.input];
    const upstream = inputs.map((input) => map.get(input));
    const blocked = upstream.find((node) => !node || node.status !== "ready");
    const base = {
      id: transform.id,
      label: transform.label,
      role: "transform" as const,
      kind: transform.kind,
      inputs,
    };
    if (blocked) {
      map.set(transform.id, {
        ...base,
        status: blocked.status === "error" ? "error" : blocked.status,
        error: blocked.status === "error" ? `${blocked.label} failed` : "",
        table: EMPTY_TABLE,
      });
      continue;
    }
    try {
      const table =
        transform.kind === "join"
          ? joinTables(
              upstream[0]!.table,
              upstream[1]!.table,
              transform.on,
              upstream[1]!.label,
            )
          : computeTable(upstream[0]!.table, transform);
      map.set(transform.id, { ...base, status: "ready", table });
    } catch (error) {
      map.set(transform.id, {
        ...base,
        status: "error",
        error: error instanceof Error ? error.message : "Transform failed",
        table: EMPTY_TABLE,
      });
    }
  }
  return map;
}
