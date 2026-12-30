import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

import { ConnectedOAuthConsent } from "@/src/features/oauth/components/ConnectedOAuthConsent";
import {
  type ConsentDecision,
  type ConsentRequest,
} from "@/src/features/oauth/server/consent";

const { session, push, capture } = vi.hoisted(() => ({
  session: {
    organizations: [] as { id: string; name: string }[],
    canCreateOrganizations: true,
  },
  push: vi.fn(),
  capture: vi.fn(),
}));

vi.mock("posthog-js/react", () => ({ usePostHog: () => ({ capture }) }));

vi.mock("next-auth/react", () => ({
  useSession: () => ({
    status: "authenticated",
    data: {
      user: {
        email: "ada@example.com",
        organizations: session.organizations,
        canCreateOrganizations: session.canCreateOrganizations,
      },
    },
  }),
}));

vi.mock("next/router", () => ({ useRouter: () => ({ push }) }));

const ONE_ORG = [{ id: "org-1", name: "Acme" }];

const REQUEST: ConsentRequest = {
  clientName: "Claude Code",
  trust: "unverified",
  local: true,
  clientHost: "claude.ai",
  redirectTarget: "localhost:33218",
  scopes: ["prompts:read", "prompts:write", "traces:read"],
};

type Reply = { status: number; body: unknown };

/** answer stubs the consent API: the request details, then the decision. */
function answer({
  details = { status: 200, body: REQUEST },
  decision = { status: 200, body: { redirectTo: "/api/oauth/auth/resume" } },
}: { details?: Reply; decision?: Reply } = {}) {
  const decisions: ConsentDecision[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const step = String(input).endsWith("/decision") ? decision : details;
    if (init?.body) decisions.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify(step.body), { status: step.status });
  });
  return decisions;
}

function renderConsent() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ConnectedOAuthConsent uid="uid-1" />
    </QueryClientProvider>,
  );
}

const authorizeButton = () =>
  screen.findByRole("button", { name: /^Authorize / });

/** pickLevel picks a section's level the way a pointer does: the tabs select on mouse down. */
function pickLevel(tablist: HTMLElement, level: string) {
  fireEvent.mouseDown(within(tablist).getByRole("tab", { name: level }));
}

/** sortScopes ignores the order the page lists scopes in; what matters is which ones. */
const sortScopes = (decision: ConsentDecision) =>
  decision.approve
    ? { ...decision, scopes: decision.scopes.toSorted() }
    : decision;

beforeEach(() => {
  session.organizations = ONE_ORG;
  push.mockReset();
  capture.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("OAuth consent page", () => {
  const NOTICES = {
    langfuse: /is a Langfuse app/,
    local: /identifies itself as/,
    web: /has not verified/,
  };

  it.each([
    {
      who: "a verified client",
      view: { trust: "verified", local: false },
      notice: null,
    },
    {
      who: "a client on this device",
      view: { trust: "unverified", local: true },
      notice: "local",
    },
    {
      who: "Langfuse's own app on this device",
      view: { trust: "langfuse", local: true, clientHost: null },
      notice: "langfuse",
    },
    {
      who: "an unknown web client",
      view: { trust: "unverified", local: false },
      notice: "web",
    },
  ])("shows the trust notice that fits $who", async ({ view, notice }) => {
    answer({ details: { status: 200, body: { ...REQUEST, ...view } } });
    renderConsent();
    await authorizeButton();

    for (const [variant, text] of Object.entries(NOTICES)) {
      const shown = screen.queryByText(text);
      if (variant === notice) {
        // Untrusted names stay out of session replays.
        expect(shown).toHaveClass("ph-no-capture");
      } else {
        expect(shown).toBeNull();
      }
    }
    expect(screen.getByRole("heading", { level: 1 })).toHaveClass(
      "ph-no-capture",
    );
    expect(
      screen.getByText("ada@example.com").closest(".ph-no-capture"),
    ).not.toBeNull();
  });

  it("grants read access by default and then continues the sign-in", async () => {
    const decisions = answer();
    renderConsent();

    fireEvent.click(await authorizeButton());

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/api/oauth/auth/resume"),
    );
    expect(decisions.map(sortScopes)).toEqual([
      {
        approve: true,
        organizationId: "org-1",
        scopes: ["prompts:read", "traces:read"],
      },
    ]);
  });

  it("counts the consent as shown once and then approved, with no client names or scopes", async () => {
    answer();
    renderConsent();

    fireEvent.click(await authorizeButton());

    await waitFor(() => expect(push).toHaveBeenCalled());
    const funnel = {
      clientTrust: "unverified",
      requestedScopeCount: 3,
      organizationCount: 1,
    };
    expect(capture.mock.calls.map(([event, props]) => [event, props])).toEqual([
      ["oauth_consent:view", funnel],
      ["oauth_consent:approve", { ...funnel, grantedScopeCount: 2 }],
    ]);
    expect(JSON.stringify(capture.mock.calls)).not.toMatch(
      /Claude|claude\.ai|localhost|prompts:|traces:|org-1/,
    );
  });

  it("sets every section at once with the access picker, and still lets one section differ", async () => {
    const decisions = answer();
    renderConsent();
    await authorizeButton();

    const readWrite = screen.getByRole("button", { name: "Read and write" });
    fireEvent.click(readWrite);
    expect(readWrite).toHaveAttribute("aria-pressed", "true");
    pickLevel(
      screen.getByRole("tablist", { name: "Observability access" }),
      "None",
    );
    expect(readWrite).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(await authorizeButton());

    await waitFor(() => expect(decisions).toHaveLength(1));
    expect(decisions.map(sortScopes)).toEqual([
      {
        approve: true,
        organizationId: "org-1",
        scopes: ["prompts:read", "prompts:write"],
      },
    ]);
  });

  it("answers once when the user clicks Authorize twice", async () => {
    const decisions = answer();
    renderConsent();
    const authorize = await authorizeButton();

    fireEvent.click(authorize);
    fireEvent.click(authorize);

    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(decisions).toHaveLength(1);
  });

  it("sends exactly the scopes the user picks per section", async () => {
    const decisions = answer();
    renderConsent();
    await authorizeButton();

    pickLevel(
      screen.getByRole("tablist", { name: "Prompt management access" }),
      "Write",
    );
    pickLevel(
      screen.getByRole("tablist", { name: "Observability access" }),
      "None",
    );
    fireEvent.click(await authorizeButton());

    await waitFor(() => expect(decisions).toHaveLength(1));
    expect(decisions.map(sortScopes)).toEqual([
      {
        approve: true,
        organizationId: "org-1",
        scopes: ["prompts:read", "prompts:write"],
      },
    ]);
  });

  it("states gateway access instead of offering levels for it", async () => {
    const decisions = answer({
      details: {
        status: 200,
        body: { ...REQUEST, trust: "langfuse", scopes: ["gateway:invoke"] },
      },
    });
    renderConsent();
    const authorize = await authorizeButton();

    expect(
      screen.getByText("Use models through the AI gateway"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("tablist")).toBeNull();
    fireEvent.click(authorize);

    await waitFor(() => expect(decisions).toHaveLength(1));
    expect(decisions).toEqual([
      { approve: true, organizationId: "org-1", scopes: ["gateway:invoke"] },
    ]);
  });

  it("asks a user in several organizations to pick one before authorizing", async () => {
    session.organizations = [...ONE_ORG, { id: "org-2", name: "Globex" }];
    answer();

    renderConsent();

    expect(await authorizeButton()).toBeDisabled();
    expect(
      screen.getByText("Select an organization to continue"),
    ).toBeInTheDocument();
  });

  it("names a user's only organization instead of offering a picker", async () => {
    answer();
    renderConsent();
    await authorizeButton();

    expect(
      within(screen.getByRole("group", { name: "Organization" })).getByText(
        "Acme",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("points a user without an organization to creating one", async () => {
    session.organizations = [];
    answer();
    renderConsent();

    expect(await authorizeButton()).toBeDisabled();
    expect(
      screen.getByRole("link", { name: "Create an organization" }),
    ).toHaveAttribute("href", "/setup");
  });

  it("blocks authorizing when the user grants nothing", async () => {
    answer();
    renderConsent();
    const authorize = await authorizeButton();
    expect(authorize).toBeEnabled();

    for (const tablist of screen.getAllByRole("tablist", { name: /access$/ })) {
      pickLevel(tablist, "None");
    }

    expect(authorize).toBeDisabled();
    expect(
      screen.getByText("Grant at least one permission"),
    ).toBeInTheDocument();
  });

  it("explains an expired request", async () => {
    answer({ details: { status: 410, body: { error: "expired" } } });

    renderConsent();

    expect(await screen.findByText("Request expired")).toBeInTheDocument();
  });

  it("explains a refused decision and stays on the page", async () => {
    answer({ decision: { status: 403, body: { error: "forbidden" } } });
    renderConsent();

    fireEvent.click(await authorizeButton());

    expect(
      await screen.findByText(
        "You do not have access to that. Pick another organization.",
      ),
    ).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });
});
