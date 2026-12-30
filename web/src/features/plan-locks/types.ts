import { type Entitlement, type EntitlementLimit } from "@langfuse/shared";
import { type CloudPlan } from "@/src/ee/features/billing/constants/pricingPlans";

/** A plan-gated feature or limit the UI shows locked. */
export type LockId =
  | "annotation-queues"
  | "alerts"
  | "members"
  | "data-history"
  | "project-roles"
  | "data-retention"
  | "protected-labels"
  | "admin-api"
  | "spend-alerts"
  | "groups"
  | "sso"
  | "verified-domains"
  | "blob-exports"
  | "audit-logs"
  | "external-media";

/** What the plan gates: a feature it has or lacks, or a limit on how many or how far back. */
export type LockRule =
  | {
      kind: "feature";
      entitlement: Entitlement;
      /** The plan the prompt names, in place of the lowest plan with the entitlement. */
      soldOn?: CloudPlan;
    }
  /** "count" blocks at the limit (no room for one more); "range" blocks past it (a longer range than the plan keeps). */
  | { kind: "limit"; limit: EntitlementLimit; blocks: "count" | "range" };

/** How a lock reads for one user, on one plan, at one usage. */
export type LockState =
  | { kind: "open" }
  | { kind: "usage"; used: number; max: number }
  | { kind: "role" }
  /** Off Cloud, locked by the instance's licence; or a limit no plan above lifts, with its usage. */
  | { kind: "unavailable"; limit?: { used: number; max: number } }
  | {
      kind: "plan";
      liftingPlan: CloudPlan;
      via: "upgrade" | "talkToUs" | "askOwner";
      /** The limit's usage, for a limit; absent for a feature. */
      limit?: { used: number; max: number };
    };
