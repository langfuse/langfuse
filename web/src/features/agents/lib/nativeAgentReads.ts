import {
  type AbsoluteTimeRange,
  type AgentScope,
  type FilterState,
} from "@langfuse/shared";
import { TRPCClientError } from "@trpc/client";
import { AGENT_NAME_KEYS, type AgentNameKey } from "./discovery";

export const AGENT_METADATA_VALUE_LIMIT = 2000;
export const AGENT_CALL_SAMPLE = {
  candidates: 200,
  traces: 20,
  spans: 100,
  milliseconds: 8000,
};
const MAX_SAMPLE_BYTES = 2_000_000;
const PREFIX_ROWS = 12;
const denied = (error: unknown) =>
  error instanceof TRPCClientError &&
  ["FORBIDDEN", "UNAUTHORIZED"].includes(error.data?.code ?? "");
const responseBytes = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value)).length;

type NativeAgentObservation = {
  id: string;
  traceId: string | null;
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
    // A failed candidate request may leave sibling requests in flight.
    controller.abort();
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
      if (externalSignal.aborted || denied(error)) throw error;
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

/** Browser inspection through existing native reads, with no inferred-run edges. */
export async function readRecentAgentCalls(
  reader: NativeAgentReader,
  projectId: string,
  range: AbsoluteTimeRange,
  signal: AbortSignal,
) {
  return boundedRead(signal, AGENT_CALL_SAMPLE.milliseconds, (readSignal) =>
    readCallSample(reader, projectId, range, readSignal, signal),
  );
}

async function readCallSample(
  reader: NativeAgentReader,
  projectId: string,
  range: AbsoluteTimeRange,
  signal: AbortSignal,
  externalSignal: AbortSignal,
) {
  const started = Date.now();
  // Keep recorded handoffs visible even if newer, named-only traces fill a page.
  const recordedPage = await reader.list(
    projectId,
    agentReadTimeFilters(range),
    AGENT_CALL_SAMPLE.candidates / 2,
    signal,
    { requireRun: true },
  );
  const recordedIds = new Set(
    recordedPage.observations.flatMap((row) =>
      row.traceId ? [row.traceId] : [],
    ),
  );
  // Share the remaining budget across aliases. A trace with many labeled
  // spans can fill the first page, so exclude seen traces from the refill.
  const latest = new Map<string, number>();
  let keys: readonly AgentNameKey[] =
    recordedIds.size < AGENT_CALL_SAMPLE.traces ? AGENT_NAME_KEYS : [];
  for (let round = 0; round < 2 && keys.length > 0; round++) {
    const filter = agentReadTimeFilters(range);
    if (recordedIds.size + latest.size > 0) {
      filter.push({
        type: "stringOptions",
        column: "traceId",
        operator: "none of",
        value: [...recordedIds, ...latest.keys()],
      });
    }
    const pages = await Promise.all(
      keys.map((key) =>
        reader.list(
          projectId,
          [
            ...filter,
            {
              type: "stringObject",
              column: "metadata",
              key,
              operator: "is set",
              value: "",
            },
          ],
          Math.floor(AGENT_CALL_SAMPLE.candidates / 4 / keys.length),
          signal,
        ),
      ),
    );
    for (const page of pages) {
      for (const { traceId, startTime } of page.observations) {
        if (traceId && !recordedIds.has(traceId))
          latest.set(
            traceId,
            Math.max(latest.get(traceId) ?? -Infinity, startTime.getTime()),
          );
      }
    }
    keys = keys.filter((_, index) => pages[index].hasMore);
    if (
      keys.length === 0 ||
      recordedIds.size + latest.size >= AGENT_CALL_SAMPLE.traces ||
      signal.aborted
    )
      break;
  }
  const candidates = [
    ...recordedIds,
    ...[...latest].sort(([, a], [, b]) => b - a).map(([traceId]) => traceId),
  ];
  const selected = candidates.slice(0, AGENT_CALL_SAMPLE.traces);
  let skippedTraceCount = 0;
  let bytes = 0;
  const calls = new Map<string, AgentCall>();
  const traces: Array<{
    traceId: string;
    paths: ReturnType<typeof pathsFromTrace>;
    inferred: boolean;
    entries: Array<{ name: string; runs: number }>;
    pairs: Array<{ from: string; to: string; runs: number }>;
  }> = [];
  for (const traceId of selected) {
    if (externalSignal.aborted)
      throw new DOMException("Canceled", "AbortError");
    if (
      signal.aborted ||
      Date.now() - started >= AGENT_CALL_SAMPLE.milliseconds ||
      bytes >= MAX_SAMPLE_BYTES
    ) {
      skippedTraceCount++;
      continue;
    }
    try {
      const trace = await reader.trace(projectId, traceId, signal);
      const nodes = trace.observations;
      if (
        trace.cutoffObservationsAfterMaxCount ||
        nodes.length === 0 ||
        nodes.length > AGENT_CALL_SAMPLE.spans
      ) {
        skippedTraceCount++;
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
      if (recorded.hasMore) {
        skippedTraceCount++;
        continue;
      }
      const metadataRows = await reader.metadata(projectId, nodes, signal);
      bytes += responseBytes(metadataRows);
      if (
        bytes > MAX_SAMPLE_BYTES ||
        metadataRows.some((row) => row.traceId !== traceId)
      ) {
        skippedTraceCount++;
        continue;
      }
      // batchIO may return several versions of a span. Conflicting
      // metadata makes that trace unsafe to use for relationship evidence.
      const metadata = new Map<string, Record<string, unknown> | null>();
      for (const row of metadataRows) {
        const values = metadataRecord(row.metadata);
        const previous = metadata.get(row.id);
        const conflict =
          previous !== undefined &&
          JSON.stringify(previous) !== JSON.stringify(values);
        metadata.set(row.id, conflict ? null : values);
      }
      if (
        metadata.size !== nodes.length ||
        nodes.some((node) => node.traceId !== traceId || !metadata.get(node.id))
      ) {
        skippedTraceCount++;
        continue;
      }
      const recordedIds = new Set(recorded.observations.map((row) => row.id));
      let ambiguous = false;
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
        if (incompleteName || names.size > 1) ambiguous = true;
        const potential =
          ["AGENT", "CHAIN"].includes(node.type ?? "") ||
          values!["attributes.gen_ai.operation.name"] === "invoke_agent" ||
          values!["attributes.openinference.span.kind"] === "AGENT";
        return {
          ...node,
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
        skippedTraceCount++;
        continue;
      }
      const inPeriod = (node: AgentCallNode) =>
        node.startTime >= range.from && node.startTime <= range.to;
      if (
        !ambiguous &&
        !evidence.some((node) => node.recognized && inPeriod(node))
      ) {
        // A single unambiguous label can establish presence, never a handoff.
        const labeled = evidence.filter((node) => node.agentName);
        const first = labeled
          .filter(inPeriod)
          .sort(
            (a, b) =>
              a.startTime.getTime() - b.startTime.getTime() ||
              (a.id < b.id ? -1 : 1),
          )[0];
        if (
          first?.agentName &&
          labeled.every((node) => node.agentName === first.agentName)
        ) {
          traces.push({
            traceId,
            inferred: true,
            entries: [{ name: first.agentName, runs: 0 }],
            paths: [
              {
                agents: [first.agentName],
                observationId: first.id,
                startTime: first.startTime.toISOString(),
              },
            ],
            pairs: [],
          });
          continue;
        }
      }
      const traceCalls = callsFromNativeTrace(evidence).filter((call) => {
        call.examples = call.examples.filter((example) => {
          const time = new Date(example.startTime).getTime();
          return time >= range.from.getTime() && time <= range.to.getTime();
        });
        call.count = call.examples.length;
        return call.count > 0;
      });
      const entryRuns = new Map<string, number>();
      for (const node of entriesFromNativeTrace(evidence)) {
        if (node.agentName && inPeriod(node)) {
          entryRuns.set(
            node.agentName,
            (entryRuns.get(node.agentName) ?? 0) + 1,
          );
        }
      }
      traces.push({
        traceId,
        inferred: false,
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
      if (externalSignal.aborted || denied(error)) throw error;
      skippedTraceCount++;
    }
  }
  return {
    calls: [...calls.values()],
    traces,
    inspectedTraceCount: traces.length,
    skippedTraceCount,
    capped:
      recordedPage.hasMore ||
      keys.length > 0 ||
      candidates.length > selected.length,
    budget: AGENT_CALL_SAMPLE,
  };
}
