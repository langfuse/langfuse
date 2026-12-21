import { Plus } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { GatewayPlaceholder } from "@/src/features/ai-gateway/components/GatewayPlaceholder/GatewayPlaceholder";
import diagramStyles from "@/src/features/ai-gateway/components/GatewayFanOutDiagram/gatewayFanOutDiagram.module.css";
import { GATEWAY_SETUP_DOCS_URL } from "@/src/features/ai-gateway/constants/gatewayDocsUrls";
import { formatVirtualMcpToolName } from "@/src/features/ai-gateway/fns/formatVirtualMcpToolName";
import { cn } from "@/src/utils/tailwind";

const SAMPLE_SOURCES = ["Claude Code", "Your agents"] as const;

const SAMPLE_VIRTUAL_TOOLS = [
  formatVirtualMcpToolName("linear", "list_issues"),
  formatVirtualMcpToolName("linear", "get_issue"),
  formatVirtualMcpToolName("sentry", "search_issues"),
  formatVirtualMcpToolName("internal-docs", "search_docs"),
] as const;

const SAMPLE_TARGETS = [
  {
    id: "linear",
    initials: "LI",
    label: "linear",
    badgeClassName: "bg-light-violet text-dark-violet",
  },
  {
    id: "sentry",
    initials: "SE",
    label: "sentry",
    badgeClassName: "bg-light-yellow text-dark-yellow",
  },
  {
    id: "internal-docs",
    initials: "ID",
    label: "internal-docs",
    badgeClassName: "bg-light-blue text-dark-blue",
  },
] as const;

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
  return (
    <div
      className="mx-auto flex w-full max-w-3xl items-center justify-center py-4"
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 820 260"
        fill="none"
        className="text-foreground block h-auto w-full overflow-visible"
      >
        {/* Incoming solid curves from clients into the virtual server card */}
        <path
          d="M206 94C254 94 256 122 294 122"
          strokeWidth={1.25}
          className="stroke-foreground-tertiary"
        />
        <path
          d="M206 166C254 166 256 138 294 138"
          strokeWidth={1.25}
          className="stroke-foreground-tertiary"
        />

        {/* Outgoing dashed curves from the virtual server card to upstream servers */}
        <path
          d="M524 130C562 130 568 58 608 58"
          strokeWidth={1.25}
          strokeDasharray="3 4"
          className="stroke-foreground-tertiary opacity-70"
        />
        <path
          d="M524 130H608"
          strokeWidth={1.25}
          strokeDasharray="3 4"
          className="stroke-foreground-tertiary opacity-70"
        />
        <path
          d="M524 130C562 130 568 202 608 202"
          strokeWidth={1.25}
          strokeDasharray="3 4"
          className="stroke-foreground-tertiary opacity-70"
        />

        {/* Left source chips */}
        {SAMPLE_SOURCES.map((source, index) => {
          const y = index === 0 ? 94 : 166;
          return (
            <g key={source}>
              <rect
                x={62}
                y={y - 18}
                width={144}
                height={36}
                rx={7}
                className={cn("fill-popover", diagramStyles.chip)}
              />
              <text
                x={76}
                y={y}
                dominantBaseline="central"
                fontSize={13}
                className="fill-foreground-secondary font-sans"
              >
                {source}
              </text>
            </g>
          );
        })}

        {/* Center virtual server card */}
        <rect
          x={294}
          y={40}
          width={230}
          height={180}
          rx={10}
          className={cn("fill-popover", diagramStyles.chip)}
        />
        <text
          x={314}
          y={64}
          fontSize={11}
          className="fill-muted-foreground font-sans"
        >
          Virtual server
        </text>
        <text
          x={314}
          y={88}
          fontSize={14}
          className="fill-foreground font-sans font-bold"
        >
          support-tools
        </text>
        {SAMPLE_VIRTUAL_TOOLS.map((tool, index) => (
          <text
            key={tool}
            x={314}
            y={116 + index * 24}
            fontSize={11.5}
            className="fill-foreground-secondary font-mono"
          >
            {tool}
          </text>
        ))}

        {/* Right target MCP server pills */}
        {SAMPLE_TARGETS.map((target, index) => {
          const y = 58 + index * 72;
          return (
            <g key={target.id}>
              <rect
                x={608}
                y={y - 19}
                width={168}
                height={38}
                rx={7}
                className={cn("fill-popover", diagramStyles.chip)}
              />
              <foreignObject x={618} y={y - 11} width={22} height={22}>
                <div
                  className={cn(
                    "flex size-5.5 items-center justify-center rounded font-mono text-[10px] font-bold",
                    target.badgeClassName,
                  )}
                >
                  {target.initials}
                </div>
              </foreignObject>
              <text
                x={648}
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
      </svg>
    </div>
  );
}
