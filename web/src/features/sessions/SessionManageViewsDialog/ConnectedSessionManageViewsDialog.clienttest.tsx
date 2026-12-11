import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { TableViewPresetTableName } from "@langfuse/shared";
import { type ComponentProps } from "react";
import { type SessionManageViewsDialog } from "./SessionManageViewsDialog";
import { ConnectedSessionManageViewsDialog } from "./ConnectedSessionManageViewsDialog";

const mocks = vi.hoisted(() => ({
  canRead: true,
  enabled: false,
  input: undefined as unknown,
  data: [] as unknown[],
  error: undefined as string | undefined,
}));

vi.mock("@/src/features/rbac/utils/checkProjectAccess", () => ({
  useHasProjectAccess: ({ scope }: { scope: string }) =>
    scope === "TableViewPresets:read" && mocks.canRead,
}));
vi.mock("@/src/utils/api", () => ({
  api: {
    sessionViews: {
      list: { useQuery: () => ({ data: [], isLoading: false }) },
    },
    TableViewPresets: {
      getByTableName: {
        useQuery: (input: unknown, options: { enabled: boolean }) => {
          mocks.input = input;
          mocks.enabled = options.enabled;
          return {
            data: mocks.data,
            isLoading: false,
            error: mocks.error ? { message: mocks.error } : undefined,
          };
        },
      },
    },
  },
}));
vi.mock("./SessionManageViewsDialog", () => ({
  SessionManageViewsDialog: ({
    legacy,
  }: ComponentProps<typeof SessionManageViewsDialog>) =>
    legacy ? (
      <div>
        {legacy.error && <p role="alert">{legacy.error}</p>}
        {legacy.views.map((view) => (
          <button key={view.id} onClick={() => legacy.onApply(view.id)}>
            {view.name}
          </button>
        ))}
      </div>
    ) : null,
}));

const filters = [
  { column: "name", type: "string", operator: "=", value: "checkout" },
];
const preset = {
  id: "legacy",
  name: "Old view",
  tableName: TableViewPresetTableName.SessionDetail,
  filters,
  searchQuery: null,
};

beforeEach(() => {
  mocks.canRead = true;
  mocks.enabled = false;
  mocks.data = [preset];
  mocks.error = undefined;
});

function setup() {
  const onApplyLegacyFilters = vi.fn();
  render(
    <ConnectedSessionManageViewsDialog
      projectId="project"
      pinnedViewIds={[]}
      onReorder={vi.fn()}
      onPin={vi.fn()}
      onUnpin={vi.fn()}
      onEditView={vi.fn()}
      onDeleteView={vi.fn()}
      error={undefined}
      onApplyLegacyFilters={onApplyLegacyFilters}
    />,
  );
  return onApplyLegacyFilters;
}

it("loads session detail presets and applies compatible filters", () => {
  const apply = setup();
  expect(mocks.enabled).toBe(true);
  expect(mocks.input).toEqual({
    projectId: "project",
    tableName: TableViewPresetTableName.SessionDetail,
  });
  fireEvent.click(screen.getByRole("button", { name: "Old view" }));
  expect(apply).toHaveBeenCalledWith(filters);
});

it("hides legacy presets and disables their query without read access", () => {
  mocks.canRead = false;
  const apply = setup();
  expect(mocks.enabled).toBe(false);
  expect(screen.queryByRole("button", { name: "Old view" })).toBeNull();
  expect(apply).not.toHaveBeenCalled();
});

it("rejects unsupported filters and keeps the picker usable", () => {
  mocks.data = [
    {
      ...preset,
      filters: [
        { column: "notAColumn", type: "boolean", operator: "=", value: true },
      ],
    },
    { ...preset, id: "valid", name: "Valid view" },
  ];
  const apply = setup();
  fireEvent.click(screen.getByRole("button", { name: "Old view" }));
  expect(screen.getByRole("alert").textContent).toContain("cannot be applied");
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Valid view" }));
  expect(apply).toHaveBeenCalledWith(filters);
});

it("applies legacy-only filters", () => {
  const legacyFilters = [
    { column: "hasInput", type: "boolean", operator: "=", value: true },
    {
      column: "positionInTrace",
      type: "positionInTrace",
      operator: "=",
      key: "first",
    },
  ];
  mocks.data = [{ ...preset, filters: legacyFilters }];
  const apply = setup();
  fireEvent.click(screen.getByRole("button", { name: "Old view" }));
  expect(apply).toHaveBeenCalledWith(legacyFilters);
});

it("rejects legacy search instead of dropping it", () => {
  mocks.data = [{ ...preset, searchQuery: "term" }];
  const apply = setup();
  fireEvent.click(screen.getByRole("button", { name: "Old view" }));
  expect(screen.getByRole("alert").textContent).toContain("search");
  expect(apply).not.toHaveBeenCalled();
});

it("shows a legacy list error", () => {
  mocks.data = [];
  mocks.error = "Unable to load legacy views";
  setup();
  expect(screen.getByRole("alert").textContent).toBe(mocks.error);
});
