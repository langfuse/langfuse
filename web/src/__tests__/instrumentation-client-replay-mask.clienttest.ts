// @vitest-environment node

/**
 * Session Replay masking and SDK data collection guard.
 *
 * All cloud regions (including HIPAA) report to the same US Sentry org.
 * HIPAA never installs Replay. Wherever Replay is available, all text and
 * inputs must be masked and media blocked. Every region also restricts what
 * the SDK collects for errors and performance traces.
 *
 * Import the browser entry point so these checks exercise the configuration
 * passed to Sentry before session hydration.
 */

type ReplayOptions = {
  maskAllText: boolean;
  maskAllInputs: boolean;
  blockAllMedia: boolean;
  block?: string[];
  beforeAddRecordingEvent?: (event: unknown) => unknown;
};

const { initMock, replayIntegrationMock, replaySentinel } = vi.hoisted(() => {
  const replaySentinel = { name: "Replay-sentinel" };
  return {
    initMock: vi.fn<(options: { integrations: unknown[] }) => void>(),
    replayIntegrationMock: vi.fn((_options: ReplayOptions) => replaySentinel),
    replaySentinel,
  };
});

vi.mock("@sentry/nextjs", () => ({
  init: initMock,
  replayIntegration: replayIntegrationMock,
  browserTracingIntegration: vi.fn(() => ({ name: "BrowserTracing" })),
  httpClientIntegration: vi.fn(() => ({ name: "HttpClient" })),
  captureConsoleIntegration: vi.fn(() => ({ name: "CaptureConsole" })),
  browserProfilingIntegration: vi.fn(() => ({ name: "BrowserProfiling" })),
  captureRouterTransitionStart: vi.fn(),
  withStaticSpan: (callback: (span: unknown) => unknown) => callback,
  setTag: vi.fn(),
  getActiveSpan: vi.fn(),
  getRootSpan: vi.fn(),
}));

async function loadSentryOptions(region: string | undefined) {
  vi.resetModules();
  initMock.mockClear();
  replayIntegrationMock.mockClear();
  vi.stubEnv("NEXT_PUBLIC_LANGFUSE_CLOUD_REGION", region);

  await import("@/instrumentation-client");

  expect(initMock).toHaveBeenCalledTimes(1);
  return initMock.mock.calls[0]![0];
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Sentry browser privacy settings", () => {
  it("keeps genuine errors while scrubbing agent URLs at every telemetry seam", async () => {
    const secret = "private-agent-sentry-sentinel";
    const url = `https://cloud.langfuse.com/project/p/agents?agent=${secret}`;
    const options = await loadSentryOptions("EU");
    const hooks = options as typeof options & {
      beforeSend: (event: unknown) => unknown;
      beforeBreadcrumb: (event: unknown) => unknown;
      beforeSendSpan: (event: unknown) => unknown;
    };
    const privacy = options.integrations.find(
      (integration) =>
        (integration as { name?: string }).name === "AgentIdentityPrivacy",
    ) as { processEvent: (event: unknown) => unknown };
    const error = {
      request: { url },
      exception: {
        values: [
          { type: "TypeError", value: "A real rendering invariant failed" },
        ],
      },
      breadcrumbs: [{ category: "navigation", data: { to: url } }],
    };
    const actual = hooks.beforeSend(error);
    expect(actual).not.toBeNull();
    expect(actual).toHaveProperty("exception", error.exception);
    expect(JSON.stringify(actual)).not.toContain(secret);
    for (const result of [
      privacy.processEvent({
        request: { url },
        spans: [{ data: { agentScope: { name: secret } } }],
      }),
      hooks.beforeBreadcrumb({ data: { to: url } }),
      hooks.beforeSendSpan({
        data: {
          "http.url": url,
          "agentScope.name": secret,
          "http.status_code": 500,
        },
      }),
    ]) {
      expect(JSON.stringify(result)).not.toContain(secret);
    }
    const recorder =
      replayIntegrationMock.mock.calls[0]?.[0].beforeAddRecordingEvent;
    expect(
      JSON.stringify(recorder?.({ type: 5, data: { payload: { href: url } } })),
    ).not.toContain(secret);
  });

  it("does not start an unmaskable replay on a cold agent identity URL", async () => {
    vi.stubGlobal("window", {
      location: {
        href: "https://cloud.langfuse.com/project/p/agents?agent=private-agent",
      },
    });
    const options = await loadSentryOptions("EU");
    expect(replayIntegrationMock).not.toHaveBeenCalled();
    expect(options.integrations).toContainEqual({ name: "BrowserTracing" });
  });

  const regions: [string | undefined, string][] = [
    ["EU", "the EU cloud region"],
    ["US", "the US cloud region"],
    ["HIPAA", "the HIPAA cloud region"],
    ["JP", "a non-EU/US cloud region"],
    ["STAGING", "the staging environment"],
    ["DEV", "the dev environment"],
    [undefined, "self-hosted (region unset)"],
    ["", "an empty region value"],
    ["us", "a lowercase region value"],
  ];

  it.each(regions)(
    "protects browser telemetry in region %j (%s)",
    async (region) => {
      vi.stubEnv("NEXT_PUBLIC_LANGFUSE_TRACING_SAMPLE_RATE", "0.1");
      const options = await loadSentryOptions(region);

      if (region === "HIPAA") {
        expect(replayIntegrationMock).not.toHaveBeenCalled();
        expect(options.integrations).not.toContain(replaySentinel);
        expect(options).toHaveProperty("tracesSampleRate", 0.1);
        expect(options.integrations).toContainEqual({ name: "BrowserTracing" });
      } else {
        expect(replayIntegrationMock).toHaveBeenCalledTimes(1);
        // Review every recorder option, including additions that weaken masking.
        expect(replayIntegrationMock.mock.calls[0]![0]).toStrictEqual({
          maskAllText: true,
          maskAllInputs: true,
          blockAllMedia: true,
          block: [".ph-no-capture"],
          beforeAddRecordingEvent: expect.any(Function),
        });
        expect(options.integrations).toContain(replaySentinel);
      }

      expect(options).toHaveProperty("dataCollection", {
        userInfo: false,
        cookies: false,
        httpHeaders: {
          request: false,
          response: false,
        },
        httpBodies: [],
        urlQueryParams: {
          deny: ["forwarded", "-ip", "remote-", "via", "-user", "email"],
        },
        genAI: { inputs: false, outputs: false },
        databaseQueryData: false,
        queues: false,
        graphQL: { document: false, variables: false },
      });
    },
  );
});
