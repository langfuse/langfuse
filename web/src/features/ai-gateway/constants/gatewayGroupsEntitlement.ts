/** Entitlement required for organization groups across Langfuse (matches `groupsRouter`; the SCIM `/Groups` endpoints additionally require `scim-api`). */
export const GATEWAY_GROUPS_ENTITLEMENT = "admin-api" as const;

export const GATEWAY_GROUPS_ENTITLEMENT_REASON =
  "Groups are available on the Team and Enterprise plans. Upgrade to use them.";
