import z from "zod";
import { ApiAccessScopeWithOptionalApiKeyId } from "../server";

export const RateLimitResource = z.enum([
  "ingestion",
  "media-upload",
  "public-api",
  "public-api-legacy",
  "public-api-metrics",
  "public-api-v2-metrics",
  "public-api-daily-metrics-legacy",
  "prompts",
  "legacy-ingestion",
  "datasets",
  "annotation-queues",
  "trace-delete",
  "score-delete",
  "in-app-agent-run",
  "feedback",
  "ai-gateway-feedback",
  "ai-gateway-mcp-oauth",
  "ai-gateway-requests",
  // Points are request body bytes, not requests.
  "ai-gateway-request-bytes",
  // Coupon code checks on the self-serve redemption page, per organization.
  "coupon-redemption",
  // Report Markdown/ZIP exports from the web UI, per organization.
  "report-export",
]);

/** RateLimitScope is what a rate limit check reads of the caller: its organization, plan and overrides. */
export type RateLimitScope = Pick<
  ApiAccessScopeWithOptionalApiKeyId,
  "orgId" | "plan" | "rateLimitOverrides"
> &
  Partial<ApiAccessScopeWithOptionalApiKeyId>;

// result of the rate limit check.
export type RateLimitResult = {
  resource: z.infer<typeof RateLimitResource>;
  points: number;
  scope: RateLimitScope;

  // from rate-limiter-flexible
  remainingPoints: number;
  msBeforeNext: number;
  consumedPoints: number;
  isFirstInDuration: boolean;
};

export const RateLimitConfig = z.object({
  points: z.number().nullish(),
  durationInSec: z.number().nullish(),
  resource: RateLimitResource,
});

export const CloudConfigRateLimit = z.array(RateLimitConfig);
