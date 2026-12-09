import { z } from "zod";
import {
  agentScopeSchema,
  hasValidTracingSearchTypes,
  LangfuseNotFoundError,
  InvalidRequestError,
  singleFilterList,
  TracingSearchType,
  TRACING_SEARCH_TYPE_REQUIRED_MESSAGE,
} from "@langfuse/shared";
import {
  AGENT_CALL_BUDGET_MS,
  AGENT_CALL_SPAN_BUDGET,
  AGENT_CALL_TRACE_LIMIT,
  AGENT_TRACE_SPAN_LIMIT,
  confirmAgentNames,
  getAgentCallCandidates,
  getAgentTraceStructure,
  logger,
  type AgentEvidenceSelection,
} from "@langfuse/shared/src/server";
import {
  createTRPCRouter,
  protectedProjectProcedure,
  requireV4Writes,
} from "@/src/server/api/trpc";
import {
  auditedQuery,
  observationRefs,
} from "@/src/features/audit-logs/server/auditedQuery";
import { canViewAgents } from "../agentsAccess";
import { callsInTrace, type AgentCall } from "./callEvidence";

const windowInput = z.object({
  projectId: z.string(),
  fromTimestamp: z.date(),
  toTimestamp: z.date(),
});
const agentsProcedure = protectedProjectProcedure
  .use(requireV4Writes)
  .input(windowInput)
  .use(({ ctx, input, next }) => {
    if (!canViewAgents(ctx.session, input.projectId))
      throw new LangfuseNotFoundError("Agents is not available.");
    if (input.fromTimestamp >= input.toTimestamp)
      throw new InvalidRequestError(
        "The start time must be before the end time.",
      );
    return next();
  });

const recentCallsInput = z
  .object({
    agentScope: agentScopeSchema.optional(),
    filter: singleFilterList,
    searchQuery: z.string().optional(),
    searchType: z.array(TracingSearchType).optional(),
  })
  .refine(hasValidTracingSearchTypes, {
    message: TRACING_SEARCH_TYPE_REQUIRED_MESSAGE,
  });

export const agentsRouter = createTRPCRouter({
  confirmNames: agentsProcedure
    .input(
      z.object({
        prefixes: z
          .array(
            z
              .string()
              .min(1)
              .refine((value) => [...value].length === 200),
          )
          .min(1)
          .max(20),
      }),
    )
    .query(({ input }) => confirmAgentNames(input)),
  traceStructure: auditedQuery(
    agentsProcedure.input(z.object({ traceId: z.string().min(1) })),
    { resourceType: "trace", action: "read", idKey: "traceId" },
    async ({ input, audit }) => {
      const structure = await getAgentTraceStructure(input);
      audit.refs(observationRefs(structure.observations));
      audit.count(structure.observations.length);
      return structure;
    },
  ),
  recentCalls: auditedQuery(
    agentsProcedure.input(recentCallsInput),
    { resourceType: "observation", action: "list" },
    async ({ input, audit }) => {
      const selection: AgentEvidenceSelection = input;
      const startedAt = Date.now();
      const candidates = await getAgentCallCandidates(selection);
      const calls = new Map<string, AgentCall>();
      const traces: Array<{
        traceId: string;
        status:
          | "complete"
          | "incomplete"
          | "unavailable"
          | "budget"
          | "no_match";
        spans: number;
      }> = [];
      let spans = 0;
      for (const candidate of candidates.traces) {
        const remainingMs = AGENT_CALL_BUDGET_MS - (Date.now() - startedAt);
        if (remainingMs <= 0 || spans >= AGENT_CALL_SPAN_BUDGET - 1) {
          traces.push({
            traceId: candidate.traceId,
            status: "budget",
            spans: 0,
          });
          continue;
        }
        try {
          const structure = await getAgentTraceStructure({
            projectId: input.projectId,
            traceId: candidate.traceId,
            fromTimestamp: input.fromTimestamp,
            toTimestamp: input.toTimestamp,
            selection,
            limit: Math.min(
              AGENT_TRACE_SPAN_LIMIT,
              AGENT_CALL_SPAN_BUDGET - spans - 1,
            ),
            timeoutMs: Math.min(2000, remainingMs),
          });
          spans += structure.readCount;
          let status: "complete" | "incomplete" | "no_match" = "incomplete";
          if (structure.complete)
            status = structure.observations.some(
              (observation) => observation.inScope,
            )
              ? "complete"
              : "no_match";
          traces.push({
            traceId: candidate.traceId,
            status,
            spans: structure.observations.length,
          });
          audit.refs(observationRefs(structure.observations));
          for (const call of callsInTrace(structure)) {
            const key = JSON.stringify([call.from, call.to]);
            const current = calls.get(key) ?? {
              from: call.from,
              to: call.to,
              count: 0,
              examples: [],
            };
            current.count += call.count;
            current.examples.push(
              ...call.examples.slice(0, 20 - current.examples.length),
            );
            calls.set(key, current);
          }
        } catch (error) {
          logger.warn("Agent call trace inspection unavailable", {
            projectId: input.projectId,
            error,
          });
          traces.push({
            traceId: candidate.traceId,
            status: "unavailable",
            spans: 0,
          });
        }
      }
      audit.count(spans);
      return {
        calls: [...calls.values()],
        traces,
        inspectedTraceCount: traces.filter(
          (trace) => trace.status === "complete",
        ).length,
        skippedTraceCount: traces.filter((trace) => trace.status !== "complete")
          .length,
        capped: candidates.capped,
        budget: {
          traces: AGENT_CALL_TRACE_LIMIT,
          spans: AGENT_CALL_SPAN_BUDGET,
          milliseconds: AGENT_CALL_BUDGET_MS,
        },
      };
    },
  ),
});
