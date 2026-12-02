import { GATEWAY_GROUP_SPEND_DIMENSION } from "@/src/features/ai-gateway/constants/gatewayGroupSpendDimension";
import type { RouterInputs } from "@/src/utils/api";

/**
 * Each tab lists spend budgets for one subject type; selecting rows filters the
 * spend chart. `subject` is what a budget on the tab caps, `defaultSubject` is
 * which organization default applies when unset, and `scope` is its server scope.
 */
export const GATEWAY_SPEND_TABS = {
  users: {
    label: "Users",
    column: "aiGatewayKeyOwnerUserId",
    subject: "user",
    defaultSubject: "user",
    scope: "USER",
    tableName: "gatewayUserBudgets",
  },
  groups: {
    label: "Groups",
    column: GATEWAY_GROUP_SPEND_DIMENSION,
    subject: "group",
    defaultSubject: "user",
    scope: "GROUP",
    tableName: "gatewayGroupBudgets",
  },
  apiKeys: {
    label: "API keys",
    column: "aiGatewayKeyId",
    subject: "key",
    defaultSubject: "key",
    scope: "API_KEY",
    tableName: "gatewayKeyBudgets",
  },
} as const satisfies Record<
  string,
  {
    label: string;
    column: string;
    subject: "key" | "user" | "group";
    defaultSubject: "key" | "user";
    scope: RouterInputs["aiGateway"]["setSpendLimits"]["scope"];
    tableName: string;
  }
>;

export type GatewaySpendTab = keyof typeof GATEWAY_SPEND_TABS;
