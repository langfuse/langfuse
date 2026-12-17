import {
  type AbsoluteTimeRange,
  type AgentScope,
  type FilterState,
} from "@langfuse/shared";
import { TRPCClientError } from "@trpc/client";
import { AGENT_NAME_KEYS, type AgentNameKey } from "./discovery";

export const AGENT_METADATA_VALUE_LIMIT = 2000;
export const AGENT_CALL_SAMPLE = { spans: 100 };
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
