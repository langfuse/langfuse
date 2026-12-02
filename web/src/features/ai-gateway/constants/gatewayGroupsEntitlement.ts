/** Entitlement required for organization groups across Langfuse (matches `groupsRouter` and SCIM `/Groups`). */
export const GATEWAY_GROUPS_ENTITLEMENT = "admin-api" as const;

export const GATEWAY_GROUPS_ENTITLEMENT_REASON =
  "Groups are available on the Enterprise plan. Upgrade to use them.";
