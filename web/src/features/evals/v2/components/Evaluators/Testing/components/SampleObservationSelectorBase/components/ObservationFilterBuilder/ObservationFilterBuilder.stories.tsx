import {
  eventsEvalFilterColumns,
  type ColumnDefinition,
  type FilterState,
} from "@langfuse/shared";
import { useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import preview from "../../../../../../../../../../../.storybook/preview";
import { ObservationFilterBuilder } from "./ObservationFilterBuilder";

const columns: ColumnDefinition[] = eventsEvalFilterColumns.map((column) => {
  if (column.id !== "environment" || column.type !== "stringOptions") {
    return column;
  }
  return {
    ...column,
    options: [{ value: "production" }, { value: "sdk-experiment" }],
  };
});

const environmentFilter = {
  column: "environment",
  type: "stringOptions",
  operator: "any of",
  value: ["production"],
} satisfies FilterState[number];

const filterState = [
  {
    column: "isRootObservation",
    type: "boolean",
    operator: "=",
    value: true,
  },
  environmentFilter,
  {
    column: "type",
    type: "stringOptions",
    operator: "any of",
    value: ["GENERATION"],
  },
  {
    column: "parentObservationId",
    type: "null",
    operator: "is null",
    value: "",
  },
] satisfies FilterState;

const meta = preview.meta({ component: ObservationFilterBuilder });

const args = {
  columns,
  filterState,
  onChange: fn(),
  queryOnlyColumnIds: ["metadata"],
};

async function withVitestViewport<T>(
  width: number,
  height: number,
  run: () => Promise<T>,
): Promise<T> {
  const vitestPage =
    "__vitest_browser__" in globalThis
      ? (await import("vitest/browser")).page
      : null;
  const previous = { width: window.innerWidth, height: window.innerHeight };
  await vitestPage?.viewport(width, height);
  try {
    return await run();
  } finally {
    await vitestPage?.viewport(previous.width, previous.height);
  }
}

export const Wide = meta.story({
  args,
  render: (storyArgs) => (
    <div className="max-w-5xl">
      <ObservationFilterBuilder {...storyArgs} />
    </div>
  ),
});

export const Narrow = meta.story({
  name: "(Test) Narrow filter layout",
  args,
  render: (storyArgs) => (
    <div className="w-[560px]">
      <ObservationFilterBuilder {...storyArgs} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await withVitestViewport(1024, 768, async () => {
      const canvas = within(canvasElement);
      await waitFor(() => {
        expect(canvas.getAllByLabelText("Column")).toHaveLength(4);
      });
    });
  },
});

export const Compact = meta.story({
  name: "(Test) Compact filter layout",
  args,
  render: (storyArgs) => (
    <div className="w-[420px]">
      <ObservationFilterBuilder {...storyArgs} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => {
      expect(canvas.getAllByLabelText("Column")).toHaveLength(4);
    });
  },
});

const unavailableFilter = { ...environmentFilter, column: "unavailable" };

export const PreserveUnavailableFilters = meta.story({
  name: "(Test) Preserve unavailable filters when removing a query-only filter",
  args: {
    columns,
    filterState: [environmentFilter, unavailableFilter],
    onChange: fn(),
    queryOnlyColumnIds: ["environment"],
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByLabelText("Column")).toHaveTextContent(
      "Environment",
    );
    await userEvent.click(
      canvas.getByRole("button", { name: "Remove filter 1" }),
    );
    await expect(args.onChange).toHaveBeenCalledWith([unavailableFilter]);
  },
});

export const ExternalReplacement = meta.story({
  name: "(Test) Display externally replaced filters without emitting edits",
  args: { columns, filterState: [], onChange: fn(), queryOnlyColumnIds: [] },
  render: function Render(storyArgs) {
    const [filters, setFilters] = useState(storyArgs.filterState);
    return (
      <>
        <button type="button" onClick={() => setFilters([environmentFilter])}>
          Apply saved filters
        </button>
        <ObservationFilterBuilder {...storyArgs} filterState={filters} />
      </>
    );
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "Apply saved filters" }),
    );
    await expect(canvas.getByLabelText("Column")).toHaveTextContent(
      "Environment",
    );
    await expect(args.onChange).not.toHaveBeenCalled();
  },
});
