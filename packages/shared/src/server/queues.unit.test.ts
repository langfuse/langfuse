import { describe, it, expect } from "vitest";

import {
  EvalJobExecutionEventSchema,
  IngestionEvent,
  OtelIngestionEvent,
  WebhookOutboundEnvelopeSchema,
} from "./queues";

const validMonitorEnvelope = {
  id: "exe_01",
  timestamp: new Date("2026-05-18T12:01:00.000Z"),
  type: "monitor-alert" as const,
  apiVersion: "v1" as const,
  payload: {
    monitorId: "mon_01",
    projectId: "proj_01",
    permalink: "https://cloud.langfuse.com/project/proj_01/monitors/mon_01",
    message: { title: "[ALERT] err", body: "errors > 100" },
    severity: "ALERT" as const,
    timestamp: new Date("2026-05-18T12:01:00.000Z"),
    fromTimestamp: new Date("2026-05-18T11:55:30.000Z"),
    toTimestamp: new Date("2026-05-18T12:00:30.000Z"),
    view: "observations" as const,
    filters: [],
    window: "5m" as const,
  },
};

describe("WebhookOutboundEnvelopeSchema (discriminated union)", () => {
  it("parses a monitor-alert envelope", () => {
    const parsed =
      WebhookOutboundEnvelopeSchema.safeParse(validMonitorEnvelope);
    expect(parsed.success).toBe(true);
    if (parsed.success && parsed.data.type === "monitor-alert") {
      expect(parsed.data.payload.severity).toBe("ALERT");
    }
  });

  it("rejects an unknown discriminator", () => {
    expect(
      WebhookOutboundEnvelopeSchema.safeParse({ type: "bogus" }).success,
    ).toBe(false);
  });

  it("rejects a monitor-alert envelope with missing payload", () => {
    const { payload: _unused, ...withoutPayload } = validMonitorEnvelope;
    expect(
      WebhookOutboundEnvelopeSchema.safeParse(withoutPayload).success,
    ).toBe(false);
  });
});

describe("EvalJobExecutionEventSchema", () => {
  it("parses an observation payload that omits type", () => {
    const parsed = EvalJobExecutionEventSchema.safeParse({
      projectId: "project-01",
      jobExecutionId: "job-01",
      observationS3Path: "evals/project-01/observations/obs-01.json",
    });

    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data).toEqual({
      projectId: "project-01",
      jobExecutionId: "job-01",
      observationS3Path: "evals/project-01/observations/obs-01.json",
    });
  });

  it("keeps type when an observation payload includes it", () => {
    const payload = {
      type: "observation" as const,
      projectId: "project-01",
      jobExecutionId: "job-01",
      observationS3Path: "evals/project-01/observations/obs-01.json",
    };
    const parsed = EvalJobExecutionEventSchema.safeParse(payload);

    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data).toEqual(payload);
  });

  it("parses complete session-transcript payloads without changing trace-transcript payloads", () => {
    const jobFields = {
      projectId: "project-01",
      jobExecutionId: "job-01",
      evaluatorId: "evaluator-01",
      evaluationRuleId: "rule-01",
    };
    const sessionPayload = {
      type: "session-transcript" as const,
      sessionId: "session-01",
      revision: "1766412000000",
      transcriptS3Path:
        "events-dispatch/session-transcript/abc/project-01/session-01/1766412000000.json",
      ...jobFields,
    };
    const tracePayload = {
      type: "trace-transcript" as const,
      traceId: "trace-01",
      revision: "1766412000000",
      transcriptS3Path:
        "events-dispatch/trace-transcript/abc/project-01/trace-01/1766412000000.json",
      ...jobFields,
    };

    expect(EvalJobExecutionEventSchema.parse(sessionPayload)).toEqual(
      sessionPayload,
    );
    expect(EvalJobExecutionEventSchema.parse(tracePayload)).toEqual(
      tracePayload,
    );

    const { sessionId, ...withoutSessionId } = sessionPayload;
    const { transcriptS3Path: _path, ...withoutTranscriptPath } =
      sessionPayload;
    for (const invalid of [
      withoutSessionId,
      { ...withoutSessionId, traceId: sessionId },
      {
        ...withoutTranscriptPath,
        observationS3Path: "evals/project-01/observations/obs-01.json",
      },
    ]) {
      expect(EvalJobExecutionEventSchema.safeParse(invalid).success).toBe(
        false,
      );
    }
  });
});

describe("ingestion queue payload compatibility", () => {
  it("accepts ingestion jobs created before attribution fields existed", () => {
    const parsed = IngestionEvent.safeParse({
      data: {
        type: "trace-create",
        eventBodyId: "trace-01",
        fileKey: "event-01",
      },
      authCheck: {
        validKey: true,
        scope: {
          projectId: "project-01",
        },
      },
    });

    expect(parsed.success).toBe(true);
  });

  it("accepts otel jobs with omitted attribution fields", () => {
    const parsed = OtelIngestionEvent.safeParse({
      data: {
        fileKey: "otel-01",
      },
      authCheck: {
        validKey: true,
        scope: {
          projectId: "project-01",
        },
      },
    });

    expect(parsed.success).toBe(true);
  });
});
