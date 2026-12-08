import { Split } from "@langfuse/icons";

import diagramStyles from "@/src/features/ai-gateway/components/GatewayFanOutDiagram/gatewayFanOutDiagram.module.css";
import { GATEWAY_VIRTUAL_MODEL_PREFIX } from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import { cn } from "@/src/utils/tailwind";

const SOURCE = { x: 24, y: 80, width: 174, height: 34 };
const TARGET = { x: 266, width: 180, height: 26 };
const TARGETS = [
  { model: "claude-sonnet-4-5", meta: "70%", y: 34, fallback: false },
  { model: "gpt-5", meta: "30%", y: 80, fallback: false },
  { model: "gpt-4.1", meta: "fallback", y: 126, fallback: true },
] as const;

const SOURCE_RIGHT = SOURCE.x + SOURCE.width;
const BEND_X = (SOURCE_RIGHT + TARGET.x) / 2;

/** Illustration: one virtual model splitting traffic by weight with a fallback step. */
export function GatewayVirtualModelRoutingDiagram() {
  return (
    <svg
      viewBox="0 0 470 160"
      fill="none"
      className="h-full w-full overflow-visible"
      aria-hidden="true"
    >
      {TARGETS.map(({ model, meta, y, fallback }, index) => {
        const connector = `M${SOURCE_RIGHT} ${SOURCE.y}C${BEND_X} ${SOURCE.y},${BEND_X} ${y},${TARGET.x} ${y}`;
        return (
          <g key={model}>
            <path
              d={connector}
              strokeWidth={0.9}
              strokeDasharray={fallback ? "3 3" : undefined}
              className="stroke-foreground-tertiary"
            />
            {!fallback ? (
              <path
                d={connector}
                pathLength={100}
                strokeWidth={1.8}
                strokeLinecap="round"
                className={cn("stroke-muted-foreground", diagramStyles.pulse)}
                style={{ animationDelay: `${index * -1.4}s` }}
              />
            ) : null}
            <rect
              x={TARGET.x}
              y={y - TARGET.height / 2}
              width={TARGET.width}
              height={TARGET.height}
              rx={5}
              className={cn("fill-popover", diagramStyles.chip)}
            />
            <text
              x={TARGET.x + 10}
              y={y}
              dominantBaseline="central"
              fontSize={10.5}
              className="fill-foreground-secondary font-mono"
            >
              {model}
            </text>
            <text
              x={TARGET.x + TARGET.width - 10}
              y={y}
              textAnchor="end"
              dominantBaseline="central"
              fontSize={10}
              className="fill-muted-foreground font-mono"
            >
              {meta}
            </text>
          </g>
        );
      })}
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
