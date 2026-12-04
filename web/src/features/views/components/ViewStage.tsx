import Link from "next/link";
import { compactNumberFormatter } from "@/src/utils/numbers";
import {
  isVisual,
  type Evaluation,
  type NodeEvaluation,
  type NodeFrame,
} from "@/src/features/views/patch/evaluate";
import { resolveInternalHref } from "@/src/features/views/patch/links";
import type { Patch, PatchNode } from "@/src/features/views/patch/schema";
import {
  asNumber,
  asString,
  type Signal,
} from "@/src/features/views/patch/signals";

function formatValue(value: number | null) {
  if (value === null || !Number.isFinite(value)) return "—";
  if (Math.abs(value) >= 1000) return compactNumberFormatter(value, 1);
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(1);
}

function viewHref(
  projectId: string,
  viewId: string,
  template: string,
  vars: Record<string, string>,
) {
  const href = resolveInternalHref(template, vars);
  if (!href) return null;
  const suffix = href === "/" ? "" : href;
  return `/project/${projectId}/views/${viewId}${suffix}`;
}

function SeriesChart({
  signal,
  kind,
}: {
  signal: Signal | undefined;
  kind: "line" | "bar";
}) {
  if (!signal || signal.t !== "series" || signal.points.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">No data in this range.</p>
    );
  }
  const width = 640;
  const height = 180;
  const pad = 20;
  const max = Math.max(...signal.points.map((point) => point.v), 1);
  const inner = width - pad * 2;
  const xAt = (index: number) => {
    if (signal.points.length === 1) return pad + inner / 2;
    return pad + (index * inner) / (signal.points.length - 1);
  };
  const yAt = (value: number) =>
    height - pad - (value / max) * (height - pad * 2);
  const line = signal.points
    .map(
      (point, index) =>
        `${index === 0 ? "M" : "L"} ${xAt(index)} ${yAt(point.v)}`,
    )
    .join(" ");
  const barWidth = Math.max(4, (inner / signal.points.length) * 0.7);
  const first = signal.points[0]?.t.slice(0, 10) ?? "";
  const last = signal.points[signal.points.length - 1]?.t.slice(0, 10) ?? "";

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="text-primary h-44 w-full"
      role="img"
    >
      {kind === "line" ? (
        <path d={line} fill="none" stroke="currentColor" strokeWidth="2" />
      ) : (
        signal.points.map((point, index) => (
          <rect
            key={point.t}
            x={xAt(index) - barWidth / 2}
            y={yAt(point.v)}
            width={barWidth}
            height={Math.max(0, height - pad - yAt(point.v))}
            fill="currentColor"
          />
        ))
      )}
      <text
        x={pad}
        y={height - 4}
        className="fill-muted-foreground text-[11px]"
      >
        {first}
      </text>
      <text
        x={width - pad}
        y={height - 4}
        textAnchor="end"
        className="fill-muted-foreground text-[11px]"
      >
        {last}
      </text>
    </svg>
  );
}

function DataTable({ signal }: { signal: Signal | undefined }) {
  if (!signal || signal.t !== "table" || signal.rows.length === 0) {
    return <p className="text-muted-foreground text-sm">No rows.</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-muted-foreground border-b text-left">
            {signal.columns.map((column) => (
              <th key={column} className="px-2 py-1">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {signal.rows.map((row, index) => (
            <tr
              key={`${row[signal.columns[0] ?? ""] ?? index}`}
              className="border-border/60 border-b"
            >
              {signal.columns.map((column) => (
                <td key={column} className="px-2 py-1 tabular-nums">
                  {row[column] ?? "—"}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function cardVars(title: string) {
  return { title, agent: title };
}

function CardGrid({
  projectId,
  viewId,
  node,
  frames,
}: {
  projectId: string;
  viewId: string;
  node: Extract<PatchNode, { type: "visual.cards" }>;
  frames: NodeFrame[];
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {frames.map((frame) => {
        const title = asString(frame.inlets.title) || frame.key;
        const href = viewHref(
          projectId,
          viewId,
          node.params.hrefTemplate,
          cardVars(title),
        );
        const body = (
          <>
            <p className="font-bold">{title}</p>
            {frame.inlets.value ? (
              <p className="text-2xl font-bold tabular-nums">
                {formatValue(asNumber(frame.inlets.value))}
              </p>
            ) : null}
          </>
        );
        const className =
          "block rounded-lg border bg-background p-4 hover:bg-accent";
        return href ? (
          <Link key={frame.key} href={href} className={className}>
            {body}
          </Link>
        ) : (
          <div key={frame.key} className={className}>
            {body}
          </div>
        );
      })}
    </div>
  );
}

function VisualBlock({
  projectId,
  viewId,
  node,
  evaluation,
}: {
  projectId: string;
  viewId: string;
  node: PatchNode;
  evaluation: NodeEvaluation;
}) {
  const inlets = evaluation.inlets ?? {};
  if (node.type === "visual.cards") {
    const frames =
      evaluation.frames && evaluation.frames.length > 0
        ? evaluation.frames
        : [{ key: asString(inlets.title) || node.id, inlets }];
    return (
      <CardGrid
        projectId={projectId}
        viewId={viewId}
        node={node}
        frames={frames}
      />
    );
  }
  if (node.type === "visual.text") {
    const text = asString(inlets.text) || node.params.text || "Untitled";
    if (node.params.tone === "title") {
      return <h2 className="text-2xl font-bold tracking-tight">{text}</h2>;
    }
    return <p className="text-muted-foreground text-sm">{text}</p>;
  }
  if (node.type === "visual.link") {
    const label = asString(inlets.label) || node.params.label || "Open";
    const href = viewHref(projectId, viewId, node.params.href, {
      title: label,
      agent: label,
    });
    if (!href) return <span className="text-sm">{label}</span>;
    return (
      <Link href={href} className="text-sm underline">
        {label}
      </Link>
    );
  }
  if (node.type === "visual.number") {
    return (
      <figure className="bg-background rounded-lg border p-4">
        <figcaption className="text-muted-foreground text-sm">
          {node.params.title}
        </figcaption>
        <p className="text-3xl font-bold tabular-nums">
          {evaluation.status === "pending"
            ? "…"
            : formatValue(asNumber(inlets.value))}
        </p>
      </figure>
    );
  }
  if (node.type === "visual.chart") {
    return (
      <figure className="bg-background rounded-lg border p-4">
        <figcaption className="mb-2 text-sm">{node.params.title}</figcaption>
        {evaluation.status === "pending" ? (
          <p className="text-muted-foreground text-sm">Loading</p>
        ) : (
          <SeriesChart signal={inlets.series} kind={node.params.kind} />
        )}
      </figure>
    );
  }
  if (node.type === "visual.table") {
    return (
      <figure className="bg-background rounded-lg border p-4">
        <figcaption className="mb-2 text-sm">{node.params.title}</figcaption>
        {evaluation.status === "pending" ? (
          <p className="text-muted-foreground text-sm">Loading</p>
        ) : (
          <DataTable signal={inlets.table} />
        )}
      </figure>
    );
  }
  return (
    <p className="text-muted-foreground text-sm">This block has no preview.</p>
  );
}

export function ViewStage({
  projectId,
  viewId,
  patch,
  evaluation,
  loading,
}: {
  projectId: string;
  viewId: string;
  patch: Patch;
  evaluation: Evaluation | undefined;
  loading: boolean;
}) {
  const visuals = patch.nodes
    .filter((node) => isVisual(node.type))
    .filter((node) => evaluation?.nodes[node.id]?.status !== "hidden")
    .sort((left, right) => left.y - right.y || left.x - right.x);
  const warnings = evaluation?.warnings ?? [];
  const errors = evaluation?.errors ?? [];

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-6">
      {loading && !evaluation ? (
        <p className="text-muted-foreground text-sm">Loading</p>
      ) : null}
      {evaluation?.route.page === "unknown" ? (
        <p className="text-muted-foreground text-sm">
          This page is not in the view.
        </p>
      ) : null}
      {warnings.map((notice) => (
        <p key={notice} className="text-muted-foreground text-sm">
          {notice}
        </p>
      ))}
      {errors.map((notice) => (
        <p key={notice} className="text-destructive text-sm">
          {notice}
        </p>
      ))}
      {visuals.map((node) => {
        const nodeEvaluation = evaluation?.nodes[node.id];
        if (!nodeEvaluation || nodeEvaluation.status === "hidden") return null;
        return (
          <VisualBlock
            key={node.id}
            projectId={projectId}
            viewId={viewId}
            node={node}
            evaluation={nodeEvaluation}
          />
        );
      })}
      {evaluation && visuals.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          Nothing on this page yet.
        </p>
      ) : null}
    </div>
  );
}
