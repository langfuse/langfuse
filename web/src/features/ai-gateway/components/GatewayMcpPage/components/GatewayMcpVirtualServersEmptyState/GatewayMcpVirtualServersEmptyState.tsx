import { Plus } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { GatewayPlaceholder } from "@/src/features/ai-gateway/components/GatewayPlaceholder/GatewayPlaceholder";
import { GatewayFanOutDiagram } from "@/src/features/ai-gateway/components/GatewayFanOutDiagram/GatewayFanOutDiagram";
import diagramStyles from "@/src/features/ai-gateway/components/GatewayFanOutDiagram/gatewayFanOutDiagram.module.css";
import { GATEWAY_SETUP_DOCS_URL } from "@/src/features/ai-gateway/constants/gatewayDocsUrls";
import { GATEWAY_TRAFFIC_SOURCES } from "@/src/features/ai-gateway/constants/gatewayTrafficSources";
import { buildGatewayMcpDiagramPills } from "@/src/features/ai-gateway/fns/buildGatewayMcpDiagramPills";
import { formatVirtualMcpToolName } from "@/src/features/ai-gateway/fns/formatVirtualMcpToolName";
import { cn } from "@/src/utils/tailwind";

const SAMPLE_VIRTUAL_TOOLS = [
  formatVirtualMcpToolName("github", "search_issues"),
  formatVirtualMcpToolName("linear", "list_issues"),
  formatVirtualMcpToolName("notion", "search"),
  formatVirtualMcpToolName("sentry", "search_issues"),
] as const;

/** Upstream MCP servers the sample tools come from, drawn as brand pills like the MCP traffic diagram. */
const SAMPLE_TARGETS = buildGatewayMcpDiagramPills([
  "github",
  "linear",
  "notion",
  "sentry",
]);

const TARGETS_FOOTER_LABEL = "and any remote MCP server";

/** Same canvas and hub height as the MCP traffic diagram, so the client chips line up with it. */
const CANVAS = { width: 1000, height: 320, hubY: 160 };

const CARD = { x: 440, width: 220, height: 180, paddingX: 20 };

/** The dashed fan-out to the upstream servers starts at the card's right edge, level with its center. */
const FAN_OUT = { x: CARD.x + CARD.width, y: CANVAS.hubY, rowSpacing: 56 };

const TARGET_PILL = {
  x: 760,
  width: 156,
  height: 36,
  rx: 6,
  paddingX: 12,
  iconPx: 20,
  iconGap: 10,
};

export type GatewayMcpVirtualServersEmptyStateProps =
  | {
      mode: "manage";
      createHref: string;
    }
  | {
      mode: "readOnly";
    };

/** Shown on the Virtual servers tab until the organization creates a virtual MCP server. */
export function GatewayMcpVirtualServersEmptyState(
  props: GatewayMcpVirtualServersEmptyStateProps,
) {
  const description =
    props.mode === "manage"
      ? "A virtual server bundles hand-picked tools from your MCP servers into one endpoint. Give an agent exactly the tools it needs, like read-only Linear and Sentry for a support agent."
      : "A virtual server bundles hand-picked tools from your MCP servers into one endpoint. Ask your organization admin to create one.";

  return (
    <GatewayPlaceholder.Frame
      title="No virtual servers yet"
      description={description}
    >
      <GatewayPlaceholder.Actions>
        <Button
          variant="outline"
          text="Setup guide"
          href={GATEWAY_SETUP_DOCS_URL}
        />
        {props.mode === "manage" ? (
          <Button
            icon={Plus}
            text="Create virtual server"
            href={props.createHref}
          />
        ) : null}
      </GatewayPlaceholder.Actions>

      <GatewayPlaceholder.Diagram>
        <VirtualServersEmptyDiagram />
      </GatewayPlaceholder.Diagram>
    </GatewayPlaceholder.Frame>
  );
}

function VirtualServersEmptyDiagram() {
  const cardY = CANVAS.hubY - CARD.height / 2;
  const textX = CARD.x + CARD.paddingX;

  return (
    <svg
      viewBox={`0 0 ${CANVAS.width} ${CANVAS.height}`}
      fill="none"
      aria-hidden="true"
      className="text-foreground block h-auto w-full overflow-visible"
    >
      {/* Client chips curving into the virtual server card */}
      <GatewayFanOutDiagram.SourceChips
        sources={GATEWAY_TRAFFIC_SOURCES}
        fanInX={CARD.x}
      />

      {/* Outgoing dashed curves from the virtual server card to upstream servers */}
      {SAMPLE_TARGETS.map((target, index) => {
        const y = targetRowY(index);
        return (
          <path
            key={target.id}
            d={fanOutPath(y, TARGET_PILL.x)}
            strokeWidth={1.25}
            strokeDasharray="3 4"
            className="stroke-foreground-tertiary opacity-70"
          />
        );
      })}
      <path
        d={fanOutPath(targetRowY(SAMPLE_TARGETS.length), TARGET_PILL.x - 6)}
        strokeWidth={1.25}
        strokeDasharray="3 4"
        className="stroke-foreground-tertiary opacity-40"
      />

      {/* Center virtual server card */}
      <rect
        x={CARD.x}
        y={cardY}
        width={CARD.width}
        height={CARD.height}
        rx={10}
        className={cn("fill-popover", diagramStyles.chip)}
      />
      <text
        x={textX}
        y={cardY + 24}
        fontSize={11}
        className="fill-muted-foreground font-sans"
      >
        Virtual server
      </text>
      <text
        x={textX}
        y={cardY + 48}
        fontSize={14}
        className="fill-foreground font-sans font-bold"
      >
        support-tools
      </text>
      {SAMPLE_VIRTUAL_TOOLS.map((tool, index) => (
        <text
          key={tool}
          x={textX}
          y={cardY + 76 + index * 24}
          fontSize={11.5}
          className="fill-foreground-secondary font-mono"
        >
          {tool}
        </text>
      ))}

      {/* Right target MCP server pills */}
      {SAMPLE_TARGETS.map((target, index) => {
        const y = targetRowY(index);
        const Logo = target.icon;
        return (
          <g key={target.id}>
            <rect
              x={TARGET_PILL.x}
              y={y - TARGET_PILL.height / 2}
              width={TARGET_PILL.width}
              height={TARGET_PILL.height}
              rx={TARGET_PILL.rx}
              className={cn("fill-popover", diagramStyles.chip)}
            />
            <g className={target.iconClassName}>
              <Logo
                size="lg"
                x={TARGET_PILL.x + TARGET_PILL.paddingX}
                y={y - TARGET_PILL.iconPx / 2}
              />
            </g>
            <text
              x={
                TARGET_PILL.x +
                TARGET_PILL.paddingX +
                TARGET_PILL.iconPx +
                TARGET_PILL.iconGap
              }
              y={y}
              dominantBaseline="central"
              fontSize={13}
              className="fill-foreground-secondary font-mono"
            >
              {target.label}
            </text>
          </g>
        );
      })}
      <text
        x={TARGET_PILL.x}
        y={targetRowY(SAMPLE_TARGETS.length)}
        dominantBaseline="central"
        fontSize={13}
        className="fill-foreground-secondary font-mono"
      >
        {TARGETS_FOOTER_LABEL}
      </text>
    </svg>
  );
}

/** Vertical center of a right-hand row; the footer label is the row after the last pill. */
function targetRowY(index: number) {
  const rowCount = SAMPLE_TARGETS.length + 1;
  return FAN_OUT.y + (index - (rowCount - 1) / 2) * FAN_OUT.rowSpacing;
}

function fanOutPath(y: number, endX: number) {
  return `M${FAN_OUT.x} ${FAN_OUT.y}C${FAN_OUT.x + 50} ${FAN_OUT.y} ${FAN_OUT.x + 60} ${y} ${endX} ${y}`;
}
