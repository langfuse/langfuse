import { useState, type ComponentProps } from "react";
import { expect, fn, userEvent } from "storybook/test";
import preview from "../../../../.storybook/preview";
import { PatcherCanvas, type PatcherCanvasNode } from "./PatcherCanvas";

const modules: PatcherCanvasNode[] = [
  {
    id: "metrics",
    title: "Agent metrics",
    category: "request",
    detail: "observations · runs, cost",
    status: "6 rows · 24 ms",
    error: false,
    inputs: [{ port: "filters", label: "Filters", type: "filters" }],
    output: "rows",
    position: { x: 32, y: 32 },
  },
  {
    id: "average",
    title: "Cost per run",
    category: "transform",
    detail: "cost / max(runs, 1)",
    status: "6 rows",
    error: false,
    inputs: [{ port: "input", label: "Rows", type: "rows" }],
    output: "rows",
    position: { x: 352, y: 32 },
  },
  {
    id: "block:summary",
    title: "Summary",
    category: "widget",
    detail: "Text with result bindings",
    status: "Not connected",
    error: false,
    inputs: [{ port: "input", label: "Rows", type: "rows" }],
    output: null,
    position: { x: 672, y: 32 },
  },
  {
    id: "block:scope",
    title: "Scope",
    category: "filter",
    detail: "Environment and user",
    status: "2 active filters",
    error: false,
    inputs: [],
    output: "filters",
    position: { x: 32, y: 256 },
  },
];

function ControlledCanvas(args: ComponentProps<typeof PatcherCanvas>) {
  const [connections, setConnections] = useState(args.connections);
  const [positions, setPositions] = useState(args.positions);
  return (
    <PatcherCanvas
      {...args}
      connections={connections}
      positions={positions}
      onPositionsChange={(next) => {
        setPositions(next);
        args.onPositionsChange(next);
      }}
      onConnect={(next) => {
        setConnections((current) => [
          ...current.filter(
            (item) =>
              item.targetId !== next.targetId || item.port !== next.port,
          ),
          next,
        ]);
        args.onConnect(next);
      }}
      onDisconnect={(cable) => {
        setConnections((current) =>
          current.filter(
            (item) =>
              item.targetId !== cable.targetId || item.port !== cable.port,
          ),
        );
        args.onDisconnect(cable);
      }}
    />
  );
}

const meta = preview.meta({
  component: PatcherCanvas,
  render: ControlledCanvas,
  args: {
    nodes: modules,
    connections: [{ sourceId: "metrics", targetId: "average", port: "input" }],
    positions: {},
    onPositionsChange: fn(),
    onConnect: fn(),
    onDisconnect: fn(),
    onEdit: fn(),
    connectionError: (cable) => {
      const source = modules.find((node) => node.id === cable.sourceId);
      const target = modules.find((node) => node.id === cable.targetId);
      const input = target?.inputs.find((port) => port.port === cable.port);
      return source?.output === input?.type
        ? undefined
        : "Filters outputs connect to filters inputs; rows outputs connect to rows inputs.";
    },
  } satisfies ComponentProps<typeof PatcherCanvas>,
});

export const Default = meta.story({});

export const Empty = meta.story({
  args: { nodes: [], connections: [] },
});

export const FilterCable = meta.story({
  args: {
    connections: [
      { sourceId: "block:scope", targetId: "metrics", port: "filters" },
      { sourceId: "metrics", targetId: "average", port: "input" },
      { sourceId: "average", targetId: "block:summary", port: "input" },
    ],
  },
});

export const ConnectAndDisconnect = meta.story({
  name: "(Test) Connect and disconnect",
  play: async ({ canvas }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Output rows from Cost per run" }),
    );
    await userEvent.click(
      canvas.getByRole("button", { name: "Input rows for Summary" }),
    );
    const cable = canvas.getByRole("button", {
      name: "Select cable from Cost per run to Summary, input",
    });
    await expect(cable).toBeVisible();
    await userEvent.click(cable);
    await userEvent.click(canvas.getByRole("button", { name: "Disconnect" }));
    await expect(
      canvas.queryByRole("button", {
        name: "Select cable from Cost per run to Summary, input",
      }),
    ).not.toBeInTheDocument();
  },
});

export const IncompatibleSockets = meta.story({
  name: "(Test) Reject incompatible sockets",
  play: async ({ canvas }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Output filters from Scope" }),
    );
    await userEvent.click(
      canvas.getByRole("button", { name: "Input rows for Summary" }),
    );
    await expect(canvas.getByRole("status")).toHaveTextContent(
      "Filters outputs connect to filters inputs",
    );
    await expect(
      canvas.queryByRole("button", {
        name: "Select cable from Scope to Summary, input",
      }),
    ).not.toBeInTheDocument();
  },
});
