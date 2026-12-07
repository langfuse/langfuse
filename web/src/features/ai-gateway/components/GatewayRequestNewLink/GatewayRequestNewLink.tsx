import { ArrowUpRight } from "@langfuse/icons";
import { cva } from "class-variance-authority";

import {
  buildGatewayFeatureRequestUrl,
  type GatewayFeatureRequestKind,
} from "@/src/features/ai-gateway/fns/buildGatewayFeatureRequestUrl";

const REQUEST_ARIA_LABELS: Record<GatewayFeatureRequestKind, string> = {
  provider: "Request new provider",
  guardrail: "Request new guardrail",
};

const linkVariants = cva(
  "focus-visible:ring-ring inline-flex shrink-0 items-center rounded-sm whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden",
  {
    variants: {
      variant: {
        default: "text-muted-foreground hover:text-foreground gap-1 text-xs",
        inline: "text-foreground hover:text-foreground/80 gap-0.5",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export type GatewayRequestNewLinkProps = {
  kind: GatewayFeatureRequestKind;
  label?: string;
  variant?: "default" | "inline";
};

/** Opens a prefilled GitHub feature-request issue for a new AI Gateway provider or guardrail. */
export function GatewayRequestNewLink({
  kind,
  label,
  variant = "default",
}: GatewayRequestNewLinkProps) {
  const text = label ?? "Request new";

  return (
    <a
      href={buildGatewayFeatureRequestUrl(kind)}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label ? undefined : REQUEST_ARIA_LABELS[kind]}
      className={linkVariants({ variant })}
    >
      <span
        className={
          variant === "inline" ? "underline underline-offset-2" : undefined
        }
      >
        {text}
      </span>
      <ArrowUpRight size="sm" aria-hidden />
    </a>
  );
}
