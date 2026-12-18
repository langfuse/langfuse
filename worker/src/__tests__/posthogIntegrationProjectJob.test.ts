import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

/**
 * Unit tests for the PostHog integration project job:
 *
 * 1. The write-mode guards prevent a stale export source from advancing its
 *    cursor after reading from tables that the deployment no longer writes.
 *
 * 2. Export delivery controls (issue #12786) reuse one PostHog client,
 *    process streams sequentially, flush before the producer can outrun the
 *    SDK queue, and shut the client down on every exit path.
 */

// vi.mock factories are hoisted above module scope, so all shared mutable
// state the factories touch must live inside vi.hoisted().
const h = vi.hoisted(() => {
  type StreamKind = "scores" | "traces" | "generations" | "events";

  const timeline: string[] = [];
  const constructed: Array<{
    capture: ReturnType<typeof vi.fn>;
    flush: ReturnType<typeof vi.fn>;
    shutdown: ReturnType<typeof vi.fn>;
    options: Record<string, unknown>;
  }> = [];
  const state = {
    afterFlush: undefined as (() => void) | undefined,
    emitErrorAfterNonEmptyFlush: false,
    emittedError: false,
    emitErrorOnShutdown: false,
    shutdownError: undefined as Error | undefined,
    sendError: undefined as Error | undefined,
    rowCounts: {
      scores: 2,
      traces: 2,
      generations: 2,
      events: 2,
    } satisfies Record<StreamKind, number>,
  };

  function fakeStream(label: StreamKind) {
    return (async function* () {
      timeline.push(`${label}:start`);
      try {
        for (let index = 0; index < state.rowCounts[label]; index++) {
          await Promise.resolve();
          yield { langfuse_id: `${label}-${index + 1}` };
        }
      } finally {
        timeline.push(`${label}:end`);
      }
    })();
  }

  // How many rows the atomic disable claim matches. 0 simulates a lost claim:
  // either a concurrent run already flipped enabled, or the customer corrected
  // the hostname mid-run so the run's `where` predicate no longer matches.
  const disableClaim = { matchedRows: 1 };

  // Observable completion of the terminal notification. `settled` flips only
  // after a macrotask, so a caller that fires the dispatch without awaiting it
  // returns while `settled` is still false — that gap is what distinguishes an
  // awaited dispatch from a fire-and-forget one.
  const notification = { settled: false, rejects: false };

  // Stand-in for the Prisma namespace class. The record-not-found predicate is
  // instanceof-based, so a duck-typed `{ code: "P2025" }` would not satisfy it
  // — tests must throw a real instance of this class.
  class PrismaClientKnownRequestError extends Error {
    code: string;
    constructor(message: string, { code }: { code: string }) {
      super(message);
      this.name = "PrismaClientKnownRequestError";
      this.code = code;
    }
  }

  // Lets a test fail the disable + lastError write without disturbing the tests
  // that need it to resolve.
  const persist = { failWith: undefined as unknown };

  const posthogIntegrationUpdate = vi.fn(async () => {});
  // The atomic disable (enabled true->false, plus lastError) uses updateMany.
  // Only the disable write is claim- and failure-controlled; any other
  // updateMany keeps matching.
  const posthogIntegrationUpdateMany = vi.fn(
    async (args?: { data?: Record<string, unknown> }) => {
      if (args?.data?.enabled !== false) return { count: 1 };
      if (persist.failWith !== undefined) throw persist.failWith;
      return { count: disableClaim.matchedRows };
    },
  );
  // Hostname preflight (throws OutboundUrlValidationError on a bad
  // hostname) and the customer notification, both controllable per test.
  const validateWebhookURL = vi.fn(async () => {});
  const recordIncrement = vi.fn();
  const recordDistribution = vi.fn();
  const dispatchProjectNotification = vi.fn(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    try {
      if (notification.rejects) throw new Error("notification dispatch failed");
    } finally {
      notification.settled = true;
    }
  });
  const getTraces = vi.fn(() => fakeStream("traces"));
  const getGenerations = vi.fn(() => fakeStream("generations"));
  const getScores = vi.fn(() => fakeStream("scores"));
  const getEvents = vi.fn(() => fakeStream("events"));
  const processingQueue = { add: vi.fn(async () => {}) };

  // Minimal stand-in for the shared class. The classifier duck-types on
  // `.name === "OutboundUrlValidationError"` + `.code` (it does not use
  // instanceof), so this shape is sufficient for the mocked server barrel.
  class OutboundUrlValidationError extends Error {
    code: string;
    constructor(code: string, message: string) {
      super(message);
      this.name = "OutboundUrlValidationError";
      this.code = code;
    }
  }

  const defaultIntegration = () => ({
    projectId: "project-1",
    enabled: true,
    exportSource: "TRACES_OBSERVATIONS",
    posthogHostName: "https://us.posthog.com",
    encryptedPosthogApiKey: "enc",
    lastSyncAt: new Date("2024-01-01"),
    backfill: false,
    project: { name: "Test Project", createdAt: new Date("2023-01-01") },
  });

  // Mutable row returned by the prisma findFirst mock so individual tests can
  // vary exportSource.
  const db = { integration: defaultIntegration() as Record<string, unknown> };

  return {
    timeline,
    constructed,
    state,
    posthogIntegrationUpdate,
    posthogIntegrationUpdateMany,
    PrismaClientKnownRequestError,
    persist,
    disableClaim,
    notification,
    validateWebhookURL,
    recordIncrement,
    recordDistribution,
    dispatchProjectNotification,
    OutboundUrlValidationError,
    getTraces,
    getGenerations,
    getScores,
    getEvents,
    processingQueue,
    defaultIntegration,
    db,
  };
});

vi.mock("@langfuse/shared/src/db", () => ({
  prisma: {
    posthogIntegration: {
      findFirst: vi.fn(async () => h.db.integration),
      update: h.posthogIntegrationUpdate,
      updateMany: h.posthogIntegrationUpdateMany,
    },
  },
  // The record-not-found predicate lives in its own module but imports Prisma
  // from this specifier, so this factory intercepts it too. Without this
  // export the predicate throws a TypeError instead of returning a boolean.
  Prisma: {
    PrismaClientKnownRequestError: h.PrismaClientKnownRequestError,
  },
}));

// The real classifier, so the auto-disable tests exercise the shipped allowlist.
vi.mock("@langfuse/shared/src/server", async (importOriginal) => ({
  classifyCustomerFault: (
    await importOriginal<typeof import("@langfuse/shared/src/server")>()
  ).classifyCustomerFault,
  // Base-path handling is tested in shared; here we only check the link goes
  // through buildProductUrl rather than raw NEXTAUTH_URL.
  buildProductUrl: (path: string) => `https://example.com/langfuse${path}`,
  QueueName: { PostHogIntegrationProcessingQueue: "posthog" },
  QueueJobs: {
    PostHogIntegrationProcessingJob: "posthog-integration-processing-job",
  },
  PostHogIntegrationProcessingQueue: {
    getInstance: vi.fn(() => h.processingQueue),
  },
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
  recordIncrement: h.recordIncrement,
  recordDistribution: h.recordDistribution,
  getCurrentSpan: vi.fn(() => undefined),
  validateWebhookURL: h.validateWebhookURL,
  dispatchProjectNotification: h.dispatchProjectNotification,
  OutboundUrlValidationError: h.OutboundUrlValidationError,
  getTracesForAnalyticsIntegrations: h.getTraces,
  getGenerationsForAnalyticsIntegrations: h.getGenerations,
  getScoresForAnalyticsIntegrations: h.getScores,
  getEventsForAnalyticsIntegrations: h.getEvents,
}));

vi.mock("../features/posthog/transformers", () => ({
  transformTraceForPostHog: vi.fn((e) => e),
  transformGenerationForPostHog: vi.fn((e) => e),
  transformScoreForPostHog: vi.fn((e) => e),
  transformEventForPostHog: vi.fn((e) => e),
}));

vi.mock("@langfuse/shared/encryption", () => ({
  decrypt: vi.fn(() => "phc_decrypted"),
}));

vi.mock("posthog-node", () => ({
  PostHog: class {
    capture = vi.fn();
    private errorHandler?: (error: Error) => void;
    flush = vi.fn(async () => {
      h.state.afterFlush?.();
      if (
        h.state.emitErrorAfterNonEmptyFlush &&
        !h.state.emittedError &&
        this.capture.mock.calls.length > 0
      ) {
        h.state.emittedError = true;
        this.errorHandler?.(h.state.sendError ?? new Error("send failed"));
      }
    });
    shutdown = vi.fn(async () => {
      if (h.state.emitErrorOnShutdown) {
        this.errorHandler?.(new Error("shutdown delivery failed"));
      }
      if (h.state.shutdownError) throw h.state.shutdownError;
    });
    on = vi.fn((event: string, handler: (error: Error) => void) => {
      if (event === "error") this.errorHandler = handler;
    });
    constructor(_apiKey: string, options: Record<string, unknown> = {}) {
      h.constructed.push({
        capture: this.capture,
        flush: this.flush,
        shutdown: this.shutdown,
        options,
      });
    }
  },
}));

// Resolves to worker/src/env (read by exportWriteModeGuard and the score
// routing); the helpers mirror the real implementations.
vi.mock("../env", () => ({
  env: {
    LANGFUSE_MIGRATION_V4_WRITE_MODE: "legacy",
    LANGFUSE_POSTHOG_FLUSH_DELAY_MS: 0,
  },
  v4WritesToLegacyTables: (workerEnv: {
    LANGFUSE_MIGRATION_V4_WRITE_MODE: string;
  }) => workerEnv.LANGFUSE_MIGRATION_V4_WRITE_MODE !== "events_only",
  v4WritesToEventsTable: (workerEnv: {
    LANGFUSE_MIGRATION_V4_WRITE_MODE: string;
  }) => workerEnv.LANGFUSE_MIGRATION_V4_WRITE_MODE !== "legacy",
}));

// Import after mocks are registered.
import {
  handlePostHogIntegrationProjectJob,
  POSTHOG_NOT_FOUND_DISABLE_AFTER_MS,
  postHogNotFoundError,
  postHogNotFoundDisabledError,
} from "../features/posthog/handlePostHogIntegrationProjectJob";
import { env } from "../env";

function makeJob({ attemptsMade = 0 }: { attemptsMade?: number } = {}) {
  return {
    data: { id: "job-1", payload: { projectId: "project-1" } },
    attemptsMade,
    opts: { attempts: 5 },
  } as unknown as Parameters<typeof handlePostHogIntegrationProjectJob>[0];
}

function resetSharedState() {
  h.timeline.length = 0;
  h.constructed.length = 0;
  h.state.afterFlush = undefined;
  h.state.emitErrorAfterNonEmptyFlush = false;
  h.state.emittedError = false;
  h.state.emitErrorOnShutdown = false;
  h.state.shutdownError = undefined;
  h.state.sendError = undefined;
  h.state.rowCounts.scores = 2;
  h.state.rowCounts.traces = 2;
  h.state.rowCounts.generations = 2;
  h.state.rowCounts.events = 2;
  h.posthogIntegrationUpdate.mockClear();
  h.persist.failWith = undefined;
  // mockClear, not mockReset: the implementations above are claim/notification
  // aware and must survive between tests; only the recorded calls reset.
  h.posthogIntegrationUpdateMany.mockClear();
  h.disableClaim.matchedRows = 1;
  h.notification.settled = false;
  h.notification.rejects = false;
  h.recordIncrement.mockClear();
  h.recordDistribution.mockClear();
  h.validateWebhookURL.mockReset();
  h.validateWebhookURL.mockImplementation(async () => {});
  h.dispatchProjectNotification.mockClear();
  h.getTraces.mockClear();
  h.getGenerations.mockClear();
  h.getScores.mockClear();
  h.getEvents.mockClear();
  h.processingQueue.add.mockReset();
  h.processingQueue.add.mockImplementation(async () => {});
  h.db.integration = h.defaultIntegration();
  (env as any).LANGFUSE_MIGRATION_V4_WRITE_MODE = "legacy";
  (env as any).LANGFUSE_POSTHOG_FLUSH_DELAY_MS = 0;
}

describe("handlePostHogIntegrationProjectJob events_only legacy guard (LFE-10148)", () => {
  beforeEach(resetSharedState);

  it("throws before export and does not advance lastSyncAt on events_only + legacy source", async () => {
    (env as any).LANGFUSE_MIGRATION_V4_WRITE_MODE = "events_only";
    h.db.integration = {
      ...h.defaultIntegration(),
      exportSource: "TRACES_OBSERVATIONS",
    };

    await expect(handlePostHogIntegrationProjectJob(makeJob())).rejects.toThrow(
      /events_only/,
    );

    // No stream was started (guard fires before the scores export too) and
    // sync state did not advance.
    expect(h.getScores).not.toHaveBeenCalled();
    expect(h.getTraces).not.toHaveBeenCalled();
    expect(h.getGenerations).not.toHaveBeenCalled();
    expect(h.getEvents).not.toHaveBeenCalled();
    expect(h.posthogIntegrationUpdate).not.toHaveBeenCalled();
  });

  it("exports an EVENTS source normally on events_only, routing score enrichment to events", async () => {
    (env as any).LANGFUSE_MIGRATION_V4_WRITE_MODE = "events_only";
    h.db.integration = {
      ...h.defaultIntegration(),
      exportSource: "EVENTS",
    };

    await handlePostHogIntegrationProjectJob(makeJob());

    expect(h.getEvents).toHaveBeenCalledTimes(1);
    expect(h.getTraces).not.toHaveBeenCalled();
    expect(h.posthogIntegrationUpdate).toHaveBeenCalledTimes(1);
    expect(h.getScores).toHaveBeenCalledWith(
      "project-1",
      "Test Project",
      expect.any(Date),
      expect.any(Date),
      expect.objectContaining({ traceAttributesSource: "events" }),
    );
  });

  it("exports a legacy source normally on dual write mode, enriching scores from traces", async () => {
    (env as any).LANGFUSE_MIGRATION_V4_WRITE_MODE = "dual";

    await handlePostHogIntegrationProjectJob(makeJob());

    expect(h.getTraces).toHaveBeenCalledTimes(1);
    expect(h.posthogIntegrationUpdate).toHaveBeenCalledTimes(1);
    expect(h.getScores).toHaveBeenCalledWith(
      "project-1",
      "Test Project",
      expect.any(Date),
      expect.any(Date),
      expect.objectContaining({ traceAttributesSource: "traces" }),
    );
  });
});

// LFE-11009: enriched sources on legacy write mode must fail loudly instead
// of silently exporting empty data while lastSyncAt advances.
describe("handlePostHogIntegrationProjectJob legacy-mode enriched guard (LFE-11009)", () => {
  beforeEach(resetSharedState);

  it.each(["EVENTS", "TRACES_OBSERVATIONS_EVENTS"])(
    "throws before export and does not advance lastSyncAt on legacy + %s source",
    async (exportSource) => {
      h.db.integration = { ...h.defaultIntegration(), exportSource };

      await expect(
        handlePostHogIntegrationProjectJob(makeJob()),
      ).rejects.toThrow(/does not write them/);

      expect(h.getScores).not.toHaveBeenCalled();
      expect(h.getEvents).not.toHaveBeenCalled();
      expect(h.posthogIntegrationUpdate).not.toHaveBeenCalled();
    },
  );

  it("exports an EVENTS source normally on dual write mode", async () => {
    (env as any).LANGFUSE_MIGRATION_V4_WRITE_MODE = "dual";
    h.db.integration = { ...h.defaultIntegration(), exportSource: "EVENTS" };

    await handlePostHogIntegrationProjectJob(makeJob());

    expect(h.getEvents).toHaveBeenCalledTimes(1);
    expect(h.posthogIntegrationUpdate).toHaveBeenCalledTimes(1);
  });
});

describe("handlePostHogIntegrationProjectJob delivery controls (issue #12786)", () => {
  beforeEach(() => {
    resetSharedState();
    h.db.integration = {
      ...h.defaultIntegration(),
      exportSource: "TRACES_OBSERVATIONS_EVENTS",
    };
    (env as any).LANGFUSE_MIGRATION_V4_WRITE_MODE = "dual";
  });

  it("uses one client, runs streams sequentially, and shuts down", async () => {
    await handlePostHogIntegrationProjectJob(makeJob());

    expect(h.constructed).toHaveLength(1);
    expect(h.constructed[0].options).toMatchObject({
      flushAt: 1_000,
      maxQueueSize: 10_000,
    });
    expect(h.timeline).toEqual([
      "scores:start",
      "scores:end",
      "traces:start",
      "traces:end",
      "generations:start",
      "generations:end",
      "events:start",
      "events:end",
    ]);
    expect(h.constructed[0].shutdown).toHaveBeenCalledTimes(1);
  });

  it("flushes before producing beyond the SDK flush threshold", async () => {
    h.db.integration = {
      ...h.defaultIntegration(),
      exportSource: "TRACES_OBSERVATIONS",
    };
    h.state.rowCounts.scores = 1_001;
    h.state.rowCounts.traces = 0;
    h.state.rowCounts.generations = 0;

    await handlePostHogIntegrationProjectJob(makeJob());

    expect(h.constructed).toHaveLength(1);
    const { capture, flush } = h.constructed[0];
    expect(capture).toHaveBeenCalledTimes(1_001);
    expect(flush).toHaveBeenCalledTimes(2);
    expect(capture.mock.invocationCallOrder[999]).toBeLessThan(
      flush.mock.invocationCallOrder[0],
    );
    expect(flush.mock.invocationCallOrder[0]).toBeLessThan(
      capture.mock.invocationCallOrder[1_000],
    );
  });

  it("waits for the configured delay after a non-empty flush", async () => {
    vi.useFakeTimers();
    try {
      (env as any).LANGFUSE_POSTHOG_FLUSH_DELAY_MS = 25;
      h.state.rowCounts.scores = 1;
      h.state.rowCounts.traces = 0;
      h.state.rowCounts.generations = 0;
      h.state.rowCounts.events = 0;

      let resolveFlush!: () => void;
      const flushStarted = new Promise<void>((resolve) => {
        resolveFlush = resolve;
      });
      h.state.afterFlush = resolveFlush;
      const run = handlePostHogIntegrationProjectJob(makeJob());
      await flushStarted;
      await vi.advanceTimersByTimeAsync(0);

      expect(vi.getTimerCount()).toBe(1);
      expect(h.posthogIntegrationUpdate).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(24);
      expect(h.posthogIntegrationUpdate).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await run;
      expect(h.posthogIntegrationUpdate).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops the stream immediately when a flush reports an error", async () => {
    h.db.integration = {
      ...h.defaultIntegration(),
      exportSource: "EVENTS",
    };
    h.state.rowCounts.scores = 0;
    h.state.rowCounts.events = 1_001;
    h.state.emitErrorAfterNonEmptyFlush = true;

    await expect(handlePostHogIntegrationProjectJob(makeJob())).rejects.toThrow(
      "send failed",
    );

    const captureCount = h.constructed.reduce(
      (count, client) => count + client.capture.mock.calls.length,
      0,
    );
    expect(captureCount).toBe(1_000);
    expect(h.posthogIntegrationUpdate).not.toHaveBeenCalled();
  });

  it("preserves the stream error and cursor when shutdown also fails", async () => {
    h.state.shutdownError = new Error("shutdown failed");
    h.getScores.mockImplementationOnce(() =>
      (async function* (): AsyncGenerator<{ langfuse_id: string }> {
        yield { langfuse_id: "scores-1" };
        throw new Error("stream failed");
      })(),
    );

    await expect(handlePostHogIntegrationProjectJob(makeJob())).rejects.toThrow(
      "stream failed",
    );

    expect(h.constructed).toHaveLength(1);
    expect(h.constructed[0].shutdown).toHaveBeenCalledTimes(1);
    expect(h.posthogIntegrationUpdate).not.toHaveBeenCalled();
  });

  it("does not advance the cursor when shutdown reports a delivery error", async () => {
    h.state.emitErrorOnShutdown = true;

    await expect(handlePostHogIntegrationProjectJob(makeJob())).rejects.toThrow(
      "shutdown delivery failed",
    );

    expect(h.posthogIntegrationUpdate).not.toHaveBeenCalled();
  });
});

// A deterministic customer-config fault (bad/malicious hostname
// rejected by validateWebhookURL) must be classified as the customer's problem
// — the job RESOLVES (not thrown, so the type:failed counter never increments
// and the Failures monitor stays quiet), the integration is auto-disabled,
// lastError/lastErrorAt are persisted, and the customer is notified once with
// disabled=true. Transient/infra faults still throw, retry, and trip the
// monitor unchanged.
describe("handlePostHogIntegrationProjectJob customer-fault auto-disable", () => {
  beforeEach(() => {
    resetSharedState();
    // A known-good source + write-mode combo so the pre-export write-mode
    // guards pass and the handler reaches the hostname preflight.
    h.db.integration = {
      ...h.defaultIntegration(),
      exportSource: "TRACES_OBSERVATIONS",
    };
    (env as any).LANGFUSE_MIGRATION_V4_WRITE_MODE = "dual";
  });

  // Every `data` payload written across update + updateMany, so assertions
  // don't over-constrain which Prisma method carries which column.
  const writeData = (): Array<Record<string, unknown>> =>
    [
      ...h.posthogIntegrationUpdate.mock.calls,
      ...h.posthogIntegrationUpdateMany.mock.calls,
    ].map(
      (call) =>
        (call[0] as { data?: Record<string, unknown> } | undefined)?.data ?? {},
    );

  const disableNotifications = (): number =>
    h.dispatchProjectNotification.mock.calls.filter((call) => {
      const arg = call[0] as { event?: { disabled?: unknown } } | undefined;
      return arg?.event?.disabled === true;
    }).length;

  // The atomic disable writes: updateMany calls carrying `enabled: false`.
  const disableWrites = (): Array<{
    where?: Record<string, unknown>;
    data?: Record<string, unknown>;
  }> =>
    h.posthogIntegrationUpdateMany.mock.calls
      .map((call) => call[0] as { where?: any; data?: any } | undefined)
      .filter((arg): arg is { where?: any; data?: any } => Boolean(arg))
      .filter((arg) => arg.data?.enabled === false);

  // Counter emitted when an integration is auto-disabled. Matched on the
  // metric-name fragment rather than the full string so the assertion tracks
  // the behavior, not the namespace. The winning-claim test below asserts this
  // filter yields exactly one call, which keeps the "not recorded" assertions
  // from passing vacuously if the metric were ever renamed away.
  const disableMetrics = (): unknown[][] =>
    h.recordIncrement.mock.calls.filter(
      ([name]) =>
        typeof name === "string" && name.includes("integration_disabled"),
    );

  const badHostnameFault = () =>
    new h.OutboundUrlValidationError(
      "blocked-hostname",
      "Blocked hostname detected",
    );

  // Load-bearing: the core journey. A blocked-hostname fault must resolve (no
  // throw) AND flip enabled to false AND persist the error AND notify once.
  it("resolves and auto-disables on a blocked-hostname validation fault", async () => {
    h.validateWebhookURL.mockRejectedValueOnce(
      new h.OutboundUrlValidationError(
        "blocked-hostname",
        "Blocked hostname detected",
      ),
    );

    // Must not throw — a throw would increment type:failed and fire the monitor.
    await handlePostHogIntegrationProjectJob(makeJob());

    expect(writeData().some((data) => data.enabled === false)).toBe(true);
    expect(
      writeData().some(
        (data) =>
          typeof data.lastError === "string" &&
          (data.lastError as string).length > 0,
      ),
    ).toBe(true);
    expect(writeData().some((data) => data.lastErrorAt instanceof Date)).toBe(
      true,
    );
    expect(disableNotifications()).toBe(1);
  });

  it("builds the notification link from the product base URL", async () => {
    (env as any).NEXTAUTH_URL = "https://example.com/langfuse/api/auth";
    try {
      h.validateWebhookURL.mockRejectedValueOnce(badHostnameFault());

      await handlePostHogIntegrationProjectJob(makeJob());

      expect(h.dispatchProjectNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({
            eventType: "posthog-export-failed",
            url: "https://example.com/langfuse/project/project-1/settings/integrations/posthog",
          }),
        }),
      );
    } finally {
      delete (env as any).NEXTAUTH_URL;
    }
  });

  // Load-bearing: the throw site rewraps into `new Error(msg, { cause })`, so
  // the handler must classify off the cause chain — a wrapped validation error
  // still disables.
  it("classifies through a wrapped cause chain and still disables", async () => {
    h.validateWebhookURL.mockRejectedValueOnce(
      new Error("posthog export failed", {
        cause: new h.OutboundUrlValidationError(
          "blocked-hostname",
          "Blocked hostname detected",
        ),
      }),
    );

    await handlePostHogIntegrationProjectJob(makeJob());

    expect(writeData().some((data) => data.enabled === false)).toBe(true);
    expect(disableNotifications()).toBe(1);
  });

  // A disallowed protocol or port is as deterministic as a blocked hostname —
  // no retry can fix `ftp://` or `:8080`. These reach the handler as coded
  // errors only because validateWebhookURL raises OutboundUrlValidationError
  // for them; while it threw a bare Error, they were unclassifiable and
  // retried forever. Real coded-vs-uncoded coverage lives in
  // webhook-validation.test.ts, since this suite mocks the validator.
  it.each([
    ["protocol-not-allowed", "Only HTTP and HTTPS protocols are allowed"],
    ["port-not-allowed", "Only ports 80 and 443 are allowed"],
  ] as const)("resolves and auto-disables on %s", async (code, message) => {
    h.validateWebhookURL.mockRejectedValueOnce(
      new h.OutboundUrlValidationError(code, message),
    );

    await handlePostHogIntegrationProjectJob(makeJob());

    expect(writeData().some((data) => data.enabled === false)).toBe(true);
    expect(disableNotifications()).toBe(1);
  });

  // Load-bearing negative controls: transient/infra faults are NOT customer
  // faults — the handler must rethrow (so BullMQ retries and the monitor
  // fires), leave enabled unchanged, and never notify.
  it.each([
    [
      "a dns-lookup-failed validation fault",
      () =>
        new h.OutboundUrlValidationError(
          "dns-lookup-failed",
          "DNS lookup failed for host.example",
        ),
    ],
    [
      "a generic ClickHouse-style error",
      () => new Error("ClickHouse read failed"),
    ],
  ] as const)(
    "rethrows on %s, leaves enabled unchanged, and does not notify",
    async (_label, makeError) => {
      h.validateWebhookURL.mockRejectedValueOnce(makeError());

      await expect(
        handlePostHogIntegrationProjectJob(makeJob()),
      ).rejects.toThrow();

      expect(writeData().some((data) => data.enabled === false)).toBe(false);
      expect(h.dispatchProjectNotification).not.toHaveBeenCalled();
    },
  );

  // A 404 from the capture route means the host is not a PostHog endpoint, but
  // a self-hosted PostHog can 404 for a while during a redeploy, so a 404 only
  // disables once it has persisted across runs for the whole window.
  describe("PostHog 404", () => {
    const host = "https://us.posthog.com";
    const longAgo = () =>
      new Date(Date.now() - POSTHOG_NOT_FOUND_DISABLE_AFTER_MS - 60_000);
    const recently = () => new Date(Date.now() - 60_000);

    // Writes recording the 404 while leaving the integration enabled.
    const markerWrites = () =>
      h.posthogIntegrationUpdateMany.mock.calls
        .map((call) => (call[0] as { data?: any } | undefined)?.data)
        .filter((data) => data && data.enabled === undefined && data.lastError);

    it.each([
      {
        label: "rethrows and records nothing on a non-final attempt",
        attemptsMade: 0,
        lastError: null,
        lastErrorAt: null,
        expected: "rethrow",
      },
      {
        label: "records the first 404 and stays enabled",
        attemptsMade: 4,
        lastError: null,
        lastErrorAt: null,
        expected: "record",
      },
      {
        label: "stays enabled while the 404 is younger than the window",
        attemptsMade: 4,
        lastError: postHogNotFoundError(host),
        lastErrorAt: recently(),
        expected: "rethrow",
      },
      {
        label: "restarts the window when the host changed",
        attemptsMade: 4,
        lastError: postHogNotFoundError("https://old.example.com"),
        lastErrorAt: longAgo(),
        expected: "record",
      },
      {
        label: "restarts the window after a disable and re-enable",
        attemptsMade: 4,
        lastError: postHogNotFoundDisabledError(host),
        lastErrorAt: longAgo(),
        expected: "record",
      },
      {
        label: "disables once the 404 outlasted the window",
        attemptsMade: 4,
        lastError: postHogNotFoundError(host),
        lastErrorAt: longAgo(),
        expected: "disable",
      },
    ] as const)(
      "$label",
      async ({ attemptsMade, lastError, lastErrorAt, expected }) => {
        class PostHogFetchHttpError extends Error {
          name = "PostHogFetchHttpError";
          get status() {
            return 404;
          }
        }
        h.db.integration = {
          ...h.db.integration,
          posthogHostName: host,
          lastError,
          lastErrorAt,
        };
        h.state.emitErrorAfterNonEmptyFlush = true;
        h.state.sendError = new PostHogFetchHttpError("status=404");

        const run = handlePostHogIntegrationProjectJob(
          makeJob({ attemptsMade }),
        );

        if (expected === "disable") {
          await run;
        } else {
          await expect(run).rejects.toThrow("status=404");
        }
        expect(markerWrites()).toEqual(
          expected === "record"
            ? [
                expect.objectContaining({
                  lastError: postHogNotFoundError(host),
                  lastErrorAt: expect.any(Date),
                }),
              ]
            : [],
        );
        expect(disableWrites().map((write) => write.data?.lastError)).toEqual(
          expected === "disable" ? [postHogNotFoundDisabledError(host)] : [],
        );
        expect(disableMetrics()).toEqual(
          expected === "disable"
            ? [[expect.any(String), 1, { reason: "endpoint_not_found" }]]
            : [],
        );
      },
    );
  });

  it("clears the 404 record when a final attempt fails for another reason", async () => {
    const host = "https://us.posthog.com";
    h.db.integration = {
      ...h.db.integration,
      posthogHostName: host,
      lastError: postHogNotFoundError(host),
      lastErrorAt: new Date(Date.now() - POSTHOG_NOT_FOUND_DISABLE_AFTER_MS),
    };
    h.state.emitErrorAfterNonEmptyFlush = true;
    h.state.sendError = new Error("status=503");

    await expect(
      handlePostHogIntegrationProjectJob(makeJob({ attemptsMade: 4 })),
    ).rejects.toThrow("status=503");

    expect(h.posthogIntegrationUpdateMany).toHaveBeenCalledWith({
      where: { projectId: "project-1", lastError: postHogNotFoundError(host) },
      data: { lastError: null, lastErrorAt: null },
    });
    expect(disableWrites()).toEqual([]);
  });

  // Cheap addition (Semantics table success row): a healthy run clears any
  // prior error state so a fixed + re-enabled integration reads as healthy.
  it("clears lastError/lastErrorAt on a successful run", async () => {
    await handlePostHogIntegrationProjectJob(makeJob());

    expect(h.posthogIntegrationUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ lastError: null, lastErrorAt: null }),
      }),
    );
  });

  // Load-bearing: the disable predicate must pin the hostname and API key this
  // run used. Without them, a run carrying stale config would disable a host or
  // key the customer already corrected mid-run. Asserted on the real argument,
  // so a predicate that silently drops either guard goes red.
  it("scopes the atomic disable to the hostname and API key this run used", async () => {
    h.validateWebhookURL.mockRejectedValueOnce(badHostnameFault());

    await handlePostHogIntegrationProjectJob(makeJob());

    expect(disableWrites()).toHaveLength(1);
    expect(disableWrites()[0].where).toEqual({
      projectId: "project-1",
      enabled: true,
      posthogHostName: "https://us.posthog.com",
      encryptedPosthogApiKey: "enc",
    });
  });

  // Positive control for the two "not recorded / not notified" assertions
  // below: proves the disable-metric filter and the notification counter both
  // observe something real on the winning path.
  it("records the disable metric and notifies once when the claim is won", async () => {
    h.validateWebhookURL.mockRejectedValueOnce(badHostnameFault());

    await handlePostHogIntegrationProjectJob(makeJob());

    expect(disableMetrics()).toHaveLength(1);
    expect(disableNotifications()).toBe(1);
  });

  // Load-bearing: the notify-once guarantee under a lost claim. count === 0
  // means a concurrent run already flipped enabled, the customer corrected the
  // host or API key mid-run, or the integration was deleted. In every case this
  // run must stay silent and leave no stale lastError on a working integration.
  it("stays silent when the disable claim matches no row", async () => {
    h.disableClaim.matchedRows = 0;
    h.validateWebhookURL.mockRejectedValueOnce(badHostnameFault());

    // Still a deliberate resolve: a lost claim is not a job failure.
    await handlePostHogIntegrationProjectJob(makeJob());

    expect(disableWrites()).toHaveLength(1);
    expect(h.posthogIntegrationUpdate).not.toHaveBeenCalled();
    expect(h.dispatchProjectNotification).not.toHaveBeenCalled();
    expect(disableMetrics()).toHaveLength(0);
  });

  // Load-bearing: fail-fast resolves the job and the scheduler only enqueues
  // enabled integrations, so a dispatch left in flight has no retry path and
  // would leave the customer silently disabled. The notification mock settles
  // one macrotask late, so this flag is still false if the dispatch is fired
  // without being awaited.
  it("completes the disable notification before the handler resolves", async () => {
    h.validateWebhookURL.mockRejectedValueOnce(badHostnameFault());

    await handlePostHogIntegrationProjectJob(makeJob());

    expect(h.notification.settled).toBe(true);
  });

  // Load-bearing: awaiting the dispatch must not turn the deliberate resolve
  // into a job failure — the notify helper swallows its own errors, and the
  // disable stands regardless of whether the customer could be reached.
  it("resolves and keeps the integration disabled when the notification rejects", async () => {
    h.notification.rejects = true;
    h.validateWebhookURL.mockRejectedValueOnce(badHostnameFault());

    await handlePostHogIntegrationProjectJob(makeJob());

    expect(disableWrites()).toHaveLength(1);
    expect(h.notification.settled).toBe(true);
  });

  // Load-bearing: if the disable write fails we do NOT know the fault was
  // recorded, so the run must not claim it as handled — rethrow and let BullMQ
  // retry and reclassify. Without this, a swallowed DB outage would silently
  // drop the customer fault.
  it("rethrows when persisting the disable fails", async () => {
    h.validateWebhookURL.mockRejectedValueOnce(badHostnameFault());
    h.persist.failWith = new Error("database unavailable");

    await expect(
      handlePostHogIntegrationProjectJob(makeJob()),
    ).rejects.toThrow();

    expect(disableMetrics()).toHaveLength(0);
    expect(h.dispatchProjectNotification).not.toHaveBeenCalled();
  });
});

// The day cap bounds per-run work, but an export whose window crosses UTC
// midnight would otherwise stop at 00:00 and wait a full scheduler tick for the
// rest, leaving it over two hours behind.
describe("handlePostHogIntegrationProjectJob follow-up after the day cap", () => {
  const now = new Date("2026-11-04T01:30:00.000Z");

  beforeEach(() => {
    resetSharedState();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const syncedTo = () =>
    (
      h.posthogIntegrationUpdate.mock.calls[0] as unknown as [
        { data: { lastSyncAt: Date } },
      ]
    )[0].data.lastSyncAt;

  it("queues the next window right away when the cap cut the run short", async () => {
    h.db.integration = {
      ...h.defaultIntegration(),
      lastSyncAt: new Date("2026-11-03T23:00:00.000Z"),
    };

    await handlePostHogIntegrationProjectJob(makeJob());

    expect(syncedTo()).toEqual(new Date("2026-11-04T00:00:00.000Z"));
    expect(h.processingQueue.add).toHaveBeenCalledTimes(1);
    expect(h.processingQueue.add).toHaveBeenCalledWith(
      "posthog-integration-processing-job",
      expect.objectContaining({ payload: { projectId: "project-1" } }),
      // Same key the scheduler derives from the new lastSyncAt, so its next
      // tick deduplicates against the follow-up instead of queuing it twice.
      expect.objectContaining({
        jobId: "project-1-2026-11-04T00:00:00.000Z",
        removeOnFail: true,
      }),
    );
  });

  it("does not queue a follow-up when the run reached the live tail", async () => {
    h.db.integration = {
      ...h.defaultIntegration(),
      lastSyncAt: new Date("2026-11-04T00:00:00.000Z"),
    };

    await handlePostHogIntegrationProjectJob(makeJob());

    expect(syncedTo()).toEqual(new Date("2026-11-04T01:00:00.000Z"));
    expect(h.processingQueue.add).not.toHaveBeenCalled();
  });

  it("keeps a backfill at one day per scheduler tick", async () => {
    h.db.integration = {
      ...h.defaultIntegration(),
      lastSyncAt: new Date("2026-10-01T00:00:00.000Z"),
      backfill: true,
    };

    await handlePostHogIntegrationProjectJob(makeJob());

    expect(syncedTo()).toEqual(new Date("2026-10-02T00:00:00.000Z"));
    expect(h.processingQueue.add).not.toHaveBeenCalled();
  });

  it("still succeeds when the follow-up cannot be queued", async () => {
    h.db.integration = {
      ...h.defaultIntegration(),
      lastSyncAt: new Date("2026-11-03T23:00:00.000Z"),
    };
    h.processingQueue.add.mockRejectedValueOnce(new Error("redis down"));

    await expect(
      handlePostHogIntegrationProjectJob(makeJob()),
    ).resolves.toBeUndefined();

    expect(syncedTo()).toEqual(new Date("2026-11-04T00:00:00.000Z"));
  });
});
