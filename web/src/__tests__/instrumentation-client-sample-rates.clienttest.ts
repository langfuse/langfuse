// @vitest-environment node

/**
 * Browser Sentry sample rates are three build-time env vars.
 * This imports the real instrumentation module and checks the options
 * passed to Sentry.init, including an explicit 0 (which must not be
 * treated as "unset").
 */

const { initMock } = vi.hoisted(() => ({
  initMock: vi.fn<(options: Record<string, unknown>) => void>(),
}));

vi.mock("@sentry/nextjs", () => ({
  init: initMock,
  replayIntegration: vi.fn(() => ({ name: "Replay" })),
  browserTracingIntegration: vi.fn(() => ({ name: "BrowserTracing" })),
  httpClientIntegration: vi.fn(() => ({ name: "HttpClient" })),
  captureConsoleIntegration: vi.fn(() => ({ name: "CaptureConsole" })),
  browserProfilingIntegration: vi.fn(() => ({ name: "BrowserProfiling" })),
  captureRouterTransitionStart: vi.fn(),
  setTag: vi.fn(),
  getActiveSpan: vi.fn(),
  getRootSpan: vi.fn(),
}));

const SAMPLE_RATE_ENV = {
  tracing: "NEXT_PUBLIC_LANGFUSE_TRACING_SAMPLE_RATE",
  session: "NEXT_PUBLIC_LANGFUSE_REPLAY_SESSION_SAMPLE_RATE",
  onError: "NEXT_PUBLIC_LANGFUSE_REPLAY_ON_ERROR_SAMPLE_RATE",
} as const;

async function loadInitOptions(env: {
  tracing?: string;
  session?: string;
  onError?: string;
}) {
  vi.resetModules();
  initMock.mockClear();
  for (const [key, name] of Object.entries(SAMPLE_RATE_ENV)) {
    const value = env[key as keyof typeof env];
    if (value === undefined) {
      vi.stubEnv(name, "");
      delete process.env[name];
    } else {
      vi.stubEnv(name, value);
    }
  }

  await import("@/instrumentation-client");

  expect(initMock).toHaveBeenCalledTimes(1);
  return initMock.mock.calls[0]![0];
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Sentry sample rates", () => {
  it("reads traces, session replays, and error replays from separate env vars", async () => {
    const options = await loadInitOptions({
      tracing: "0.1",
      session: "0",
      onError: "0.25",
    });

    expect(options).toMatchObject({
      tracesSampleRate: 0.1,
      replaysSessionSampleRate: 0,
      replaysOnErrorSampleRate: 0.25,
    });
  });
});
