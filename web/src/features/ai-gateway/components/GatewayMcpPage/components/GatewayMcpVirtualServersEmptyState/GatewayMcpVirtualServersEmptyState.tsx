import { GatewayPlaceholder } from "@/src/features/ai-gateway/components/GatewayPlaceholder/GatewayPlaceholder";

const SAMPLE_SOURCES = ["GH", "LI", "SE"] as const;

/** Empty state for the Virtual servers tab until virtual MCP servers are supported. */
export function GatewayMcpVirtualServersEmptyState() {
  return (
    <GatewayPlaceholder.Frame
      title="Combine servers into one endpoint"
      description="A virtual server bundles selected tools from several servers, for example a “support-agent” server with read-only Linear and Sentry tools. Each gets its own access policy and connect instructions."
    >
      <GatewayPlaceholder.Diagram>
        <div
          className="flex items-center justify-center gap-3 py-4"
          aria-hidden="true"
        >
          <div className="flex flex-col gap-2">
            {SAMPLE_SOURCES.map((initials) => (
              <span
                key={initials}
                className="bg-muted text-foreground flex size-8 items-center justify-center rounded-md border font-mono text-xs font-bold"
              >
                {initials}
              </span>
            ))}
          </div>
          <svg
            width="64"
            height="104"
            viewBox="0 0 64 104"
            fill="none"
            className="text-border-contrast shrink-0"
          >
            <path
              d="M0 16C32 16 32 52 64 52M0 52H64M0 88C32 88 32 52 64 52"
              stroke="currentColor"
              strokeWidth="1.5"
            />
          </svg>
          <span className="bg-primary text-primary-foreground flex size-11 items-center justify-center rounded-lg font-mono text-base font-bold">
            V
          </span>
        </div>
      </GatewayPlaceholder.Diagram>
    </GatewayPlaceholder.Frame>
  );
}
