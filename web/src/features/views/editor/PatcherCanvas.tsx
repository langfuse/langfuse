import { useId, useRef, useState, type PointerEvent } from "react";
import { useStore } from "zustand";
import {
  GripVerticalIcon,
  MaximizeIcon,
  PencilIcon,
  RotateCcwIcon,
  UnplugIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "@langfuse/icons";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { cn } from "@/src/utils/tailwind";
import { type PatchConnection } from "./patchConnections";
import {
  createPatcherCanvasStore,
  type PatcherCanvasStore,
  type PatcherPoint,
} from "./patcherCanvasStore";

export type PatcherCanvasNode = {
  id: string;
  title: string;
  category: "request" | "transform" | "widget" | "filter";
  detail: string;
  status: string;
  error: boolean;
  inputs: {
    port: PatchConnection["port"];
    label: string;
    type: "rows" | "filters";
  }[];
  output: "rows" | "filters" | null;
  position: PatcherPoint;
};

type PatcherCanvasProps = {
  nodes: PatcherCanvasNode[];
  connections: PatchConnection[];
  positions: Record<string, PatcherPoint>;
  onPositionsChange: (positions: Record<string, PatcherPoint>) => void;
  onConnect: (connection: PatchConnection) => void;
  onDisconnect: (connection: PatchConnection) => void;
  connectionError: (connection: PatchConnection) => string | undefined;
  onEdit: (id: string) => void;
};

const MODULE_WIDTH = 248;
const MODULE_HEIGHT = 184;
const PORT_Y = 132;
const PORT_GAP = 26;
const CATEGORY = {
  request: { label: "API request", color: "blue" },
  transform: { label: "Transform", color: "amber" },
  widget: { label: "Widget", color: "green" },
  filter: { label: "Filter", color: "violet" },
} as const;

function cableId(cable: PatchConnection) {
  return `${cable.sourceId}>${cable.targetId}:${cable.port}`;
}

function modulePosition(
  node: PatcherCanvasNode,
  positions: Record<string, PatcherPoint>,
  store: PatcherCanvasStore,
) {
  const gesture = store.getState().gesture;
  return gesture?.kind === "module" && gesture.id === node.id
    ? gesture.position
    : (positions[node.id] ?? node.position);
}

function cablePath(from: PatcherPoint, to: PatcherPoint) {
  const bend = Math.max(64, Math.abs(to.x - from.x) * 0.45);
  return `M ${from.x} ${from.y} C ${from.x + bend} ${from.y}, ${to.x - bend} ${to.y}, ${to.x} ${to.y}`;
}

function CableLayer({
  nodes,
  connections,
  positions,
  store,
}: Pick<PatcherCanvasProps, "nodes" | "connections" | "positions"> & {
  store: PatcherCanvasStore;
}) {
  const gesture = useStore(store, (state) => state.gesture);
  const selected = useStore(store, (state) => state.selectedCable);
  const sourceId = useStore(store, (state) => state.sourceId);
  const source = nodes.find((node) => node.id === sourceId);
  const start = source ? modulePosition(source, positions, store) : null;
  return (
    <svg
      className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
      aria-label="Patch cables"
    >
      {connections.map((cable) => {
        const from = nodes.find((node) => node.id === cable.sourceId);
        const to = nodes.find((node) => node.id === cable.targetId);
        if (!from || !to) return null;
        const inlet = to.inputs.findIndex((input) => input.port === cable.port);
        if (inlet < 0) return null;
        const a = modulePosition(from, positions, store);
        const b = modulePosition(to, positions, store);
        const path = cablePath(
          { x: a.x + MODULE_WIDTH, y: a.y + PORT_Y },
          { x: b.x, y: b.y + PORT_Y + inlet * PORT_GAP },
        );
        const id = cableId(cable);
        return (
          <g key={id}>
            <path
              d={path}
              fill="none"
              className={cn(
                "transition-[stroke,opacity]",
                from.output === "filters"
                  ? "stroke-amber-500/70"
                  : "stroke-primary/50",
                selected === id && "stroke-primary",
              )}
              strokeWidth={selected === id ? 3 : 2}
            />
            <path
              d={path}
              fill="none"
              stroke="transparent"
              strokeWidth={16}
              className="focus:stroke-primary/15 pointer-events-auto cursor-pointer focus:outline-none"
              role="button"
              tabIndex={0}
              aria-label={`Select cable from ${from.title} to ${to.title}, ${cable.port}`}
              aria-pressed={selected === id}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                store.getState().actions.selectCable(id);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  store.getState().actions.selectCable(id);
                }
              }}
            />
          </g>
        );
      })}
      {gesture?.kind === "cable" && start ? (
        <path
          d={cablePath(
            { x: start.x + MODULE_WIDTH, y: start.y + PORT_Y },
            gesture.point,
          )}
          fill="none"
          className="stroke-primary"
          strokeWidth={2}
          strokeDasharray="5 4"
        />
      ) : null}
    </svg>
  );
}

function PatchModule({
  node,
  positions,
  store,
  onEdit,
  onMove,
  onOutput,
  onInput,
  connectionError,
}: {
  node: PatcherCanvasNode;
  positions: Record<string, PatcherPoint>;
  store: PatcherCanvasStore;
  onEdit: (id: string) => void;
  onMove: (event: PointerEvent, node: PatcherCanvasNode) => void;
  onOutput: (event: PointerEvent, node: PatcherCanvasNode) => void;
  onInput: (id: string, port: PatchConnection["port"]) => void;
  connectionError: PatcherCanvasProps["connectionError"];
}) {
  const moving = useStore(store, (state) =>
    state.gesture?.kind === "module" && state.gesture.id === node.id
      ? state.gesture.position
      : null,
  );
  const sourceId = useStore(store, (state) => state.sourceId);
  const position = moving ?? positions[node.id] ?? node.position;
  const category = CATEGORY[node.category];
  return (
    <article
      aria-label={`${category.label}: ${node.title}`}
      data-patch-module={node.id}
      className={cn(
        "bg-background absolute rounded-lg border shadow-xs",
        moving && "ring-primary/30 ring-2",
      )}
      style={{
        left: position.x,
        top: position.y,
        width: MODULE_WIDTH,
        height: MODULE_HEIGHT,
      }}
    >
      <div
        className="bg-surface flex h-8 cursor-grab touch-none items-center gap-2 rounded-t-lg border-b px-2 active:cursor-grabbing"
        onPointerDown={(event) => onMove(event, node)}
      >
        <GripVerticalIcon size="base" color="tertiary" aria-hidden />
        <Badge text={category.label} color={category.color} size="sm" />
        <div
          className="ml-auto"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <IconButton
            icon={PencilIcon}
            label={`Edit ${category.label.toLowerCase()}: ${node.title}`}
            size="sm"
            onClick={() => onEdit(node.id)}
          />
        </div>
      </div>
      <div className="flex min-w-0 flex-col gap-1 px-3 py-2">
        <button
          type="button"
          className="min-w-0 truncate text-left text-sm font-bold hover:underline focus-visible:underline focus-visible:outline-none"
          onClick={() => onEdit(node.id)}
          title={node.title}
        >
          {node.title}
        </button>
        <p
          className="text-muted-foreground truncate font-mono text-xs"
          title={node.detail}
        >
          {node.detail}
        </p>
        <p
          className={cn(
            "truncate text-xs",
            node.error ? "text-destructive" : "text-muted-foreground",
          )}
          title={node.status}
        >
          {node.status}
        </p>
      </div>
      {node.inputs.map((input, index) => {
        const compatible =
          sourceId !== null &&
          !connectionError({ sourceId, targetId: node.id, port: input.port });
        return (
          <div
            key={input.port}
            className="absolute left-0 flex h-6 items-center"
            style={{ top: PORT_Y + index * PORT_GAP - 12 }}
          >
            <button
              type="button"
              data-patch-target={node.id}
              data-patch-port={input.port}
              aria-label={`Input ${input.label.toLowerCase()} for ${node.title}`}
              className="focus-visible:ring-ring absolute -left-3 flex size-6 items-center justify-center rounded-full focus-visible:ring-2 focus-visible:outline-none"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => onInput(node.id, input.port)}
              title={
                sourceId
                  ? (connectionError({
                      sourceId,
                      targetId: node.id,
                      port: input.port,
                    }) ?? "Connect this input")
                  : "Choose an output, then connect this input"
              }
            >
              <span
                className={cn(
                  "bg-background size-3 rounded-full border-2",
                  input.type === "filters"
                    ? "border-amber-500"
                    : "border-primary",
                  compatible && "bg-primary/25 ring-primary/20 ring-4",
                )}
              />
            </button>
            <span className="text-foreground-secondary pl-3 text-xs">
              {input.label}
            </span>
          </div>
        );
      })}
      {node.output ? (
        <div
          className="absolute right-0 flex h-6 items-center"
          style={{ top: PORT_Y - 12 }}
        >
          <span className="text-foreground-secondary pr-3 text-xs">
            {node.output === "rows" ? "Rows" : "Filters"}
          </span>
          <button
            type="button"
            aria-label={`Output ${node.output} from ${node.title}`}
            aria-pressed={sourceId === node.id}
            className="focus-visible:ring-ring absolute -right-3 flex size-6 touch-none items-center justify-center rounded-full focus-visible:ring-2 focus-visible:outline-none"
            onPointerDown={(event) => onOutput(event, node)}
            onClick={(event) => {
              if (event.detail === 0)
                store.getState().actions.chooseSource(node.id);
            }}
            title="Drag a cable or select this output, then choose an input"
          >
            <span
              className={cn(
                "size-3 rounded-full border-2",
                node.output === "filters"
                  ? "border-amber-500 bg-amber-500"
                  : "border-primary bg-primary",
                sourceId === node.id && "ring-primary/25 ring-4",
              )}
            />
          </button>
        </div>
      ) : null}
    </article>
  );
}

function PatchControls({
  store,
  selected,
  onDisconnect,
  onReset,
  onFit,
}: {
  store: PatcherCanvasStore;
  selected: PatchConnection | undefined;
  onDisconnect: (connection: PatchConnection) => void;
  onReset: () => void;
  onFit: () => void;
}) {
  const scale = useStore(store, (state) => state.scale);
  return (
    <div className="bg-background flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
      <div className="text-muted-foreground text-xs">
        Drag modules to arrange. Patch outputs into matching inputs.
      </div>
      <div className="flex items-center gap-1">
        {selected ? (
          <Button
            text="Disconnect"
            icon={UnplugIcon}
            size="sm"
            variant="ghost"
            onClick={() => {
              onDisconnect(selected);
              store.getState().actions.cancel();
            }}
          />
        ) : null}
        <IconButton
          icon={ZoomOutIcon}
          label="Zoom out"
          size="sm"
          onClick={() => store.getState().actions.zoom(scale - 0.15)}
        />
        <span className="text-muted-foreground min-w-10 text-center font-mono text-xs">
          {Math.round(scale * 100)}%
        </span>
        <IconButton
          icon={ZoomInIcon}
          label="Zoom in"
          size="sm"
          onClick={() => store.getState().actions.zoom(scale + 0.15)}
        />
        <IconButton
          icon={MaximizeIcon}
          label="Fit modules"
          size="sm"
          onClick={onFit}
        />
        <IconButton
          icon={RotateCcwIcon}
          label="Reset module positions"
          size="sm"
          onClick={onReset}
        />
      </div>
    </div>
  );
}

function PatchNotice({ store, id }: { store: PatcherCanvasStore; id: string }) {
  const notice = useStore(store, (state) => state.notice);
  const sourceId = useStore(store, (state) => state.sourceId);
  return (
    <p
      id={id}
      role="status"
      className="text-muted-foreground min-h-8 border-t px-3 py-2 text-xs"
    >
      {notice ??
        (sourceId
          ? "Choose an input to connect. Press Escape to cancel."
          : "Rows carry query results. Filters carry the selection from a filter widget. Select a cable to disconnect it.")}
    </p>
  );
}

/** A context-free patching surface. Saved cables and module positions are controlled by its caller. */
export function PatcherCanvas(props: PatcherCanvasProps) {
  const [store] = useState(createPatcherCanvasStore);
  const viewport = useRef<HTMLDivElement>(null);
  const scale = useStore(store, (state) => state.scale);
  const selectedId = useStore(store, (state) => state.selectedCable);
  const selected = props.connections.find(
    (cable) => cableId(cable) === selectedId,
  );
  const noticeId = useId();
  const width = Math.max(
    960,
    ...props.nodes.map(
      (node) =>
        (props.positions[node.id] ?? node.position).x + MODULE_WIDTH + 64,
    ),
  );
  const height = Math.max(
    540,
    ...props.nodes.map(
      (node) =>
        (props.positions[node.id] ?? node.position).y + MODULE_HEIGHT + 48,
    ),
  );
  const pointAt = (clientX: number, clientY: number): PatcherPoint => {
    const element = viewport.current;
    if (!element) return { x: 0, y: 0 };
    const bounds = element.getBoundingClientRect();
    return {
      x: (clientX - bounds.left + element.scrollLeft) / scale,
      y: (clientY - bounds.top + element.scrollTop) / scale,
    };
  };
  const connect = (targetId: string, port: PatchConnection["port"]) => {
    const sourceId = store.getState().sourceId;
    if (!sourceId) {
      const cable = props.connections.find(
        (item) => item.targetId === targetId && item.port === port,
      );
      if (cable) store.getState().actions.selectCable(cableId(cable));
      else
        store
          .getState()
          .actions.announce("Choose an output socket first, then this input.");
      return;
    }
    const cable = { sourceId, targetId, port };
    const error = props.connectionError(cable);
    if (error) store.getState().actions.announce(error);
    else {
      props.onConnect(cable);
      store.getState().actions.cancel();
      store.getState().actions.announce("Cable connected.");
    }
  };
  const capture = (event: PointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
    viewport.current?.setPointerCapture(event.pointerId);
  };
  return (
    <div className="ph-no-capture min-w-0 overflow-hidden rounded-lg border">
      <PatchControls
        store={store}
        selected={selected}
        onDisconnect={props.onDisconnect}
        onReset={() => {
          store.getState().actions.cancel();
          const visible = new Set(props.nodes.map((node) => node.id));
          props.onPositionsChange(
            Object.fromEntries(
              Object.entries(props.positions).filter(
                ([id]) => !visible.has(id),
              ),
            ),
          );
        }}
        onFit={() => {
          const element = viewport.current;
          if (!element) return;
          store
            .getState()
            .actions.zoom(
              Math.min(
                element.clientWidth / width,
                element.clientHeight / height,
                1,
              ),
            );
          element.scrollTo({ left: 0, top: 0 });
        }}
      />
      <div
        ref={viewport}
        role="group"
        aria-label="View patcher"
        aria-describedby={noticeId}
        tabIndex={0}
        className="bg-surface focus-visible:ring-ring relative h-[min(65vh,44rem)] min-h-96 cursor-grab overflow-auto overscroll-contain focus-visible:ring-2 focus-visible:outline-none"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            store.getState().actions.cancel();
            event.preventDefault();
          }
          if (
            (event.key === "Delete" || event.key === "Backspace") &&
            selected
          ) {
            event.preventDefault();
            props.onDisconnect(selected);
            store.getState().actions.cancel();
          }
        }}
        onPointerDown={(event) => {
          if (
            event.button !== 0 ||
            (event.target as Element).closest(
              "[data-patch-module],button,[role=button]",
            )
          )
            return;
          capture(event);
          store.getState().actions.beginPan(
            { x: event.clientX, y: event.clientY },
            {
              x: event.currentTarget.scrollLeft,
              y: event.currentTarget.scrollTop,
            },
          );
        }}
        onPointerMove={(event) => {
          const gesture = store.getState().gesture;
          if (!gesture) return;
          if (gesture.kind === "pan") {
            event.currentTarget.scrollLeft =
              gesture.origin.x - (event.clientX - gesture.start.x);
            event.currentTarget.scrollTop =
              gesture.origin.y - (event.clientY - gesture.start.y);
          } else
            store
              .getState()
              .actions.move(
                { x: event.clientX, y: event.clientY },
                pointAt(event.clientX, event.clientY),
              );
        }}
        onPointerUp={(event) => {
          const gesture = store.getState().gesture;
          if (
            gesture?.kind === "module" &&
            (gesture.position.x !== gesture.origin.x ||
              gesture.position.y !== gesture.origin.y)
          ) {
            props.onPositionsChange({
              ...props.positions,
              [gesture.id]: gesture.position,
            });
          }
          if (gesture?.kind === "cable") {
            const socket = document
              .elementFromPoint(event.clientX, event.clientY)
              ?.closest<HTMLElement>("[data-patch-target]");
            const node = props.nodes.find(
              (item) => item.id === socket?.dataset.patchTarget,
            );
            const inlet = node?.inputs.find(
              (input) => input.port === socket?.dataset.patchPort,
            );
            if (node && inlet) connect(node.id, inlet.port);
          }
          store.getState().actions.finishGesture();
          if (event.currentTarget.hasPointerCapture(event.pointerId))
            event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        onPointerCancel={() => store.getState().actions.cancel()}
        onLostPointerCapture={() => store.getState().actions.finishGesture()}
      >
        <div style={{ width: width * scale, height: height * scale }}>
          <div
            className="relative origin-top-left"
            style={{ width, height, transform: `scale(${scale})` }}
          >
            <CableLayer
              nodes={props.nodes}
              connections={props.connections}
              positions={props.positions}
              store={store}
            />
            {props.nodes.map((node) => (
              <PatchModule
                key={node.id}
                node={node}
                positions={props.positions}
                store={store}
                onEdit={props.onEdit}
                connectionError={props.connectionError}
                onInput={connect}
                onMove={(event, item) => {
                  if (event.button !== 0) return;
                  capture(event);
                  store
                    .getState()
                    .actions.beginMove(
                      item.id,
                      { x: event.clientX, y: event.clientY },
                      props.positions[item.id] ?? item.position,
                    );
                }}
                onOutput={(event, item) => {
                  if (event.button !== 0) return;
                  capture(event);
                  store
                    .getState()
                    .actions.beginCable(
                      item.id,
                      { x: event.clientX, y: event.clientY },
                      pointAt(event.clientX, event.clientY),
                    );
                }}
              />
            ))}
            {props.nodes.length === 0 ? (
              <p className="text-muted-foreground p-8 text-sm">
                Add an API request or a widget to start patching.
              </p>
            ) : null}
          </div>
        </div>
      </div>
      <PatchNotice store={store} id={noticeId} />
    </div>
  );
}
