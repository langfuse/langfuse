import { useQuery } from "@tanstack/react-query";
import { api } from "@/src/utils/api";
import {
  evaluatePatch,
  type Evaluation,
} from "@/src/features/views/patch/evaluate";
import {
  queryRequestKey,
  type QueryRequest,
  type ResolvedQuery,
} from "@/src/features/views/patch/queryRequest";
import type { Patch } from "@/src/features/views/patch/schema";
import {
  metadataToSignal,
  metricsToQuery,
  rowsToSignal,
} from "@/src/features/views/metricsQuery";

function patchDataKey(patch: Patch) {
  return JSON.stringify({
    nodes: patch.nodes.map(({ id, type, params }) => ({ id, type, params })),
    connections: patch.connections,
  });
}

function failure(error: unknown): ResolvedQuery {
  const message = error instanceof Error ? error.message : "Query failed";
  return { ok: false, message };
}

export function useViewEvaluation(args: {
  projectId: string;
  patch: Patch | null;
  path: string[];
}) {
  const utils = api.useUtils();
  const pathKey = args.path.join("/");
  const dataKey = args.patch ? patchDataKey(args.patch) : "";

  return useQuery({
    queryKey: ["view-patch", args.projectId, pathKey, dataKey],
    enabled: Boolean(args.projectId && args.patch),
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[2] === pathKey ? previous : undefined,
    queryFn: async (): Promise<Evaluation> => {
      const patch = args.patch;
      if (!patch) throw new Error("Missing patch");
      const resolved = new Map<string, ResolvedQuery>();
      const resolve = (request: QueryRequest) =>
        resolved.get(queryRequestKey(request));
      let evaluation = evaluatePatch(patch, { path: args.path, resolve });
      for (let round = 0; round < 4 && evaluation.pending.length > 0; round++) {
        await Promise.all(
          evaluation.pending.map(async (request) => {
            const key = queryRequestKey(request);
            if (resolved.has(key)) return;
            resolved.set(key, await runRequest(args.projectId, request, utils));
          }),
        );
        evaluation = evaluatePatch(patch, { path: args.path, resolve });
      }
      if (evaluation.pending.length > 0) {
        evaluation = {
          ...evaluation,
          errors: [...evaluation.errors, "Some queries did not finish"],
        };
      }
      return evaluation;
    },
  });
}

async function runRequest(
  projectId: string,
  request: QueryRequest,
  utils: ReturnType<typeof api.useUtils>,
): Promise<ResolvedQuery> {
  try {
    if (request.op === "metadataValues") {
      const from = new Date(
        Date.now() - request.rangeDays * 24 * 60 * 60 * 1000,
      );
      const rows = await utils.events.metadataValues.fetch({
        projectId,
        key: request.key,
        startTimeFilter: [
          {
            column: "startTime",
            operator: ">=",
            value: from,
            type: "datetime",
          },
        ],
      });
      return { ok: true, signal: metadataToSignal(rows) };
    }
    const rows = await utils.dashboard.executeQuery.fetch({
      projectId,
      version: "v2",
      query: metricsToQuery(request),
    });
    return { ok: true, signal: rowsToSignal(request, rows) };
  } catch (error) {
    return failure(error);
  }
}
