import { type LockId, type LockRule } from "@/src/features/plan-locks/types";

/** Every plan lock the UI shows, by what gates it. */
export const locks = {
  "annotation-queues": {
    kind: "limit",
    limit: "annotation-queue-count",
    blocks: "count",
  },
  alerts: { kind: "limit", limit: "monitor-count", blocks: "count" },
  members: {
    kind: "limit",
    limit: "organization-member-count",
    blocks: "count",
  },
  "data-history": {
    kind: "limit",
    limit: "data-access-days",
    blocks: "range",
  },
  "project-roles": { kind: "feature", entitlement: "rbac-project-roles" },
  "data-retention": { kind: "feature", entitlement: "data-retention" },
  "protected-labels": {
    kind: "feature",
    entitlement: "prompt-protected-labels",
  },
  // The code opens these on Pro + Teams; the docs sell them on Enterprise, and the prompts follow the docs.
  "admin-api": {
    kind: "feature",
    entitlement: "admin-api",
    soldOn: "cloud:enterprise",
  },
  groups: {
    kind: "feature",
    entitlement: "admin-api",
    soldOn: "cloud:enterprise",
  },
  "spend-alerts": { kind: "feature", entitlement: "cloud-spend-alerts" },
  sso: {
    kind: "feature",
    entitlement: "cloud-multi-tenant-sso",
  },
  "verified-domains": {
    kind: "feature",
    entitlement: "cloud-multi-tenant-sso",
  },
  "blob-exports": { kind: "feature", entitlement: "scheduled-blob-exports" },
  "audit-logs": { kind: "feature", entitlement: "audit-logs" },
  "external-media": { kind: "feature", entitlement: "external-media-storage" },
} as const satisfies Record<LockId, LockRule>;
