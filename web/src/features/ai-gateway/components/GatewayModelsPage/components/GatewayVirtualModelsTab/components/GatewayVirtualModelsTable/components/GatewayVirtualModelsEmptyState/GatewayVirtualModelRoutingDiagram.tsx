import { Split } from "@langfuse/icons";

import diagramStyles from "@/src/features/ai-gateway/components/GatewayFanOutDiagram/gatewayFanOutDiagram.module.css";
import { GATEWAY_VIRTUAL_MODEL_PREFIX } from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import { providerColorIcons } from "@/src/features/ai-gateway/constants/providerColorIcons";
import { cn } from "@/src/utils/tailwind";

const SOURCE = { x: 24, y: 75, width: 178, height: 34 };
const PRIMARY = { x: 248, width: 204, height: 30 };
const FALLBACK = { x: 528, y: 75, width: 168, height: 30 };
const PRIMARY_TARGETS = [
  { model: "claude-sonnet-4-5", weight: "70%", y: 45 },
  { model: "claude-haiku-4-5", weight: "30%", y: 105 },
] as const;

const SOURCE_RIGHT = SOURCE.x + SOURCE.width;
const LEFT_BEND_X = (SOURCE_RIGHT + PRIMARY.x) / 2;
const PRIMARY_RIGHT = PRIMARY.x + PRIMARY.width;
const RIGHT_BEND_X = (PRIMARY_RIGHT + FALLBACK.x) / 2;

const AnthropicIcon = providerColorIcons.ANTHROPIC;
const BedrockIcon = providerColorIcons.BEDROCK;

/** Illustration: a virtual model load-balancing across models and falling back to another provider on error. */
export function GatewayVirtualModelRoutingDiagram() {
  return (
    <svg
      viewBox="0 0 720 150"
      fill="none"
      className="h-full w-full overflow-visible"
      aria-hidden="true"
    >
      {PRIMARY_TARGETS.map(({ model, weight, y }, index) => {
        const incoming = `M${SOURCE_RIGHT} ${SOURCE.y}C${LEFT_BEND_X} ${SOURCE.y},${LEFT_BEND_X} ${y},${PRIMARY.x} ${y}`;
        const fallbackLine = `M${PRIMARY_RIGHT} ${y}C${RIGHT_BEND_X} ${y},${RIGHT_BEND_X} ${FALLBACK.y},${FALLBACK.x} ${FALLBACK.y}`;
        return (
          <g key={model}>
            <path
              d={incoming}
              strokeWidth={1}
              className="stroke-foreground-tertiary"
            />
            <path
              d={incoming}
              pathLength={100}
              strokeWidth={2}
              strokeLinecap="round"
              className={cn("stroke-muted-foreground", diagramStyles.pulse)}
              style={{ animationDelay: `${index * -1.4}s` }}
            />
            <path
              d={fallbackLine}
              strokeWidth={1}
              strokeDasharray="3 3"
              className="stroke-foreground-tertiary opacity-75"
            />
            <rect
              x={PRIMARY.x}
              y={y - PRIMARY.height / 2}
              width={PRIMARY.width}
              height={PRIMARY.height}
              rx={5}
              className={cn("fill-popover", diagramStyles.chip)}
            />
            <AnthropicIcon size="sm" x={PRIMARY.x + 10} y={y - 6} />
            <text
              x={PRIMARY.x + 28}
              y={y}
              dominantBaseline="central"
              fontSize={10.5}
              className="fill-foreground-secondary font-mono"
            >
              {model}
            </text>
            <text
              x={PRIMARY.x + PRIMARY.width - 10}
              y={y}
              textAnchor="end"
              dominantBaseline="central"
              fontSize={10}
              className="fill-muted-foreground font-mono"
            >
              {weight}
            </text>
          </g>
        );
      })}

      {/* "on error" label centered on the dashed fallback curves */}
      <rect
        x={RIGHT_BEND_X - 24}
        y={FALLBACK.y - 8}
        width={48}
        height={16}
        rx={4}
        className="fill-muted dark:fill-surface-sunken"
      />
      <text
        x={RIGHT_BEND_X}
        y={FALLBACK.y}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={9.5}
        className="fill-muted-foreground"
      >
        on error
      </text>

      {/* Fallback target chip */}
      <rect
        x={FALLBACK.x}
        y={FALLBACK.y - FALLBACK.height / 2}
        width={FALLBACK.width}
        height={FALLBACK.height}
        rx={5}
        className={cn("fill-popover", diagramStyles.chip)}
      />
      <BedrockIcon size="sm" x={FALLBACK.x + 10} y={FALLBACK.y - 6} />
      <text
        x={FALLBACK.x + 28}
        y={FALLBACK.y}
        dominantBaseline="central"
        fontSize={10.5}
        className="fill-foreground-secondary font-mono"
      >
        claude-sonnet-4-5
      </text>

      {/* Virtual model source chip */}
      <rect
        x={SOURCE.x}
        y={SOURCE.y - SOURCE.height / 2}
        width={SOURCE.width}
        height={SOURCE.height}
        rx={5}
        className={cn("fill-popover", diagramStyles.chip)}
      />
      <rect
        x={SOURCE.x + 8}
        y={SOURCE.y - 11}
        width={22}
        height={22}
        rx={4}
        className="fill-foreground"
      />
      <Split
        size="sm"
        color="inherit"
        __rawClassName="text-background"
        x={SOURCE.x + 13}
        y={SOURCE.y - 6}
      />
      <text
        x={SOURCE.x + 38}
        y={SOURCE.y}
        dominantBaseline="central"
        fontSize={10.5}
        className="fill-foreground-secondary font-mono"
      >
        {`${GATEWAY_VIRTUAL_MODEL_PREFIX}support-chat`}
      </text>
    </svg>
  );
}
