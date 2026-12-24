import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

import { ConnectedOAuthConsent } from "@/src/features/oauth/components/ConnectedOAuthConsent";
import { describeScope, GATEWAY_SCOPE } from "@/src/features/oauth/scopes";
import { type ConsentRequest } from "@/src/features/oauth/server/consent";

const { session, push } = vi.hoisted(() => ({
  session: {
    organizations: [] as { id: string; name: string }[],
  },
  push: vi.fn(),
}));

vi.mock("next-auth/react", () => ({
  useSession: () => ({
    status: "authenticated",
    data: {
      user: {
        email: "ada@example.com",
        organizations: session.organizations,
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

/** answer stubs the consent API: the request details, then the decision. */
function answer({
  details = { status: 200, body: REQUEST as unknown },
  decision = {
    status: 200,
    body: { redirectTo: "/api/oauth/auth/resume" } as unknown,
  },
} = {}) {
  const decisions: unknown[] = [];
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

/** sortScopes ignores the order the page lists scopes in; what matters is which ones. */
const sortScopes = (decision: unknown) => {
  const { scopes, ...rest } = decision as { scopes: string[] };
  return { ...rest, scopes: [...scopes].sort() };
};

beforeEach(() => {
  session.organizations = ONE_ORG;
  push.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("OAuth consent page", () => {
  it.each([
    {
      who: "a verified client",
      view: {
        clientName: "Claude",
        trust: "verified",
        local: false,
        clientHost: "claude.ai",
      },
      says: "Continue only if you started this sign-in from Claude.",
      badge: "Verified",
    },
    {
      who: "a client on this device",
      view: { trust: "unverified", local: true },
      says: "This app identifies itself as Claude Code. Continue only if you started this sign-in from Claude Code.",
      badge: "Unverified",
    },
    {
      who: "Langfuse's own app on this device",
      view: {
        clientName: "Langfuse AI gateway",
        trust: "langfuse",
        local: true,
        clientHost: null,
      },
      says: "Langfuse AI gateway is a Langfuse app running on this device. Continue only if you started this sign-in yourself.",
      badge: "Langfuse app",
    },
    {
      who: "an unknown web client",
      view: {
        clientName: "Some tool",
        trust: "unverified",
        local: false,
        clientHost: "tool.example",
      },
      says: "Langfuse has not verified Some tool (published by tool.example). Continue only if you trust it and started this sign-in from it.",
      badge: "Unverified",
    },
  ])("tells the user who is asking for $who", async ({ view, says, badge }) => {
    answer({ details: { status: 200, body: { ...REQUEST, ...view } } });
    renderConsent();

    const warning = await screen.findByText(
      (_, element) => element?.tagName === "P" && element.textContent === says,
    );
    expect(warning).toHaveClass("ph-no-capture");
    expect(screen.getByText(badge)).toBeInTheDocument();
    // Untrusted names and the user's email stay out of session replays.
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

  it("sends exactly the scopes the user picks", async () => {
    const decisions = answer();
    renderConsent();
    await authorizeButton();
    fireEvent.click(screen.getByRole("radio", { name: "Read and write" }));
    fireEvent.click(screen.getByRole("button", { name: "Expand all" }));
    fireEvent.click(
      within(
        screen.getByRole("radiogroup", { name: "Traces and sessions access" }),
      ).getByRole("radio", { name: "None" }),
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

  it("states the gateway's single permission instead of offering levels for it", async () => {
    const decisions = answer({
      details: {
        status: 200,
        body: {
          ...REQUEST,
          clientName: "Langfuse AI gateway",
          trust: "langfuse",
          clientHost: null,
          scopes: [GATEWAY_SCOPE],
        },
      },
    });
    renderConsent();
    const authorize = await authorizeButton();

    expect(screen.getByText(describeScope(GATEWAY_SCOPE))).toBeVisible();
    expect(screen.queryByRole("radio")).toBeNull();
    fireEvent.click(authorize);

    await waitFor(() => expect(decisions).toHaveLength(1));
    expect(decisions).toEqual([
      { approve: true, organizationId: "org-1", scopes: [GATEWAY_SCOPE] },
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

  it("blocks authorizing when the user grants nothing", async () => {
    answer();
    renderConsent();
    const authorize = await authorizeButton();
    expect(authorize).toBeEnabled();

    for (const group of screen.getAllByRole("radiogroup", {
      name: /access$/,
    })) {
      const none = within(group).queryByRole("radio", { name: "None" });
      if (none) fireEvent.click(none);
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
