import { GATEWAY_RATE_LIMIT_CALLER_SCOPE_LABELS } from "@/src/features/ai-gateway/constants/gatewayRateLimits";
import type {
  GatewayRateLimitCallerScope,
  GatewayRateLimitModelScope,
} from "@/src/features/ai-gateway/types/gatewayRateLimit";
import { assertUnreachable } from "@/src/utils/types";

export type GatewayRateLimitSummarySegment = {
  text: string;
  bold: boolean;
};

/**
 * Builds the plain-English summary sentence shown at the bottom of the rate
 * limit dialog, e.g. "Each API key can send 120 requests per minute to each
 * model, across all models."
 */
export function formatGatewayRateLimitSummary(params: {
  callerScope: GatewayRateLimitCallerScope;
  modelScope: GatewayRateLimitModelScope;
  requestsPerMinute: number | null;
  modelPatterns: readonly string[];
}): GatewayRateLimitSummarySegment[] {
  const callerText = GATEWAY_RATE_LIMIT_CALLER_SCOPE_LABELS[params.callerScope];
  const rateText = formatRateText(params.requestsPerMinute);
  const patternsSummary = formatPatternsSummary(params.modelPatterns);

  const prefix: GatewayRateLimitSummarySegment[] = [
    { text: callerText, bold: true },
    { text: " can send ", bold: false },
    { text: rateText, bold: true },
  ];

  switch (params.modelScope) {
    case "per_model":
      return [
        ...prefix,
        { text: " to ", bold: false },
        { text: "each model", bold: true },
        {
          text:
            patternsSummary === null
              ? ", across all models."
              : ` matching ${patternsSummary}.`,
          bold: false,
        },
      ];
    case "per_connection":
      return [
        ...prefix,
        { text: " to ", bold: false },
        { text: "each connection", bold: true },
        {
          text:
            patternsSummary === null
              ? ", across all models."
              : `, for models matching ${patternsSummary}.`,
          bold: false,
        },
      ];
    case "shared":
      if (patternsSummary === null) {
        return [
          ...prefix,
          { text: " across ", bold: false },
          { text: "all models together", bold: true },
          { text: ".", bold: false },
        ];
      }
      return [
        ...prefix,
        { text: " across ", bold: false },
        { text: "all matching models together", bold: true },
        { text: ` (${patternsSummary}).`, bold: false },
      ];
    default:
      return assertUnreachable(params.modelScope);
  }
}

function formatRateText(requestsPerMinute: number | null): string {
  if (
    requestsPerMinute === null ||
    !Number.isFinite(requestsPerMinute) ||
    requestsPerMinute < 1
  ) {
    return "… requests per minute";
  }
  const unit = requestsPerMinute === 1 ? "request" : "requests";
  return `${requestsPerMinute.toLocaleString("en-US")} ${unit} per minute`;
}

function formatPatternsSummary(patterns: readonly string[]): string | null {
  if (patterns.length === 0) return null;
  if (patterns.length === 1 && patterns[0] === "*") return null;
  if (patterns.length <= 2) return patterns.join(", ");
  return `${patterns.slice(0, 2).join(", ")} (+${patterns.length - 2} more)`;
}
