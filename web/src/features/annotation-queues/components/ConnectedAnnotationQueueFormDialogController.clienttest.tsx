import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { vi } from "vitest";
import { ConnectedAnnotationQueueFormDialogController } from "./ConnectedAnnotationQueueFormDialogController";
import { type ReactNode } from "react";

const { create, update, assign, notify, draft } = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  assign: vi.fn(),
  notify: vi.fn(),
  draft: {
    name: "Initial name",
    description: "Initial description",
    scoreConfigIds: ["first-config"],
    newAssignmentUserIds: ["reviewer"],
    sessionViewId: "first-view",
  },
}));

// The invite controller needs the router; this test is about its host.
vi.mock(
  "@/src/features/rbac/components/ConnectedCreateProjectMemberDialogController",
  () => ({
    ConnectedCreateProjectMemberDialogController: ({
      children,
    }: {
      children: (control: { hasAccess: boolean }) => unknown;
    }) => children({ hasAccess: false }),
  }),
);
vi.mock("@/src/features/rbac/utils/checkProjectAccess", () => ({
  useHasProjectAccess: () => true,
}));
vi.mock("../hooks/useQueueUserAssignments", () => ({
  useQueueUserAssignments: () => ({}),
}));
vi.mock("./ConnectedAnnotationQueueSessionViewSettings", () => ({
  ConnectedAnnotationQueueSessionViewSettings: ({
    children,
  }: {
    children: (settings: null) => ReactNode;
  }) => children(null),
}));
vi.mock("@/src/features/notifications/showErrorToast", () => ({
  showErrorToast: notify,
}));
vi.mock("@/src/features/posthog-analytics/usePostHogClientCapture", () => ({
  usePostHogClientCapture: () => vi.fn(),
}));
vi.mock("./AnnotationQueueFormDialogContent", () => ({
  AnnotationQueueFormDialogContent: ({
    onSubmit,
    isSubmitting,
  }: {
    onSubmit: (data: typeof draft) => void;
    isSubmitting: boolean;
  }) => (
    <button disabled={isSubmitting} onClick={() => onSubmit({ ...draft })}>
      Save
    </button>
  ),
}));
vi.mock("@/src/utils/api", () => ({
  api: {
    useUtils: () => ({
      annotationQueues: { invalidate: vi.fn() },
      annotationQueueAssignments: { invalidate: vi.fn() },
    }),
    annotationQueues: {
      byId: { useQuery: () => ({ data: undefined }) },
      allNamesAndIds: { useQuery: () => ({ data: [] }) },
      create: { useMutation: () => ({ mutateAsync: create }) },
      update: { useMutation: () => ({ mutateAsync: update }) },
    },
    annotationQueueItems: {
      itemsByQueueId: { useQuery: () => ({ data: { totalItems: 0 } }) },
    },
    annotationQueueAssignments: {
      createMany: { useMutation: () => ({ mutateAsync: assign }) },
    },
    scoreConfigs: { all: { useQuery: () => ({ data: { configs: [] } }) } },
  },
}));

it("saves edited queue fields when retrying a failed assignment without duplicating the queue", async () => {
  create.mockResolvedValue({ id: "created-queue" });
  update.mockResolvedValue(undefined);
  assign
    .mockRejectedValueOnce(new Error("Assignment unavailable"))
    .mockResolvedValue(undefined);
  const onSuccess = vi.fn();
  render(
    <ConnectedAnnotationQueueFormDialogController
      projectId="project"
      mode="create"
      onSuccess={onSuccess}
    >
      {({ openDialog }) => <button onClick={openDialog}>Open</button>}
    </ConnectedAnnotationQueueFormDialogController>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled(),
  );
  Object.assign(draft, {
    name: "Edited name",
    description: "Edited description",
    scoreConfigIds: ["second-config"],
    sessionViewId: "second-view",
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(onSuccess).toHaveBeenCalledWith("created-queue"));
  expect(create).toHaveBeenCalledTimes(1);
  expect(update).toHaveBeenCalledWith({
    projectId: "project",
    queueId: "created-queue",
    name: "Edited name",
    description: "Edited description",
    scoreConfigIds: ["second-config"],
    sessionViewId: "second-view",
  });
  expect(assign).toHaveBeenCalledTimes(2);
});
