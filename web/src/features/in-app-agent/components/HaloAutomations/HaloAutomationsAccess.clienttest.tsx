import { render, screen } from "@testing-library/react";
import { ConnectedHaloAutomationOverview } from "./components/HaloAutomationOverview/ConnectedHaloAutomationOverview";
import { ConnectedHaloAutomationDetail } from "./components/HaloAutomationDetail/ConnectedHaloAutomationDetail";

let canManage = false;
const automation = {
  id: "a1",
  isOwner: true,
  name: "Daily summary",
  deletedAt: null,
  pausedAt: null,
  triggers: ["0 9 * * *"],
  timeZone: "UTC",
  instruction: "Summarize traces",
  runs: [],
  runCount7d: 0,
  runCount30d: 0,
};

vi.mock("@/src/features/rbac/utils/checkProjectAccess", () => ({
  useHasProjectAccess: ({ scope }: { scope: string }) => {
    return scope === "haloAutomations:CUD" && canManage;
  },
}));
vi.mock("@/src/utils/api", () => ({
  api: {
    useUtils: () => ({
      inAppAgent: { automations: { invalidate: vi.fn() } },
    }),
    inAppAgent: {
      automations: {
        lifecycle: {
          useMutation: () => ({ isPending: false, reset: vi.fn() }),
        },
      },
    },
  },
}));
vi.mock("./hooks/useHaloAutomationList", () => ({
  useHaloAutomationList: () => ({ status: "success", data: [automation] }),
}));
vi.mock("./hooks/useHaloAutomationDetail", () => ({
  useHaloAutomationDetail: () => ({ data: automation }),
}));
vi.mock(
  "./components/HaloAutomationDialog/ConnectedHaloAutomationDialog",
  () => ({
    ConnectedHaloAutomationDialog: ({
      children,
    }: {
      children: (open: () => void) => React.ReactNode;
    }) => children(vi.fn()),
  }),
);
vi.mock(
  "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController",
  () => ({
    ConfirmationDialogController: ({
      children,
    }: {
      children: (props: { openDialog: () => void }) => React.ReactNode;
    }) => children({ openDialog: vi.fn() }),
  }),
);
vi.mock("./components/HaloRunHistory/ConnectedHaloRunHistory", () => ({
  ConnectedHaloRunHistory: () => <div>Run history</div>,
}));
vi.mock("@/src/components/TableCard/TableCard", () => ({
  TableCard: ({
    columns,
    data,
    actions,
    toolbarActions,
  }: {
    columns: { cell: (props: unknown) => React.ReactNode }[];
    data: { data: (typeof automation)[] };
    actions?: (row: typeof automation) => { title: string }[];
    toolbarActions: { label: string; hasAccess: boolean }[];
  }) => (
    <div>
      {toolbarActions.map((action) => (
        <button key={action.label} disabled={!action.hasAccess}>
          {action.label}
        </button>
      ))}
      {data.data.map((row) => (
        <div key={row.id}>
          {columns[0].cell({ row: { original: row } })}
          {actions?.(row).map((action) => (
            <button key={action.title}>{action.title}</button>
          ))}
        </div>
      ))}
    </div>
  ),
}));

describe("Halo automation access", () => {
  it.each([
    [false, true],
    [true, false],
    [true, true],
  ])(
    "gates controls with CUD access = %s and ownership = %s",
    (access, isOwner) => {
      canManage = access;
      automation.isOwner = isOwner;
      render(
        <>
          <ConnectedHaloAutomationOverview
            projectId="p1"
            overviewHref="/project/p1/settings/halo-automations"
          />
          <ConnectedHaloAutomationDetail projectId="p1" automationId="a1" />
        </>,
      );

      expect(
        screen.getByRole("link", { name: "Daily summary" }),
      ).toHaveAttribute(
        "href",
        "/project/p1/settings/halo-automations?automationId=a1",
      );
      expect(screen.getByText("Summarize traces")).toBeInTheDocument();
      expect(Boolean(screen.queryByText("Run history"))).toBe(isOwner);
      expect(
        screen.getByRole("button", { name: "Create Halo automation" }),
      ).toHaveProperty("disabled", !access);
      for (const name of ["Pause", "Cancel run", "Delete", "Edit automation"]) {
        expect(Boolean(screen.queryByRole("button", { name }))).toBe(
          access && isOwner,
        );
      }
      expect(screen.queryAllByRole("button", { name: "Run now" })).toHaveLength(
        access && isOwner ? 2 : 0,
      );
    },
  );
});
