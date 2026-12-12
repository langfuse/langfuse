import { expect, it, vi } from "vitest";
import {
  getTraceExclusionReason,
  toLimit,
  type PendingTrace,
} from "../traceDispatch/dispatchBatchSelection";
import { eventsDispatchConfig } from "./config";

vi.mock("../../env", () => ({
  env: { LANGFUSE_EVENTS_DISPATCH_MAX_TRACE_BYTES: 300 * 1024 * 1024 },
}));

vi.mock("@langfuse/shared/src/env", () => ({
  env: { REDIS_CLUSTER_ENABLED: "false" },
}));

it("dispatches traces within the configured byte limit", () => {
  const trace = {
    trace: { minStart: Date.now() },
    estimates: { serializedEventBytes: 60 * 1024 * 1024 },
  } as PendingTrace;

  expect(
    getTraceExclusionReason(trace, {
      maxSerializedEventBytes: toLimit(eventsDispatchConfig.maxTraceBytes),
    }),
  ).toBeUndefined();

  trace.estimates = { serializedEventBytes: 301 * 1024 * 1024 };
  expect(
    getTraceExclusionReason(trace, {
      maxSerializedEventBytes: toLimit(eventsDispatchConfig.maxTraceBytes),
    }),
  ).toBe("serialized_bytes");
});
