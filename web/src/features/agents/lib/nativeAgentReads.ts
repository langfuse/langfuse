import {
  type AbsoluteTimeRange,
  type AgentScope,
  type FilterState,
} from "@langfuse/shared";
import { TRPCClientError } from "@trpc/client";
import { AGENT_NAME_KEYS, type AgentNameKey } from "./discovery";

export const AGENT_METADATA_VALUE_LIMIT = 2000;
export const AGENT_CALL_SAMPLE = {
  candidates: 100,
  maxPages: 5,
  maxTraces: 100,
  traces: 20,
  spans: 100,
  milliseconds: 8000,
};
const MAX_SAMPLE_BYTES = 2_000_000;
const PREFIX_ROWS = 12;
export const agentReadDenied = (error: unknown) =>
  error instanceof TRPCClientError &&
  ["FORBIDDEN", "UNAUTHORIZED"].includes(error.data?.code ?? "");
const responseBytes = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value)).length;

type NativeAgentObservation = {
  id: string;
  traceId: string | null;
  isRootObservation?: boolean;
  parentObservationId?: string | null;
  startTime: Date;
  type?: string;
};
export type NativeAgentReader = {
  list: (
    projectId: string,
    filter: FilterState,
    limit: number,
    signal: AbortSignal,
    agentScope?: AgentScope,
    page?: number,
  ) => Promise<{ observations: NativeAgentObservation[]; hasMore: boolean }>;
  trace: (
    projectId: string,
    traceId: string,
    signal: AbortSignal,
  ) => Promise<{
    observations: NativeAgentObservation[];
    cutoffObservationsAfterMaxCount: boolean;
  }>;
  metadata: (
    projectId: string,
    observations: NativeAgentObservation[],
    signal: AbortSignal,
  ) => Promise<Array<{ id: string; traceId: string; metadata: unknown }>>;
};
export type ConfirmedAgentNames = {
  names: Array<{ name: string; keys: AgentNameKey[] }>;
  capped: boolean;
  partial: boolean;
};

function agentReadTimeFilters(range: AbsoluteTimeRange): FilterState {
  return [
    {
      type: "datetime",
      column: "startTime",
      operator: ">=",
      value: range.from,
    },
    { type: "datetime", column: "startTime", operator: "<=", value: range.to },
  ];
}

function metadataRecord(value: unknown): Record<string, unknown> | null {
  try {
    const parsed: unknown =
      typeof value === "string" ? JSON.parse(value) : value;
    return parsed !== null &&
      typeof parsed === "object" &&
      !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function fullMetadataValue(metadata: Record<string, unknown>, key: string) {
  const value = metadata[key];
  return typeof value === "string" && value.length < AGENT_METADATA_VALUE_LIMIT
    ? value
    : null;
}

/** Labels from a bounded full-metadata read; malformed or cut values are unavailable. */
export function readAgentNameLabels(
  value: unknown,
): Array<{ key: AgentNameKey; name: string }> {
  const metadata = metadataRecord(value);
  if (!metadata) return [];
  return AGENT_NAME_KEYS.flatMap((key) => {
    const name = fullMetadataValue(metadata, key);
    return name !== null && name.length > 0 ? [{ key, name }] : [];
  });
}

async function boundedRead<T>(
  signal: AbortSignal,
  milliseconds: number,
  work: (signal: AbortSignal) => Promise<T>,
) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.addEventListener("abort", cancel, { once: true });
  if (signal.aborted) cancel();
  const timeout = setTimeout(cancel, milliseconds);
  try {
    return await work(controller.signal);
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", cancel);
  }
}

/** A full-value sample can confirm survivors, never prove an unbounded prefix exhausted. */
export async function confirmAgentPrefix(
  reader: NativeAgentReader,
  projectId: string,
  prefix: string,
  range: AbsoluteTimeRange,
  signal: AbortSignal,
): Promise<ConfirmedAgentNames> {
  return boundedRead(signal, 6000, (readSignal) =>
    readAgentPrefix(reader, projectId, prefix, range, readSignal, signal),
  );
}

async function readAgentPrefix(
  reader: NativeAgentReader,
  projectId: string,
  prefix: string,
  range: AbsoluteTimeRange,
  signal: AbortSignal,
  externalSignal: AbortSignal,
): Promise<ConfirmedAgentNames> {
  const found = new Map<string, Set<AgentNameKey>>();
  let capped = false;
  let partial = false;
  for (const key of AGENT_NAME_KEYS) {
    try {
      const page = await reader.list(
        projectId,
        [
          ...agentReadTimeFilters(range),
          {
            type: "stringObject",
            column: "metadata",
            key,
            operator: "starts with",
            value: prefix,
          },
        ],
        PREFIX_ROWS,
        signal,
      );
      capped = capped || page.hasMore;
      partial = partial || page.hasMore;
      const rows = page.observations.filter((row) => row.traceId !== null);
      if (rows.length === 0) continue;
      const values = await reader.metadata(projectId, rows, signal);
      const returned = new Set(
        values.map((row) => JSON.stringify([row.traceId, row.id])),
      );
      if (
        returned.size !== values.length ||
        rows.some((row) => !returned.has(JSON.stringify([row.traceId, row.id])))
      )
        partial = true;
      if (responseBytes(values) > MAX_SAMPLE_BYTES) {
        capped = partial = true;
        continue;
      }
      for (const row of values) {
        if (
          !rows.some(
            (selected) =>
              selected.id === row.id && selected.traceId === row.traceId,
          )
        ) {
          partial = true;
          continue;
        }
        const metadata = metadataRecord(row.metadata);
        if (!metadata) {
          partial = true;
          continue;
        }
        for (const nameKey of AGENT_NAME_KEYS) {
          if (metadata[nameKey] === undefined) continue;
          const name = fullMetadataValue(metadata, nameKey);
          if (name === null) {
            capped = partial = true;
            continue;
          }
        }
        for (const { key: nameKey, name } of readAgentNameLabels(metadata)) {
          if (!name.startsWith(prefix)) continue;
          const keys = found.get(name) ?? new Set<AgentNameKey>();
          keys.add(nameKey);
          found.set(name, keys);
        }
      }
    } catch (error) {
      if (externalSignal.aborted || agentReadDenied(error)) throw error;
      partial = true;
      if (signal.aborted) break;
    }
  }
  return {
    names: [...found].map(([name, keys]) => ({ name, keys: [...keys] })),
    capped,
    partial,
  };
}

type AgentCall = {
  from: string;
  to: string;
  count: number;
  examples: Array<{
    traceId: string;
    observationId: string;
    startTime: string;
  }>;
};
type AgentCallNode = NativeAgentObservation & {
  agentName: string | null;
  recognized: boolean;
  barrier: boolean;
};

function completeParentChains(nodes: NativeAgentObservation[]) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  if (
    byId.size !== nodes.length ||
    nodes.some(
      (node) =>
        !node.traceId || node.parentObservationId === undefined || !node.type,
    )
  )
    return false;
  for (const node of nodes) {
    const seen = new Set([node.id]);
    let parentId = node.parentObservationId;
    while (parentId) {
      if (seen.has(parentId) || !byId.has(parentId)) return false;
      seen.add(parentId);
      parentId = byId.get(parentId)!.parentObservationId;
    }
  }
  return true;
}

/** Unlabeled intermediates are retained; missing, cyclic and ambiguous chains abstain. */
function callsFromNativeTrace(nodes: AgentCallNode[]): AgentCall[] {
  if (!completeParentChains(nodes)) return [];
  const byId = new Map<string, AgentCallNode>();
  for (const node of nodes) {
    if (byId.has(node.id) || !node.traceId) return [];
    byId.set(node.id, node);
  }
  const calls = new Map<string, AgentCall>();
  for (const child of nodes) {
    if (!child.recognized || !child.agentName || !child.traceId) continue;
    let parentId = child.parentObservationId;
    while (parentId) {
      const parent = byId.get(parentId)!;
      if (parent.recognized) {
        if (parent.agentName && parent.agentName !== child.agentName) {
          const key = JSON.stringify([parent.agentName, child.agentName]);
          const call = calls.get(key) ?? {
            from: parent.agentName,
            to: child.agentName,
            count: 0,
            examples: [],
          };
          call.count++;
          call.examples.push({
            traceId: child.traceId,
            observationId: child.id,
            startTime: child.startTime.toISOString(),
          });
          calls.set(key, call);
        }
        break;
      }
      if (parent.barrier) break;
      parentId = parent.parentObservationId;
    }
  }
  return [...calls.values()];
}

/** Named agents whose parent chain reaches the trace root past no other named agent and no barrier. */
function entriesFromNativeTrace(nodes: AgentCallNode[]) {
  if (!completeParentChains(nodes)) return [];
  const byId = new Map(nodes.map((node) => [node.id, node]));
  return nodes.filter((node) => {
    if (!node.recognized || !node.agentName) return false;
    let parentId = node.parentObservationId;
    while (parentId) {
      const parent = byId.get(parentId)!;
      if (parent.recognized || parent.barrier) return false;
      parentId = parent.parentObservationId;
    }
    return true;
  });
}

/** Follow execution IDs before grouping names. Sibling runs may share a label. */
function pathsFromTrace(nodes: AgentCallNode[], range: AbsoluteTimeRange) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const parents = new Set<string>();
  const paths = [];
  for (const leaf of nodes) {
    if (!leaf.recognized || !leaf.agentName) continue;
    const agents = [leaf.agentName];
    let valid = leaf.startTime >= range.from && leaf.startTime <= range.to;
    let parentId = leaf.parentObservationId;
    while (parentId) {
      // The caller has already checked that every chain is complete and acyclic.
      const parent = byId.get(parentId)!;
      if (parent.recognized && parent.agentName) {
        parents.add(parent.id);
        if (parent.startTime < range.from || parent.startTime > range.to)
          valid = false;
        if (agents.at(-1) !== parent.agentName) agents.push(parent.agentName);
      } else if (parent.barrier) {
        valid = false;
        break;
      }
      parentId = parent.parentObservationId;
    }
    if (valid)
      paths.push({
        agents: agents.reverse(),
        observationId: leaf.id,
        startTime: leaf.startTime.toISOString(),
      });
  }
  return paths.filter((path) => !parents.has(path.observationId));
}

export type SampleProgress = {
  checked: number;
  total: number;
  observations: number;
};
export type SampleCursor = { pending: string[]; page: number; seen: string[] };

/** Read at most one candidate page per user action. Keep only IDs for the next batch. */
export async function readRecentAgentCalls(
  reader: NativeAgentReader,
  projectId: string,
  range: AbsoluteTimeRange,
  signal: AbortSignal,
  previous: SampleCursor = { pending: [], page: 1, seen: [] },
  onProgress?: (progress: SampleProgress) => void,
) {
  return boundedRead(signal, AGENT_CALL_SAMPLE.milliseconds, (readSignal) =>
    readCallSample(
      reader,
      projectId,
      range,
      readSignal,
      signal,
      previous,
      onProgress,
    ),
  );
}

async function readCallSample(
  reader: NativeAgentReader,
  projectId: string,
  range: AbsoluteTimeRange,
  signal: AbortSignal,
  externalSignal: AbortSignal,
  previous: SampleCursor,
  onProgress?: (progress: SampleProgress) => void,
) {
  let { pending: traceIds, page } = previous;
  const batchSize = Math.min(
    AGENT_CALL_SAMPLE.traces,
    AGENT_CALL_SAMPLE.maxTraces - previous.seen.length,
  );
  if (
    traceIds.length < batchSize &&
    page > 0 &&
    page <= AGENT_CALL_SAMPLE.maxPages
  ) {
    const candidates = await reader.list(
      projectId,
      agentReadTimeFilters(range),
      AGENT_CALL_SAMPLE.candidates,
      signal,
      { requireRun: true },
      page,
    );
    const seen = new Set(previous.seen);
    const pending = new Set(traceIds);
    for (const { traceId } of candidates.observations) {
      if (traceId && !seen.has(traceId)) pending.add(traceId);
    }
    traceIds = [...pending];
    page = candidates.hasMore ? page + 1 : 0;
  }
  const selected = traceIds.slice(0, batchSize);
  const checked: string[] = [];
  const skipped = { large: 0, incomplete: 0, bytes: 0, timeout: 0, request: 0 };
  let observationCount = 0;
  let bytes = 0;
  const calls = new Map<string, AgentCall>();
  const traces: Array<{
    traceId: string;
    paths: ReturnType<typeof pathsFromTrace>;
    entries: Array<{ name: string; runs: number }>;
    pairs: Array<{ from: string; to: string; runs: number }>;
  }> = [];
  const report = () =>
    onProgress?.({
      checked: checked.length,
      total: selected.length,
      observations: observationCount,
    });
  report();
  for (const traceId of selected) {
    if (externalSignal.aborted)
      throw new DOMException("Canceled", "AbortError");
    if (signal.aborted || bytes >= MAX_SAMPLE_BYTES) break;
    // Leave a budget-interrupted trace first in line for one fresh batch.
    // If it still exceeds the limit on its own, skip it to keep advancing.
    let deferred = false;
    try {
      const trace = await reader.trace(projectId, traceId, signal);
      const nodes = trace.observations;
      if (
        trace.cutoffObservationsAfterMaxCount ||
        nodes.length > AGENT_CALL_SAMPLE.spans
      ) {
        skipped.large++;
        continue;
      }
      if (
        nodes.length === 0 ||
        nodes.some((node) => node.traceId !== traceId)
      ) {
        skipped.incomplete++;
        continue;
      }
      const times = nodes.map((node) => node.startTime.getTime());
      const recorded = await reader.list(
        projectId,
        [
          { type: "string", column: "traceId", operator: "=", value: traceId },
          {
            type: "datetime",
            column: "startTime",
            operator: ">=",
            value: new Date(Math.min(...times) - 1),
          },
          {
            type: "datetime",
            column: "startTime",
            operator: "<=",
            value: new Date(Math.max(...times) + 1),
          },
        ],
        AGENT_CALL_SAMPLE.spans,
        signal,
        { requireRun: true },
      );
      if (
        recorded.hasMore ||
        recorded.observations.length === 0 ||
        recorded.observations.some((row) => row.traceId !== traceId)
      ) {
        skipped.incomplete++;
        continue;
      }
      const metadataRows = await reader.metadata(projectId, nodes, signal);
      bytes += responseBytes(metadataRows);
      if (bytes > MAX_SAMPLE_BYTES) {
        if (checked.length > 0) {
          deferred = true;
          break;
        }
        skipped.bytes++;
        continue;
      }
      if (
        metadataRows.length !== nodes.length ||
        metadataRows.some((row) => row.traceId !== traceId)
      ) {
        skipped.incomplete++;
        continue;
      }
      const metadata = new Map(
        metadataRows.map((row) => [row.id, metadataRecord(row.metadata)]),
      );
      if (
        metadata.size !== nodes.length ||
        nodes.some((node) => !metadata.get(node.id))
      ) {
        skipped.incomplete++;
        continue;
      }
      const recordedIds = new Set(recorded.observations.map((row) => row.id));
      const ids = new Set(nodes.map((node) => node.id));
      // Only a sole exported root can safely end at a missing framework parent.
      const roots = nodes.filter(
        (node) =>
          !node.parentObservationId || !ids.has(node.parentObservationId),
      );
      const evidence = nodes.map((node): AgentCallNode => {
        const values = metadata.get(node.id)!;
        const names = new Set(
          readAgentNameLabels(values).map((label) => label.name),
        );
        const incompleteName = AGENT_NAME_KEYS.some(
          (key) =>
            values![key] !== undefined &&
            fullMetadataValue(values!, key) === null,
        );
        const potential =
          ["AGENT", "CHAIN"].includes(node.type ?? "") ||
          values!["attributes.gen_ai.operation.name"] === "invoke_agent" ||
          values!["attributes.openinference.span.kind"] === "AGENT";
        return {
          ...node,
          parentObservationId:
            roots.length === 1 &&
            roots[0] === node &&
            node.isRootObservation &&
            node.parentObservationId
              ? null
              : node.parentObservationId,
          agentName: names.size === 1 && !incompleteName ? [...names][0] : null,
          recognized:
            recordedIds.has(node.id) && names.size === 1 && !incompleteName,
          barrier: incompleteName || names.size > 1 || potential,
        };
      });
      // The native cutoff only bounds the tail. Validate every parent as well.
      if (
        !completeParentChains(evidence) ||
        [...recordedIds].some(
          (id) => !evidence.some((node) => node.id === id && node.recognized),
        )
      ) {
        skipped.incomplete++;
        continue;
      }
      const traceCalls = callsFromNativeTrace(evidence).filter((call) => {
        call.examples = call.examples.filter((example) => {
          const time = new Date(example.startTime).getTime();
          return time >= range.from.getTime() && time <= range.to.getTime();
        });
        call.count = call.examples.length;
        return call.count > 0;
      });
      observationCount += nodes.length;
      const entryRuns = new Map<string, number>();
      for (const node of entriesFromNativeTrace(evidence)) {
        const time = node.startTime.getTime();
        if (
          node.agentName &&
          time >= range.from.getTime() &&
          time <= range.to.getTime()
        ) {
          entryRuns.set(
            node.agentName,
            (entryRuns.get(node.agentName) ?? 0) + 1,
          );
        }
      }
      traces.push({
        traceId,
        paths: pathsFromTrace(evidence, range),
        entries: [...entryRuns].map(([name, runs]) => ({ name, runs })),
        pairs: traceCalls.map((call) => ({
          from: call.from,
          to: call.to,
          runs: call.count,
        })),
      });
      for (const call of traceCalls) {
        const key = JSON.stringify([call.from, call.to]);
        const existing = calls.get(key) ?? { ...call, count: 0, examples: [] };
        existing.count += call.count;
        existing.examples = [...existing.examples, ...call.examples].slice(
          0,
          5,
        );
        calls.set(key, existing);
      }
    } catch (error) {
      if (externalSignal.aborted || agentReadDenied(error)) throw error;
      if (signal.aborted && checked.length > 0) {
        deferred = true;
        break;
      }
      if (signal.aborted) skipped.timeout++;
      else skipped.request++;
    } finally {
      if (!deferred) {
        checked.push(traceId);
        report();
      }
    }
  }
  const seen = [...previous.seen, ...checked];
  const pending = traceIds.slice(checked.length);
  const capped =
    seen.length >= AGENT_CALL_SAMPLE.maxTraces ||
    (pending.length === 0 && page > AGENT_CALL_SAMPLE.maxPages);
  const hasMore = pending.length > 0 || page > 0;
  const next = !capped && hasMore ? { pending, page, seen } : undefined;
  return {
    calls: [...calls.values()],
    traces,
    inspectedTraceCount: traces.length,
    observationCount,
    skippedTraceCount: checked.length - traces.length,
    skipped,
    next,
    capped: capped && hasMore,
  };
}
