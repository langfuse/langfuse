/** What a spend limit caps, with the subject it applies to. One variant per subject-bearing `GatewaySpendLimitScope`. */
export type GatewaySpendLimitScope =
  | { type: "API_KEY"; apiKeyId: string }
  | { type: "USER"; userId: string }
  | { type: "GROUP"; groupId: string }
  | { type: "GROUP_MEMBER_DEFAULT"; groupId: string };

/** The limit's columns for a scope: the scope and its subject column. */
export function toScopeColumns(scope: GatewaySpendLimitScope) {
  switch (scope.type) {
    case "API_KEY":
      return { scope: scope.type, apiKeyId: scope.apiKeyId };
    case "USER":
      return { scope: scope.type, userId: scope.userId };
    case "GROUP":
    case "GROUP_MEMBER_DEFAULT":
      return { scope: scope.type, groupId: scope.groupId };
  }
}

/** The scope capping one key, user, or group, by its id. */
export function toSpendLimitScope(
  type: GatewaySpendLimitScope["type"],
  subjectId: string,
): GatewaySpendLimitScope {
  switch (type) {
    case "API_KEY":
      return { type, apiKeyId: subjectId };
    case "USER":
      return { type, userId: subjectId };
    case "GROUP":
    case "GROUP_MEMBER_DEFAULT":
      return { type, groupId: subjectId };
  }
}
