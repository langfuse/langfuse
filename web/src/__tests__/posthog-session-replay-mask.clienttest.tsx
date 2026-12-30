// @vitest-environment jsdom

import type { PostHogConfig, CaptureResult } from "posthog-js";
import type { eventWithTime } from "posthog-js/dist/rrweb";
import type * as nextAuthReactModule from "next-auth/react";
import type * as nextRouterModule from "next/router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  QueryInput,
  useQueryInputController,
} from "@/src/components/design-system/fields/QueryInput/QueryInput";
import { SearchInput } from "@/src/components/design-system/fields/SearchInput/SearchInput";
import { LayerContainerProvider } from "@/src/context/LayerContext/LayerContext";
import { AgentTopPaths } from "@/src/features/agents/components/AgentTopPaths";
import { agentHref } from "@/src/features/agents/lib/agentLinks";
import { ComposerWithPreview } from "@/src/features/search-bar/components/ComposerWithPreview";
import { SearchComposer } from "@/src/features/search-bar/components/SearchComposer/SearchComposer";
import { SearchBarStoreProvider } from "@/src/features/search-bar/store/SearchBarStoreProvider";
import { createSearchBarStore } from "@/src/features/search-bar/store/searchBarStore";
import { MediaReferenceTag } from "@/src/components/ui/media/MediaReferenceTag";
import { classifyMediaValue } from "@/src/components/ui/media/mediaUtils";
import { ConnectedOAuthConsent } from "@/src/features/oauth/components/ConnectedOAuthConsent";

const { initMock, agentSentinel, sessionState } = vi.hoisted(() => ({
  initMock: vi.fn(),
  agentSentinel: "qx7f3c9a2e-replay-sentinel",
  sessionState: {
    value: { status: "unauthenticated", data: null } as {
      status: string;
      data: unknown;
    },
  },
}));
const mediaSentinel = "m4k8d2w7r1-replay-sentinel";

vi.mock("next-auth/react", async (importOriginal) => ({
  ...(await importOriginal<typeof nextAuthReactModule>()),
  useSession: () => sessionState.value,
}));

vi.mock("next/router", async (importOriginal) => ({
  ...(await importOriginal<typeof nextRouterModule>()),
  useRouter: () => ({ push: vi.fn(), query: {}, asPath: "/", pathname: "/" }),
}));

vi.mock("@sentry/nextjs", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getReplay: vi.fn(),
}));

vi.mock("posthog-js", () => ({
  default: {
    init: initMock,
    get_property: vi.fn(),
    register: vi.fn(),
  },
}));

vi.mock("posthog-js/react", () => ({
  PostHogProvider: vi.fn(),
  usePostHog: () => ({ capture: vi.fn() }),
}));

const inspection = {
  denied: false,
  hasMore: false,
  progress: null,
  more: vi.fn(),
  retry: vi.fn(),
  loading: false,
  failed: false,
  data: {
    inspectedTraceCount: 1,
    capped: false,
    paused: false,
    batches: 1,
    observationCount: 2,
    calls: [
      { from: agentSentinel, to: "recorded-planner", count: 1, examples: [] },
    ],
    skipped: { large: 0, incomplete: 0, bytes: 0, timeout: 0, request: 0 },
    skippedTraceCount: 0,
    traces: [
      {
        traceId: "trace-1",
        pairs: [],
        entries: [],
        paths: [
          {
            agents: [agentSentinel, "recorded-planner"],
            observationId: "obs-1",
            startTime: "2026-12-01T00:00:00.000Z",
          },
        ],
      },
    ],
  },
};

describe("PostHog session replay privacy", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllEnvs();
    initMock.mockReset();
    sessionState.value = { status: "unauthenticated", data: null };
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("blocks observed search values outside the masked input", async () => {
    function ControlledQueryInput() {
      const controller = useQueryInputController();
      return (
        <QueryInput
          label="Query"
          placeholder="Filter…"
          value=""
          tokens={[]}
          diagnostics={[]}
          onValueChange={vi.fn()}
          onCommit={vi.fn()}
          onRemoveToken={vi.fn()}
          areEquivalent={(left, right) => left === right}
          controller={controller}
          completions={{
            loading: false,
            autoHighlight: false,
            options: [
              {
                id: "private-option",
                label: "private-search-value",
                edit: {
                  next: "private-search-value",
                  caret: 20,
                  keepOpen: false,
                },
                onApplied: vi.fn(),
              },
            ],
          }}
        />
      );
    }
    render(
      <LayerContainerProvider name="popover" container={document.body}>
        <ControlledQueryInput />
      </LayerContainerProvider>,
    );
    fireEvent.focus(screen.getByRole("combobox", { name: "Query" }));

    expect(
      (await screen.findByText("private-search-value")).closest(
        ".ph-no-capture",
      ),
    ).not.toBeNull();
  });

  it("blocks draft and preview attributes outside the contenteditable", () => {
    const store = createSearchBarStore();
    store.getState().actions.setDraft("private-draft");
    store.getState().actions.setPreview("private-preview");
    const { rerender } = render(
      <SearchBarStoreProvider store={store} commit={vi.fn()}>
        <SearchComposer observed={undefined} />
      </SearchBarStoreProvider>,
    );
    expect(
      screen.getByTestId("search-bar-surface").closest(".ph-no-capture"),
    ).not.toBeNull();
    rerender(
      <SearchBarStoreProvider store={store} commit={vi.fn()}>
        <ComposerWithPreview observed={undefined} />
      </SearchBarStoreProvider>,
    );
    expect(
      screen.getByTestId("search-bar-preview").closest(".ph-no-capture"),
    ).not.toBeNull();
  });

  it("records regular UI text while masking input values", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test");
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_HOST", "https://eu.i.posthog.com");
    vi.stubEnv("NEXT_PUBLIC_LANGFUSE_CLOUD_REGION", "EU");

    await import("@/src/pages/_app");

    expect(initMock).toHaveBeenCalledTimes(1);
    const config = initMock.mock.calls[0]![1] as Partial<PostHogConfig>;
    expect(config.session_recording).toMatchObject({
      maskAllInputs: true,
      blockClass: "ph-no-capture",
    });
    expect(config.session_recording?.maskTextSelector).toBe(
      '[contenteditable="true"]',
    );
    expect(config.disable_session_recording).toBe(false);
  });

  it("redacts agent URL metadata before analytics and recorder export", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test");
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_HOST", "https://eu.i.posthog.com");
    vi.stubEnv("NEXT_PUBLIC_LANGFUSE_CLOUD_REGION", "EU");
    await import("@/src/pages/_app");
    const config = initMock.mock.calls[0]![1] as Partial<PostHogConfig>;
    const url =
      "https://cloud.langfuse.com/project/p/agents?agent=private-agent-recorder-sentinel";
    const request = config.session_recording?.maskCapturedNetworkRequestFn?.({
      name: url,
      duration: 1,
      entryType: "resource",
      startTime: 0,
      requestBody: "private-body",
      responseBody: "private-response",
    });
    expect(JSON.stringify(request)).not.toContain("private-");
    const beforeSend = config.before_send as (
      event: CaptureResult,
    ) => CaptureResult;
    const event = beforeSend({
      uuid: "00000000-0000-4000-8000-000000000001",
      event: "$pageview",
      properties: {
        $current_url: url,
        title: "private-agent-recorder-sentinel",
      },
    } as CaptureResult);
    expect(JSON.stringify(event)).not.toContain(
      "private-agent-recorder-sentinel",
    );
    expect(event.event).toBe("$pageview");
  });

  // Stronger than disabling the recorder: the HIPAA region runs no product
  // analytics at all, so there is no PostHog client to record with. The wider
  // region gate lives in posthog-product-analytics-region.clienttest.ts.
  it("initializes no PostHog client in the HIPAA cloud region", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test");
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_HOST", "https://us.i.posthog.com");
    vi.stubEnv("NEXT_PUBLIC_LANGFUSE_CLOUD_REGION", "HIPAA");

    await import("@/src/pages/_app");

    expect(initMock).not.toHaveBeenCalled();
  });

  it("disables session recording outside Langfuse Cloud", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test");
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_HOST", "https://eu.i.posthog.com");
    vi.stubEnv("NEXT_PUBLIC_LANGFUSE_CLOUD_REGION", "");

    await import("@/src/pages/_app");

    expect(initMock).toHaveBeenCalledTimes(1);
    const config = initMock.mock.calls[0]![1] as Partial<PostHogConfig>;
    expect(config.disable_session_recording).toBe(true);
  });

  it("keeps an agent identity out of the emitted replay", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test");
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_HOST", "https://eu.i.posthog.com");
    vi.stubEnv("NEXT_PUBLIC_LANGFUSE_CLOUD_REGION", "EU");
    const filter = `agentName;stringOptions;;any of;${agentSentinel}`;
    window.history.pushState(
      null,
      "",
      `/project/p/agents?agent=${encodeURIComponent(agentSentinel)}&filter=${encodeURIComponent(filter)}`,
    );
    cleanup();
    const range = {
      from: new Date("2026-12-01T00:00:00.000Z"),
      to: new Date("2026-12-08T00:00:00.000Z"),
    };
    render(
      <>
        <p>Public agents navigation</p>
        <SearchInput
          aria-label="Find an agent"
          placeholder="Find an agent"
          value={agentSentinel}
          onChange={vi.fn()}
          onSubmit={vi.fn()}
        />
        <AgentTopPaths
          inspection={inspection}
          projectId="project-a"
          range={range}
          hrefOf={(agent) => agentHref("project-a", agent, range)}
        >
          <p>Agent gallery</p>
        </AgentTopPaths>
      </>,
    );

    await screen.findByText("Top paths");
    await import("@/src/pages/_app");
    const config = initMock.mock.calls[0]![1] as Partial<PostHogConfig>;
    expect(window.location.href).toContain(agentSentinel);
    const { recorded, emitted } = await recordEmittedReplay(config);
    // The recorder sees the identity. The emitted payload is what leaves
    // after the page URL is masked and $snapshot_data is left unchanged.
    expect(JSON.stringify(recorded)).toContain(agentSentinel);
    const serialized = JSON.stringify(emitted);
    expect(serialized).not.toContain(agentSentinel);
    expect(serialized).toContain("Public agents navigation");
    expect(serialized).toContain("Top paths");
    expect(serialized).toContain("/project/[projectId]/agents/[agent]");
  });

  it("keeps an external media URI fallback out of the emitted replay", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test");
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_HOST", "https://eu.i.posthog.com");
    vi.stubEnv("NEXT_PUBLIC_LANGFUSE_CLOUD_REGION", "EU");
    const uri = `https://media.example.com/${mediaSentinel}.png?token=${mediaSentinel}`;
    const descriptor = classifyMediaValue(uri);
    expect(descriptor?.kind).toBe("url");
    cleanup();
    render(
      <>
        <p>Public trace output</p>
        <MediaReferenceTag descriptor={descriptor!} />
      </>,
    );

    await import("@/src/pages/_app");
    const config = initMock.mock.calls[0]![1] as Partial<PostHogConfig>;
    expect(screen.getByTitle(uri)).toHaveTextContent(uri);
    const { emitted } = await recordEmittedReplay(config);
    const serialized = JSON.stringify(emitted);
    expect(serialized).not.toContain(mediaSentinel);
    expect(serialized).toContain("Public trace output");
  });

  it("keeps the OAuth consent page's client, user and organization names out of the emitted replay", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test");
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_HOST", "https://eu.i.posthog.com");
    vi.stubEnv("NEXT_PUBLIC_LANGFUSE_CLOUD_REGION", "EU");
    // jsdom lacks what the open select's popover measures with.
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    if (!Element.prototype.scrollIntoView) {
      Element.prototype.scrollIntoView = () => {};
    }
    const sentinel = (what: string) => `${what}-o4u7h2-replay-sentinel`;
    sessionState.value = {
      status: "authenticated",
      data: {
        user: {
          email: `${sentinel("email")}@example.com`,
          organizations: [
            { id: "org-a", name: sentinel("org-a") },
            { id: "org-b", name: sentinel("org-b") },
          ],
        },
      },
    };
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            clientName: sentinel("client"),
            trust: "unverified",
            local: false,
            clientHost: `${sentinel("host")}.example`,
            redirectTarget: `${sentinel("redirect")}.example`,
            scopes: ["prompts:read"],
          }),
        ),
    );
    cleanup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ConnectedOAuthConsent uid="uid-1" />
      </QueryClientProvider>,
    );
    // Pick an organization, then open the list again: the closed select shows
    // the picked name and the open, portaled list shows every name.
    const picker = await screen.findByRole("combobox", {
      name: "Organization",
    });
    fireEvent.click(picker);
    fireEvent.click(await screen.findByText(sentinel("org-a")));
    fireEvent.click(picker);
    await screen.findByText(sentinel("org-b"));
    // Every sentinel is on the page, so its absence below means it is masked.
    for (const what of ["client", "host", "redirect", "email", "org-a"]) {
      expect(document.body.textContent).toContain(sentinel(what));
    }

    await import("@/src/pages/_app");
    const config = initMock.mock.calls[0]![1] as Partial<PostHogConfig>;
    const { recorded, emitted } = await recordEmittedReplay(config);
    expect(JSON.stringify(recorded)).toContain("Permissions");
    const serialized = JSON.stringify(emitted);
    expect(serialized).not.toContain("o4u7h2-replay-sentinel");
    expect(serialized).toContain("Permissions");
  });
});

/** Records the current DOM with the app's replay settings until the initial snapshot is captured. */
async function recordEmittedReplay(config: Partial<PostHogConfig>) {
  const { record, EventType } = await import("posthog-js/dist/rrweb");
  const recorded: eventWithTime[] = [];
  const stop = record({
    blockClass: config.session_recording?.blockClass,
    maskAllInputs: config.session_recording?.maskAllInputs,
    maskTextSelector: config.session_recording?.maskTextSelector ?? undefined,
    inlineStylesheet: false,
    emit: (event) => {
      recorded.push(event);
    },
  });
  try {
    await waitFor(() => {
      expect(
        recorded.some((event) => event.type === EventType.FullSnapshot),
      ).toBe(true);
      expect(recorded.some((event) => event.type === EventType.Meta)).toBe(
        true,
      );
    });
  } finally {
    stop?.();
  }
  return {
    recorded,
    emitted: emittedReplay(recorded, config, EventType.Meta),
  };
}

/** Replay ships recorded events as `$snapshot_data`. The page URL is masked first. */
function emittedReplay(
  events: eventWithTime[],
  config: Partial<PostHogConfig>,
  metaType: number,
): CaptureResult | null {
  const mask = config.session_recording?.maskCapturedNetworkRequestFn;
  const beforeSend = config.before_send;
  if (typeof beforeSend !== "function") {
    throw new TypeError("PostHog before_send must be a function");
  }
  const recorded: unknown[] = events.flatMap((event): unknown[] => {
    if (event.type !== metaType || !isMetaEvent(event)) return [event];
    const href = event.data.href;
    if (!href || !mask) return [event];
    const request = mask({
      name: href,
      duration: 0,
      entryType: "navigation",
      startTime: 0,
    });
    if (!request?.name) return [];
    return [{ ...event, data: { ...event.data, href: request.name } }];
  });
  return beforeSend({
    uuid: "00000000-0000-4000-8000-000000000002",
    event: "$snapshot",
    properties: {
      $current_url: window.location.href,
      $snapshot_data: recorded,
    },
  } as CaptureResult);
}

function isMetaEvent(
  event: eventWithTime,
): event is eventWithTime & { data: { href: string } } {
  return (
    typeof event.data === "object" &&
    event.data !== null &&
    "href" in event.data &&
    typeof event.data.href === "string"
  );
}
