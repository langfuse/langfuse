import { type ReactNode } from "react";
import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { ConnectedAnnotationQueueSessionViewSettings } from "./ConnectedAnnotationQueueSessionViewSettings";

const mocks = vi.hoisted(() => ({
  isV4: true,
  query: vi.fn(),
  dialog: vi.fn(),
}));

vi.mock("@/src/features/events/hooks/useReadPath", () => ({
  useReadPath: () => ({ isV4: mocks.isV4 }),
}));
vi.mock("@/src/features/feature-flags/hooks/useIsFeatureEnabled", () => ({
  default: () => false,
}));
vi.mock("@/src/features/rbac/utils/checkProjectAccess", () => ({
  useHasProjectAccess: () => true,
}));
vi.mock("@/src/utils/api", () => ({
  api: { sessionViews: { list: { useQuery: mocks.query } } },
}));
vi.mock("./ConnectedAnnotationQueueSessionViewDialogController", () => ({
  ConnectedAnnotationQueueSessionViewDialogController: ({
    children,
  }: {
    children: (controls: { openDialogFrom: () => void }) => ReactNode;
  }) => {
    mocks.dialog();
    return children({ openDialogFrom: vi.fn() });
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isV4 = true;
  mocks.query.mockReturnValue({ data: [], isPending: false, isError: false });
});

it("hides settings and disables fetching on the v3 read path", () => {
  mocks.isV4 = false;
  renderSettings();
  expect(screen.getByText("Settings unavailable")).toBeVisible();
  expect(mocks.query).toHaveBeenCalledWith(
    { projectId: "project" },
    { enabled: false },
  );
  expect(mocks.dialog).not.toHaveBeenCalled();
});

it("shows settings on the v4 read path even with a stored timeline opt-out", () => {
  renderSettings();
  expect(screen.getByText("Settings available")).toBeVisible();
  expect(mocks.query).toHaveBeenCalledWith(
    { projectId: "project" },
    { enabled: true },
  );
  expect(mocks.dialog).toHaveBeenCalled();
});

function renderSettings() {
  return render(
    <ConnectedAnnotationQueueSessionViewSettings
      projectId="project"
      value={null}
      onChange={vi.fn()}
      disabled={false}
    >
      {(settings) => (
        <span>{settings ? "Settings available" : "Settings unavailable"}</span>
      )}
    </ConnectedAnnotationQueueSessionViewSettings>,
  );
}
