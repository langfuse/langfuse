import {
  QueryClient,
  QueryClientProvider,
  useMutation,
} from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { Role } from "@langfuse/shared";
import { TRPCClientError } from "@trpc/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LayerProvider } from "@/src/context/LayerContext/LayerContext";
import { ConnectedCreateProjectMemberDialogController } from "@/src/features/rbac/components/ConnectedCreateProjectMemberDialogController";
import type { MemberInviteSurface } from "@/src/features/rbac/types/memberInviteAnalytics";
import type * as ApiModule from "@/src/utils/api";
import type { LockState } from "@/src/features/plan-locks/types";

const { invite, captureExceptionMock, trpcErrorToastMock, successToastMock } =
  vi.hoisted(() => ({
    invite: vi.fn(),
    captureExceptionMock: vi.fn(),
    trpcErrorToastMock: vi.fn(),
    successToastMock: vi.fn(),
  }));

vi.mock("@sentry/nextjs", () => ({
  captureException: captureExceptionMock,
  addBreadcrumb: vi.fn(),
}));

vi.mock("@/src/utils/trpcErrorToast", () => ({
  trpcErrorToast: trpcErrorToastMock,
}));

vi.mock("@/src/features/notifications/showSuccessToast", () => ({
  showSuccessToast: successToastMock,
}));

vi.mock("next-auth/react", () => ({
  useSession: () => ({
    data: { user: { organizations: [{ id: "org-1", name: "Acme" }] } },
  }),
}));

const { capture } = vi.hoisted(() => ({ capture: vi.fn() }));
vi.mock("@/src/features/posthog-analytics/usePostHogClientCapture", () => ({
  usePostHogClientCapture: () => capture,
}));

const { hasOrganizationAccess } = vi.hoisted(() => ({
  hasOrganizationAccess: vi.fn(() => true),
}));
vi.mock("@/src/features/rbac/utils/checkOrganizationAccess", () => ({
  useHasOrganizationAccess: hasOrganizationAccess,
}));

vi.mock("@/src/features/rbac/utils/checkProjectAccess", () => ({
  useHasProjectAccess: () => true,
}));

const { lockState, seatLockState, memberLimit, hasEntitlement } = vi.hoisted(
  () => ({
    lockState: { current: { kind: "open" } as LockState },
    seatLockState: { current: { kind: "open" } as LockState },
    memberLimit: { current: false as number | false },
    hasEntitlement: { current: true },
  }),
);

vi.mock("@/src/features/entitlements/hooks", () => ({
  useHasEntitlement: () => hasEntitlement.current,
  useEntitlementLimit: (limit: string) =>
    limit === "organization-member-count" ? memberLimit.current : false,
  usePlan: () => "cloud:hobby",
}));
vi.mock("@/src/features/plan-locks/hooks", () => ({
  useLock: (id: string) => {
    const state = id === "members" ? seatLockState.current : lockState.current;
    return {
      state,
      plan: state.kind === "plan" ? "cloud:hobby" : "oss",
      organizationId: state.kind === "plan" ? "org-1" : undefined,
    };
  },
}));

vi.mock("@/src/features/feature-flags/hooks/useIsFeatureEnabled", () => ({
  default: () => false,
}));

vi.mock("@/src/utils/api", async () => {
  const actual = await vi.importActual<typeof ApiModule>("@/src/utils/api");
  const count = (totalCount: () => number) => ({
    useQuery: () => ({ data: { totalCount: totalCount() } }),
  });

  return {
    ...actual,
    api: {
      useUtils: () => ({
        members: { invalidate: vi.fn() },
      }),
      members: {
        allFromOrg: count(() => 1),
        allInvitesFromOrg: count(() => 0),
        create: {
          useMutation: (options?: {
            onSuccess?: () => void;
            onError?: (error: unknown) => void;
          }) =>
            useMutation({
              mutationFn: (input: unknown) => invite(input),
              onSuccess: options?.onSuccess,
              onError: options?.onError,
            }),
        },
      },
    },
  };
});

// jsdom has no layout; the email field scrolls its input into view.
Element.prototype.scrollIntoView = vi.fn();

const trpcServerError = (opts: {
  code: string;
  httpStatus: number;
  message: string;
}) =>
  TRPCClientError.from({
    error: {
      code: -32600,
      message: opts.message,
      data: {
        code: opts.code,
        httpStatus: opts.httpStatus,
        path: "members.create",
      },
    },
  });

function renderInviteDialog(
  defaultOrgRole?: Role,
  surface: MemberInviteSurface = "members_settings",
) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: {
        retry: false,
        onError: (error) => {
          trpcErrorToastMock(error, "mutation.execute");
        },
      },
    },
  });

  render(
    <QueryClientProvider client={client}>
      <LayerProvider>
        <ConnectedCreateProjectMemberDialogController
          target={{
            orgId: "org-1",
            project: { id: "project-1", name: "Support assistant" },
          }}
          surface={surface}
          defaultOrgRole={defaultOrgRole}
        >
          {({ openInviteDialog }) => (
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={(event) => openInviteDialog(event.currentTarget)}
            >
              Add members
            </button>
          )}
        </ConnectedCreateProjectMemberDialogController>
      </LayerProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Add members" }));
  return screen.findByRole("dialog");
}

/** Types the addresses, each ended by a space so it becomes a chip. */
function addAddresses(...emails: string[]) {
  fireEvent.change(screen.getByRole("textbox", { name: "Email addresses" }), {
    target: { value: emails.map((email) => `${email} `).join("") },
  });
}

function sendInvites() {
  fireEvent.click(screen.getByRole("button", { name: "Send invites" }));
}

describe("member invite errors", () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    invite.mockReset();
    captureExceptionMock.mockClear();
    trpcErrorToastMock.mockClear();
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    warnSpy.mockRestore();
    cleanup();
  });

  it("returns focus to the invite trigger after dismissal", async () => {
    const dialog = await renderInviteDialog();
    fireEvent.keyDown(dialog, { key: "Escape" });

    await waitFor(() => {
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Add members" }),
      );
    });
  });

  it("does not toast or report an existing-member failure", async () => {
    invite.mockResolvedValue({
      invited: [],
      added: [],
      addedToProject: [],
      failed: [{ email: "ada@example.com", reason: "already_member" }],
    });
    await renderInviteDialog();
    addAddresses("ada@example.com");

    sendInvites();

    expect(await screen.findByText("(already a member)")).toBeInTheDocument();
    expect(trpcErrorToastMock).not.toHaveBeenCalled();
    expect(captureExceptionMock).not.toHaveBeenCalled();
  });

  it("does not toast or report a refused request", async () => {
    const message =
      "Forbidden, user does not have access to this resource or action";
    invite.mockRejectedValue(
      trpcServerError({ code: "FORBIDDEN", httpStatus: 403, message }),
    );
    await renderInviteDialog();
    addAddresses("ada@example.com");

    sendInvites();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(message);
    expect(trpcErrorToastMock).not.toHaveBeenCalled();
    expect(captureExceptionMock).not.toHaveBeenCalled();
  });

  it("shows and captures an internal error in an alert, without a toast", async () => {
    const message = "The members could not be invited.";
    invite.mockRejectedValue(
      trpcServerError({
        code: "INTERNAL_SERVER_ERROR",
        httpStatus: 500,
        message,
      }),
    );
    await renderInviteDialog();
    addAddresses("ada@example.com");

    sendInvites();

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(trpcErrorToastMock).not.toHaveBeenCalled();
    expect(captureExceptionMock).toHaveBeenCalledTimes(1);
    const [, options] = captureExceptionMock.mock.calls[0]!;
    expect(options.tags).toMatchObject({
      area: "trpc",
      "trpc.code": "INTERNAL_SERVER_ERROR",
      "trpc.path": "members.create",
    });
  });
});

describe("a retry after some addresses failed", () => {
  afterEach(() => {
    cleanup();
    invite.mockReset();
    successToastMock.mockClear();
  });

  it("retries only the failed addresses and skips the success toast in members settings", async () => {
    invite
      .mockResolvedValueOnce({
        invited: ["ada@example.com"],
        added: [],
        addedToProject: [],
        failed: [{ email: "bob@example.com", reason: "other" }],
      })
      .mockResolvedValueOnce({
        invited: ["bob@example.com"],
        added: [],
        addedToProject: [],
        failed: [],
      });
    await renderInviteDialog(undefined, "members_settings");
    addAddresses("ada@example.com", "bob@example.com");

    sendInvites();
    expect(
      await screen.findByText("1 invite sent. 1 wasn't sent."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(successToastMock).not.toHaveBeenCalled();
    expect(invite).toHaveBeenLastCalledWith(
      expect.objectContaining({ emails: ["bob@example.com"] }),
    );
  });

  it("counts the earlier send's invites in the toast when opened off members settings", async () => {
    invite
      .mockResolvedValueOnce({
        invited: ["ada@example.com"],
        added: [],
        addedToProject: [],
        failed: [{ email: "bob@example.com", reason: "other" }],
      })
      .mockResolvedValueOnce({
        invited: ["bob@example.com"],
        added: [],
        addedToProject: [],
        failed: [],
      });
    await renderInviteDialog(undefined, "comments");
    addAddresses("ada@example.com", "bob@example.com");

    sendInvites();
    expect(
      await screen.findByText("1 invite sent. 1 wasn't sent."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() =>
      expect(successToastMock).toHaveBeenCalledWith(
        expect.objectContaining({ title: "2 invites sent" }),
      ),
    );
    expect(invite).toHaveBeenLastCalledWith(
      expect.objectContaining({ emails: ["bob@example.com"] }),
    );
  });
});

describe("the role the dialog opens with", () => {
  afterEach(() => {
    cleanup();
    hasOrganizationAccess.mockReturnValue(true);
    invite.mockReset();
  });

  it("is the project role for someone who can only invite to the project", async () => {
    hasOrganizationAccess.mockReturnValue(false);
    invite.mockResolvedValue({
      invited: ["ada@example.com"],
      added: [],
      addedToProject: [],
      failed: [],
    });
    await renderInviteDialog("VIEWER");
    addAddresses("ada@example.com");

    sendInvites();

    await waitFor(() =>
      expect(invite).toHaveBeenCalledWith(
        expect.objectContaining({ orgRole: "NONE", projectRole: "VIEWER" }),
      ),
    );
  });
});

describe("project role lock", () => {
  afterEach(() => {
    lockState.current = { kind: "open" };
    hasEntitlement.current = true;
    hasOrganizationAccess.mockImplementation(() => true);
    cleanup();
  });

  it.each([
    {
      who: "people who manage the organization's members",
      orgAccess: true,
      shown: true,
    },
    {
      who: "nobody who manages only a project's members",
      orgAccess: false,
      shown: false,
    },
  ])("shows the locked project role to $who", async ({ orgAccess, shown }) => {
    lockState.current = {
      kind: "plan",
      liftingPlan: "cloud:team",
      via: "upgrade",
    };
    hasEntitlement.current = false;
    hasOrganizationAccess.mockImplementation(() => orgAccess);
    await renderInviteDialog();
    expect(
      screen.queryByRole("button", { name: "Set a project role" }) !== null,
    ).toBe(shown);
  });
});

describe("seat limit lock", () => {
  afterEach(() => {
    memberLimit.current = false;
    seatLockState.current = { kind: "open" };
    capture.mockClear();
    vi.restoreAllMocks();
    cleanup();
  });

  const seatLockEvents = () =>
    capture.mock.calls
      .filter(
        ([event, properties]) =>
          String(event).startsWith("plan_lock:") &&
          properties?.lockId === "members",
      )
      .map(([event]) => event);

  it("counts a full plan's seats line once, and its upgrade link as the lock's click", async () => {
    memberLimit.current = 1;
    seatLockState.current = {
      kind: "plan",
      liftingPlan: "cloud:core",
      via: "upgrade",
      limit: { used: 1, max: 1 },
    };
    vi.spyOn(window, "open").mockReturnValue(null);
    await renderInviteDialog();
    expect(seatLockEvents()).toEqual(["plan_lock:shown"]);
    fireEvent.click(screen.getByRole("button", { name: /^Upgrade/ }));
    expect(seatLockEvents()).toEqual([
      "plan_lock:shown",
      "plan_lock:action_clicked",
    ]);
  });
});
