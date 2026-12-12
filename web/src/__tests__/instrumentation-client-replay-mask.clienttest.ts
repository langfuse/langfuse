// @vitest-environment node

import type { init } from "@sentry/nextjs";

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
};
type SentryOptions = NonNullable<Parameters<typeof init>[0]>;

const { initMock, replayIntegrationMock, replaySentinel } = vi.hoisted(() => {
  const replaySentinel = { name: "Replay-sentinel" };
  return {
    initMock: vi.fn<(options: SentryOptions) => void>(),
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
  it("excludes app sessions from Replay while retaining sanitized real error events", async () => {
    const url =
      "https://cloud.example/project/p/apps/a/view?placementId=x&app_PRIVATE-SENTINEL=PRIVATE-SENTINEL";
    vi.stubGlobal("window", { location: { href: url } });
    const options = await loadSentryOptions("EU");
    expect(replayIntegrationMock).not.toHaveBeenCalled();
    expect(options.integrations).toContainEqual({ name: "BrowserTracing" });
    const event = await options.beforeSend?.(
      {
        type: undefined,
        message: "A real application error",
        request: { url },
      },
      {},
    );
    expect(event?.message).toBe("A real application error");
    expect(event?.request?.url).toBe(
      "https://cloud.example/project/p/apps/a/view?placementId=x",
    );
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
