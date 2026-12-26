import { act, fireEvent, render, screen } from "@testing-library/react";
import { type Role } from "@langfuse/shared/src/db";

const { projectApiKeys, mockSession, createProjectKey } = vi.hoisted(() => ({
  projectApiKeys: [
    {
      id: "key-1",
      createdAt: new Date("2026-01-02T03:04:05.000Z"),
      expiresAt: null,
      lastUsedAt: null,
      note: "Production key",
      publicKey: "pk-lf-1234",
      displaySecretKey: "sk-lf-...5678",
      createdByUser: null,
      createdByApiKey: null,
    },
  ],
  mockSession: { data: null as unknown },
  createProjectKey: vi.fn(),
}));

vi.mock("next-auth/react", () => ({
  useSession: () => mockSession,
}));

vi.mock("@/src/utils/api", () => {
  const noopMutation = () => ({
    mutate: vi.fn(),
    mutateAsync: vi.fn(),
    isPending: false,
  });
  return {
    api: {
      projectApiKeys: {
        byProjectId: {
          useQuery: (
            _input: unknown,
            options?: { enabled?: boolean },
          ): { data?: typeof projectApiKeys } =>
            options?.enabled ? { data: projectApiKeys } : {},
        },
        // isPending stays false, as it does until React hears about the mutation
        create: {
          useMutation: () => ({
            mutate: vi.fn(),
            mutateAsync: createProjectKey,
            isPending: false,
          }),
        },
        updateName: { useMutation: noopMutation },
        delete: { useMutation: noopMutation },
      },
      organizationApiKeys: {
        byOrganizationId: { useQuery: () => ({}) },
        create: { useMutation: noopMutation },
        updateName: { useMutation: noopMutation },
        delete: { useMutation: noopMutation },
      },
      useUtils: () => ({
        projectApiKeys: { invalidate: vi.fn() },
        organizationApiKeys: { invalidate: vi.fn() },
      }),
    },
    reportNonTrpcError: vi.fn(),
  };
});

vi.mock("@/src/features/public-api/hooks/useLangfuseEnvCode", () => ({
  useLangfuseEnvCode: (projectId: string) =>
    `LANGFUSE_PUBLIC_KEY="${projectId}"`,
  useLangfuseBaseUrl: () => "http://localhost:3000",
}));

vi.mock("@/src/features/posthog-analytics/usePostHogClientCapture", () => ({
  usePostHogClientCapture: () => vi.fn(),
}));

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { ClipboardProvider } from "@/src/context/ClipboardContext/ClipboardProvider";

import { ApiKeyList } from "./ApiKeyList";

const PROJECT_ID = "project-1";

function renderAsProjectRole(role: Role) {
  mockSession.data = createSession({
    organizations: [{ id: "org-1", role, projects: [{ id: PROJECT_ID }] }],
  });

  return render(<ApiKeyList entityId={PROJECT_ID} scope="project" />, {
    wrapper: ClipboardProvider,
  });
}

describe("ApiKeyList project access gating", () => {
  it("lists keys read-only for a MEMBER, who holds apiKeys:read but not apiKeys:CUD", () => {
    renderAsProjectRole("MEMBER");

    expect(screen.queryByText("Access denied")).not.toBeInTheDocument();
    expect(screen.getByTitle("pk-lf-1234")).toBeInTheDocument();
    expect(screen.getByText("sk-lf-...5678")).toBeInTheDocument();
    // Write controls stay behind apiKeys:CUD: no create button, and the note
    // renders as plain text instead of the click-to-edit affordance.
    expect(
      screen.queryByRole("button", { name: /create new api keys/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Production key")).toBeInTheDocument();
    expect(screen.queryByText("Click to add note")).not.toBeInTheDocument();
  });

  it("shows write controls for an ADMIN, who holds apiKeys:CUD", () => {
    renderAsProjectRole("ADMIN");

    expect(screen.queryByText("Access denied")).not.toBeInTheDocument();
    expect(screen.getByTitle("pk-lf-1234")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /create new api keys/i }),
    ).toBeInTheDocument();
  });

  it("starts one create when Enter is pressed twice before the dialog re-renders", async () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    try {
      let failFirstCreate: (error: Error) => void = () => {};
      createProjectKey.mockReturnValueOnce(
        new Promise((_resolve, reject) => {
          failFirstCreate = reject;
        }),
      );
      renderAsProjectRole("ADMIN");

      fireEvent.click(
        screen.getByRole("button", { name: /create new api keys/i }),
      );
      const name = screen.getByLabelText("Name");
      fireEvent.change(name, { target: { value: "prod" } });
      fireEvent.keyDown(name, { key: "Enter" });
      fireEvent.keyDown(name, { key: "Enter" });

      expect(createProjectKey).toHaveBeenCalledTimes(1);

      // Once the first create fails, Enter can retry
      createProjectKey.mockReturnValueOnce(new Promise(() => {}));
      await act(async () => failFirstCreate(new Error("network")));
      fireEvent.keyDown(name, { key: "Enter" });

      expect(createProjectKey).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("uses the project id as the public key in the .env example", () => {
    renderAsProjectRole("MEMBER");

    expect(
      screen.getByText(`LANGFUSE_PUBLIC_KEY="${PROJECT_ID}"`),
    ).toBeInTheDocument();
  });

  it("denies access to a VIEWER, who holds neither api key scope", () => {
    renderAsProjectRole("VIEWER");

    expect(screen.getByText("Access denied")).toBeInTheDocument();
    expect(screen.queryByTitle("pk-lf-1234")).not.toBeInTheDocument();
  });
});
