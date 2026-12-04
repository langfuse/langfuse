import {
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { Button } from "@/src/components/design-system/Button/Button";
import { createNode } from "@/src/features/views/patch/defaults";
import type {
  Evaluation,
  NodeEvaluation,
} from "@/src/features/views/patch/evaluate";
import {
  aggregationForMeasure,
  metricMeasures,
  nodeParams,
  nodeRegistry,
  nodeTypes,
  type NodeType,
} from "@/src/features/views/patch/registry";
import {
  parsePatch,
  type Patch,
  type PatchNode,
} from "@/src/features/views/patch/schema";
import type { Signal } from "@/src/features/views/patch/signals";

const NODE_W = 220;
const BOARD_W = 2400;
const BOARD_H = 2600;

type Drag =
  | { kind: "node"; id: string; dx: number; dy: number }
  | {
      kind: "wire";
      fromNode: string;
      fromOutlet: string;
      x: number;
      y: number;
    };

type Selection = { kind: "node"; id: string } | { kind: "wire"; id: string };

const control =
  "h-8 w-full rounded-md border border-border bg-background px-2 text-sm";

const categoryClass = {
  query: "bg-blue-500",
  transform: "bg-amber-500",
  visual: "bg-emerald-500",
  router: "bg-violet-500",
} as const;

function portCenter(index: number) {
  return 40 + index * 22;
}

function nodeHeight(node: PatchNode) {
  const spec = nodeRegistry[node.type];
  const ports = Math.max(spec.inlets.length, spec.outlets.length, 1);
  return 28 + ports * 22 + 40;
}

function brief(signal: Signal | undefined): string {
  if (!signal) return "";
  if (signal.t === "list") return signal.v.slice(0, 4).join(", ");
  if (signal.t === "number")
    return signal.v === null ? "—" : String(Math.round(signal.v * 10) / 10);
  if (signal.t === "string") return signal.v;
  if (signal.t === "boolean") return signal.v ? "yes" : "no";
  if (signal.t === "series") return `${signal.points.length} points`;
  return `${signal.rows.length} rows`;
}

function preview(evaluation: NodeEvaluation | undefined) {
  if (!evaluation || evaluation.status === "hidden") return "";
  if (evaluation.status === "pending") return "Loading";
  if (evaluation.status === "error") return evaluation.message ?? "Error";
  if (evaluation.frames && evaluation.frames.length > 0) {
    return evaluation.frames
      .slice(0, 3)
      .map(
        (frame) => `${frame.key}: ${brief(frame.outlet ?? frame.inlets.value)}`,
      )
      .join(", ");
  }
  if (evaluation.outlet) return brief(evaluation.outlet);
  if (evaluation.message) return evaluation.message;
  const inlet =
    evaluation.inlets?.series ??
    evaluation.inlets?.value ??
    evaluation.inlets?.table ??
    evaluation.inlets?.text;
  return inlet ? brief(inlet) : "";
}

function curve(x1: number, y1: number, x2: number, y2: number) {
  const bend = Math.max(48, Math.abs(x2 - x1) / 2);
  return `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
}

function outletPoint(patch: Patch, nodeId: string, outlet: string) {
  const node = patch.nodes.find((item) => item.id === nodeId);
  if (!node) return null;
  const index = nodeRegistry[node.type].outlets.findIndex(
    (port) => port.name === outlet,
  );
  if (index < 0) return null;
  return { x: node.x + NODE_W, y: node.y + portCenter(index) };
}

function inletPoint(patch: Patch, nodeId: string, inlet: string) {
  const node = patch.nodes.find((item) => item.id === nodeId);
  if (!node) return null;
  const index = nodeRegistry[node.type].inlets.findIndex(
    (port) => port.name === inlet,
  );
  if (index < 0) return null;
  return { x: node.x, y: node.y + portCenter(index) };
}

function boardPoint(
  board: HTMLDivElement,
  event: { clientX: number; clientY: number },
) {
  const rect = board.getBoundingClientRect();
  return {
    x: event.clientX - rect.left + board.scrollLeft,
    y: event.clientY - rect.top + board.scrollTop,
  };
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs">
      <span className="text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

function TextParam({
  value,
  disabled,
  onCommit,
}: {
  value: string;
  disabled?: boolean;
  onCommit: (value: string) => void;
}) {
  const [text, setText] = useState(value);
  return (
    <input
      className={control}
      value={text}
      disabled={disabled}
      onChange={(event) => {
        setText(event.target.value);
        onCommit(event.target.value);
      }}
    />
  );
}

export function NodeCanvas({
  patch,
  evaluation,
  name,
  canWrite,
  onName,
  onPatch,
}: {
  patch: Patch;
  evaluation: Evaluation | undefined;
  name: string;
  canWrite: boolean;
  onName: (name: string) => void;
  onPatch: (patch: Patch) => void;
}) {
  const boardRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [selected, setSelected] = useState<Selection | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const selectedNode =
    selected?.kind === "node"
      ? patch.nodes.find((node) => node.id === selected.id)
      : undefined;

  function apply(candidate: unknown) {
    const parsed = parsePatch(candidate);
    if (!parsed.ok) {
      setMessage(parsed.error);
      return false;
    }
    setMessage(null);
    onPatch(parsed.patch);
    return true;
  }

  function addNode(type: NodeType) {
    if (
      type === "router" &&
      patch.nodes.some((node) => node.type === "router")
    ) {
      setMessage("A patch can contain one router");
      return;
    }
    let index = 1;
    while (patch.nodes.some((node) => node.id === `n${index}`)) index += 1;
    const board = boardRef.current;
    const node = createNode(
      type,
      `n${index}`,
      (board?.scrollLeft ?? 40) + 48,
      (board?.scrollTop ?? 40) + 48,
    );
    if (apply({ ...patch, nodes: [...patch.nodes, node] })) {
      setSelected({ kind: "node", id: node.id });
    }
  }

  function removeNode(id: string) {
    if (
      apply({
        ...patch,
        nodes: patch.nodes.filter((node) => node.id !== id),
        connections: patch.connections.filter(
          (connection) =>
            connection.fromNode !== id && connection.toNode !== id,
        ),
      })
    ) {
      setSelected(null);
    }
  }

  function removeWire(id: string) {
    apply({
      ...patch,
      connections: patch.connections.filter(
        (connection) => connection.id !== id,
      ),
    });
    setSelected(null);
  }

  function connect(
    fromNode: string,
    fromOutlet: string,
    toNode: string,
    toInlet: string,
  ) {
    const connections = patch.connections.filter(
      (connection) =>
        !(connection.toNode === toNode && connection.toInlet === toInlet),
    );
    const id = `w${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
    apply({
      ...patch,
      connections: [
        ...connections,
        { id, fromNode, fromOutlet, toNode, toInlet },
      ],
    });
  }

  function updateParams(node: PatchNode, params: unknown) {
    const parsedParams = nodeParams[node.type].safeParse(params);
    if (!parsedParams.success) return;
    apply({
      ...patch,
      nodes: patch.nodes.map((item) =>
        item.id === node.id ? { ...item, params: parsedParams.data } : item,
      ),
    });
  }

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    if (target.closest("[data-wire]")) return;
    const port = target.closest("[data-port]");
    const board = event.currentTarget;
    const point = boardPoint(board, event);
    if (canWrite && port?.getAttribute("data-port") === "out") {
      setDrag({
        kind: "wire",
        fromNode: port.getAttribute("data-node") ?? "",
        fromOutlet: port.getAttribute("data-outlet") ?? "",
        x: point.x,
        y: point.y,
      });
      board.setPointerCapture(event.pointerId);
      return;
    }
    const card = target.closest("[data-card]");
    if (!card) {
      setSelected(null);
      return;
    }
    const id = card.getAttribute("data-card") ?? "";
    const node = patch.nodes.find((item) => item.id === id);
    if (!node) return;
    setSelected({ kind: "node", id });
    if (!canWrite) return;
    setDrag({ kind: "node", id, dx: point.x - node.x, dy: point.y - node.y });
    board.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (!drag) return;
    const point = boardPoint(event.currentTarget, event);
    if (drag.kind === "wire") {
      setDrag({ ...drag, x: point.x, y: point.y });
      return;
    }
    const x = Math.max(0, Math.min(8000, point.x - drag.dx));
    const y = Math.max(0, Math.min(8000, point.y - drag.dy));
    apply({
      ...patch,
      nodes: patch.nodes.map((node) =>
        node.id === drag.id ? { ...node, x, y } : node,
      ),
    });
  }

  function onPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    if (drag?.kind === "wire") {
      const hit = document.elementFromPoint(event.clientX, event.clientY);
      const inlet = hit?.closest("[data-port='in']");
      const toNode = inlet?.getAttribute("data-node");
      const toInlet = inlet?.getAttribute("data-inlet");
      if (toNode && toInlet)
        connect(drag.fromNode, drag.fromOutlet, toNode, toInlet);
    }
    setDrag(null);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (!canWrite) return;
    if (event.key !== "Delete" && event.key !== "Backspace") return;
    if (selected?.kind === "node") removeNode(selected.id);
    if (selected?.kind === "wire") removeWire(selected.id);
  }

  const dragFrom =
    drag?.kind === "wire"
      ? outletPoint(patch, drag.fromNode, drag.fromOutlet)
      : null;
  const hasRouter = patch.nodes.some((node) => node.type === "router");

  return (
    <div className="flex min-h-0 flex-1">
      <aside className="flex w-44 shrink-0 flex-col gap-3 overflow-auto border-r p-2">
        {(["query", "transform", "visual", "router"] as const).map(
          (category) => (
            <div key={category} className="flex flex-col gap-1">
              <p className="text-muted-foreground px-1 text-xs capitalize">
                {category}
              </p>
              {nodeTypes
                .filter((type) => nodeRegistry[type].category === category)
                .map((type) => (
                  <Button
                    key={type}
                    text={nodeRegistry[type].label}
                    variant="outline"
                    size="sm"
                    disabled={!canWrite || (type === "router" && hasRouter)}
                    onClick={() => addNode(type)}
                  />
                ))}
            </div>
          ),
        )}
      </aside>
      <div
        ref={boardRef}
        className="relative min-w-0 flex-1 overflow-auto select-none"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onKeyDown={onKeyDown}
        tabIndex={0}
      >
        <div
          className="relative"
          style={{
            width: BOARD_W,
            height: BOARD_H,
            backgroundImage:
              "radial-gradient(var(--border) 1px, transparent 1px)",
            backgroundSize: "20px 20px",
          }}
        >
          <svg className="absolute inset-0 h-full w-full">
            {patch.connections.map((connection) => {
              const from = outletPoint(
                patch,
                connection.fromNode,
                connection.fromOutlet,
              );
              const to = inletPoint(
                patch,
                connection.toNode,
                connection.toInlet,
              );
              if (!from || !to) return null;
              return (
                <path
                  key={connection.id}
                  data-wire={connection.id}
                  d={curve(from.x, from.y, to.x, to.y)}
                  stroke="transparent"
                  strokeWidth={14}
                  fill="none"
                  onClick={(event) => {
                    event.stopPropagation();
                    if (!canWrite) return;
                    setSelected({ kind: "wire", id: connection.id });
                    removeWire(connection.id);
                  }}
                />
              );
            })}
          </svg>
          <svg className="text-foreground/70 pointer-events-none absolute inset-0 h-full w-full">
            {patch.connections.map((connection) => {
              const from = outletPoint(
                patch,
                connection.fromNode,
                connection.fromOutlet,
              );
              const to = inletPoint(
                patch,
                connection.toNode,
                connection.toInlet,
              );
              if (!from || !to) return null;
              return (
                <path
                  key={connection.id}
                  d={curve(from.x, from.y, to.x, to.y)}
                  stroke="currentColor"
                  strokeWidth={1.5}
                  fill="none"
                />
              );
            })}
            {drag?.kind === "wire" && dragFrom ? (
              <path
                d={curve(dragFrom.x, dragFrom.y, drag.x, drag.y)}
                stroke="currentColor"
                strokeWidth={1.5}
                fill="none"
              />
            ) : null}
          </svg>
          {patch.nodes.map((node) => {
            const spec = nodeRegistry[node.type];
            const live = preview(evaluation?.nodes[node.id]);
            return (
              <article
                key={node.id}
                data-card={node.id}
                className={`bg-background absolute rounded-md border shadow-sm ${
                  selected?.kind === "node" && selected.id === node.id
                    ? "ring-primary ring-2"
                    : ""
                }`}
                style={{
                  left: node.x,
                  top: node.y,
                  width: NODE_W,
                  height: nodeHeight(node),
                }}
              >
                <header className="flex items-center gap-2 border-b px-2 py-1.5">
                  <span
                    className={`h-2 w-2 rounded-full ${categoryClass[spec.category]}`}
                  />
                  <span className="text-xs font-bold">{spec.label}</span>
                </header>
                {spec.inlets.map((port, index) => (
                  <button
                    key={port.name}
                    type="button"
                    data-port="in"
                    data-node={node.id}
                    data-inlet={port.name}
                    aria-label={`${spec.label} ${port.name} inlet`}
                    className="border-background bg-foreground absolute -left-1.5 h-3.5 w-3.5 rounded-full border-2"
                    style={{ top: portCenter(index) - 7 }}
                  />
                ))}
                {spec.outlets.map((port, index) => (
                  <button
                    key={port.name}
                    type="button"
                    data-port="out"
                    data-node={node.id}
                    data-outlet={port.name}
                    aria-label={`${spec.label} ${port.name} outlet`}
                    className="border-background bg-foreground absolute -right-1.5 h-3.5 w-3.5 rounded-full border-2"
                    style={{ top: portCenter(index) - 7 }}
                  />
                ))}
                <p
                  className="text-muted-foreground pointer-events-none absolute inset-x-2 bottom-1.5 truncate text-[11px]"
                  title={live}
                >
                  {live}
                </p>
              </article>
            );
          })}
        </div>
      </div>
      <aside className="flex w-64 shrink-0 flex-col gap-3 overflow-auto border-l p-3">
        <Field label="Name">
          <input
            className={control}
            value={name}
            disabled={!canWrite}
            onChange={(event) => onName(event.target.value)}
          />
        </Field>
        {selectedNode ? (
          <Inspector
            node={selectedNode}
            canWrite={canWrite}
            onChange={updateParams}
            onRemove={removeNode}
          />
        ) : (
          <p className="text-muted-foreground text-xs">
            Drag a port to wire it. Click a wire to remove it. Delete removes
            the selected node.
          </p>
        )}
        {message ? <p className="text-destructive text-xs">{message}</p> : null}
      </aside>
    </div>
  );
}

function Inspector({
  node,
  canWrite,
  onChange,
  onRemove,
}: {
  node: PatchNode;
  canWrite: boolean;
  onChange: (node: PatchNode, params: unknown) => void;
  onRemove: (id: string) => void;
}) {
  return (
    <div className="flex flex-col gap-3" key={node.id}>
      <p className="text-sm font-bold">{nodeRegistry[node.type].label}</p>
      <Params
        node={node}
        disabled={!canWrite}
        onChange={(params) => onChange(node, params)}
      />
      <Button
        text="Remove node"
        variant="destructive"
        size="sm"
        disabled={!canWrite}
        onClick={() => onRemove(node.id)}
      />
    </div>
  );
}

function Params({
  node,
  disabled,
  onChange,
}: {
  node: PatchNode;
  disabled: boolean;
  onChange: (params: unknown) => void;
}) {
  if (node.type === "query.metadataValues") {
    return (
      <>
        <Field label="Metadata key">
          <TextParam
            key={`${node.id}-key`}
            value={node.params.key}
            disabled={disabled}
            onCommit={(key) => onChange({ ...node.params, key })}
          />
        </Field>
        <RangeField
          value={node.params.rangeDays}
          disabled={disabled}
          onChange={(rangeDays) => onChange({ ...node.params, rangeDays })}
        />
      </>
    );
  }
  if (node.type === "query.metrics") {
    return (
      <>
        <Field label="Measure">
          <select
            className={control}
            disabled={disabled}
            value={node.params.measure}
            onChange={(event) => {
              const measure = metricMeasures.find(
                (item) => item === event.target.value,
              );
              if (!measure) return;
              onChange({
                ...node.params,
                measure,
                aggregation: aggregationForMeasure(measure),
              });
            }}
          >
            {metricMeasures.map((measure) => (
              <option key={measure} value={measure}>
                {measure}
              </option>
            ))}
          </select>
        </Field>
        <RangeField
          value={node.params.rangeDays}
          disabled={disabled}
          onChange={(rangeDays) => onChange({ ...node.params, rangeDays })}
        />
        <label className="flex items-center gap-2 text-xs">
          <input
            type="checkbox"
            disabled={disabled}
            checked={node.params.timeSeries}
            onChange={(event) =>
              onChange({
                ...node.params,
                timeSeries: event.target.checked,
                dimension: event.target.checked ? "" : node.params.dimension,
              })
            }
          />
          Time series
        </label>
        <Field label="Granularity">
          <select
            className={control}
            disabled={disabled}
            value={node.params.granularity}
            onChange={(event) => {
              const granularity = event.target.value;
              if (
                granularity !== "hour" &&
                granularity !== "day" &&
                granularity !== "week"
              )
                return;
              onChange({ ...node.params, granularity });
            }}
          >
            <option value="hour">hour</option>
            <option value="day">day</option>
            <option value="week">week</option>
          </select>
        </Field>
        <Field label="Metadata key">
          <TextParam
            key={`${node.id}-metadata`}
            value={node.params.metadataKey}
            disabled={disabled}
            onCommit={(metadataKey) =>
              onChange({ ...node.params, metadataKey })
            }
          />
        </Field>
        <Field label="Column">
          <select
            className={control}
            disabled={disabled}
            value={node.params.column}
            onChange={(event) => {
              const column = event.target.value;
              if (
                column !== "" &&
                column !== "level" &&
                column !== "type" &&
                column !== "name"
              )
                return;
              onChange({ ...node.params, column });
            }}
          >
            <option value="">Any</option>
            <option value="level">level</option>
            <option value="type">type</option>
            <option value="name">name</option>
          </select>
        </Field>
        <Field label="Column value">
          <TextParam
            key={`${node.id}-column`}
            value={node.params.columnValue}
            disabled={disabled}
            onCommit={(columnValue) =>
              onChange({ ...node.params, columnValue })
            }
          />
        </Field>
        <Field label="Group by">
          <select
            className={control}
            disabled={disabled}
            value={node.params.dimension}
            onChange={(event) => {
              const dimension = event.target.value;
              if (
                dimension !== "" &&
                dimension !== "name" &&
                dimension !== "type" &&
                dimension !== "level" &&
                dimension !== "userId"
              ) {
                return;
              }
              onChange({
                ...node.params,
                dimension,
                timeSeries: dimension ? false : node.params.timeSeries,
              });
            }}
          >
            <option value="">None</option>
            <option value="name">name</option>
            <option value="type">type</option>
            <option value="level">level</option>
            <option value="userId">userId</option>
          </select>
        </Field>
      </>
    );
  }
  if (node.type === "transform.filter") {
    return (
      <Field label="Where">
        <TextParam
          key={`${node.id}-where`}
          value={node.params.where}
          disabled={disabled}
          onCommit={(where) => onChange({ ...node.params, where })}
        />
      </Field>
    );
  }
  if (node.type === "transform.formula") {
    return (
      <Field label="Expression">
        <TextParam
          key={`${node.id}-expression`}
          value={node.params.expression}
          disabled={disabled}
          onCommit={(expression) => onChange({ ...node.params, expression })}
        />
      </Field>
    );
  }
  if (node.type === "transform.select") {
    return (
      <Field label="Columns">
        <ColumnsField
          key={node.id}
          columns={node.params.columns}
          disabled={disabled}
          onCommit={(columns) => onChange({ ...node.params, columns })}
        />
      </Field>
    );
  }
  if (node.type === "visual.chart") {
    return (
      <>
        <Field label="Title">
          <TextParam
            key={`${node.id}-title`}
            value={node.params.title}
            disabled={disabled}
            onCommit={(title) => onChange({ ...node.params, title })}
          />
        </Field>
        <Field label="Kind">
          <select
            className={control}
            disabled={disabled}
            value={node.params.kind}
            onChange={(event) => {
              const kind = event.target.value === "bar" ? "bar" : "line";
              onChange({ ...node.params, kind });
            }}
          >
            <option value="line">line</option>
            <option value="bar">bar</option>
          </select>
        </Field>
      </>
    );
  }
  if (node.type === "visual.number" || node.type === "visual.table") {
    return (
      <Field label="Title">
        <TextParam
          key={`${node.id}-title`}
          value={node.params.title}
          disabled={disabled}
          onCommit={(title) => onChange({ ...node.params, title })}
        />
      </Field>
    );
  }
  if (node.type === "visual.cards") {
    return (
      <Field label="Link template">
        <TextParam
          key={`${node.id}-href`}
          value={node.params.hrefTemplate}
          disabled={disabled}
          onCommit={(hrefTemplate) =>
            onChange({ ...node.params, hrefTemplate })
          }
        />
      </Field>
    );
  }
  if (node.type === "visual.text") {
    return (
      <>
        <Field label="Text">
          <TextParam
            key={`${node.id}-text`}
            value={node.params.text}
            disabled={disabled}
            onCommit={(text) => onChange({ ...node.params, text })}
          />
        </Field>
        <Field label="Tone">
          <select
            className={control}
            disabled={disabled}
            value={node.params.tone}
            onChange={(event) => {
              const tone = event.target.value === "title" ? "title" : "body";
              onChange({ ...node.params, tone });
            }}
          >
            <option value="title">title</option>
            <option value="body">body</option>
          </select>
        </Field>
      </>
    );
  }
  if (node.type === "visual.link") {
    return (
      <>
        <Field label="Label">
          <TextParam
            key={`${node.id}-label`}
            value={node.params.label}
            disabled={disabled}
            onCommit={(label) => onChange({ ...node.params, label })}
          />
        </Field>
        <Field label="Link">
          <TextParam
            key={`${node.id}-href`}
            value={node.params.href}
            disabled={disabled}
            onCommit={(href) => onChange({ ...node.params, href })}
          />
        </Field>
      </>
    );
  }
  return (
    <p className="text-muted-foreground text-xs">This node has no settings.</p>
  );
}

function RangeField({
  value,
  disabled,
  onChange,
}: {
  value: number;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <Field label="Range in days">
      <input
        className={control}
        type="number"
        min={1}
        max={90}
        disabled={disabled}
        value={value}
        onChange={(event) => {
          const next = Number(event.target.value);
          if (Number.isInteger(next)) onChange(next);
        }}
      />
    </Field>
  );
}

function ColumnsField({
  columns,
  disabled,
  onCommit,
}: {
  columns: string[];
  disabled?: boolean;
  onCommit: (columns: string[]) => void;
}) {
  const [text, setText] = useState(columns.join(", "));
  return (
    <input
      className={control}
      value={text}
      disabled={disabled}
      onChange={(event) => {
        const next = event.target.value;
        setText(next);
        onCommit(
          next
            .split(",")
            .map((part) => part.trim())
            .filter(Boolean),
        );
      }}
    />
  );
}
