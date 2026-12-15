import type { ReactNode } from "react";

import {
  Banner,
  type BannerAction,
} from "@/src/components/design-system/Banner/Banner";
import { GATEWAY_BUDGETS_DOCS_URL } from "@/src/features/ai-gateway/constants/gatewayDocsUrls";
import { GATEWAY_PAGE_SLUGS } from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import { formatGatewaySpendBudgetResetsAt } from "@/src/features/ai-gateway/fns/formatGatewaySpendBudgetResetsAt";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";
import type { RouterOutputs } from "@/src/utils/api";

const ABOUT_BUDGETS_ACTION: BannerAction = {
  text: "About budgets",
  href: GATEWAY_BUDGETS_DOCS_URL,
};

export type GatewayBudgetExceededBannerProps = {
  organizationId: string;
  page: "overview" | "budgets" | "apiKeys";
  canManageGateway: boolean;
  exceeded: NonNullable<
    RouterOutputs["aiGateway"]["getBudgetStatus"]["exceeded"]
  >;
};

export function GatewayBudgetExceededBanner({
  organizationId,
  page,
  canManageGateway,
  exceeded,
}: GatewayBudgetExceededBannerProps) {
  const { title, body, actions } = describeExceededBanner({
    organizationId,
    page,
    canManageGateway,
    exceeded,
  });

  return (
    <Banner variant="warning" title={title} actions={actions}>
      {body}
    </Banner>
  );
}

function describeExceededBanner({
  organizationId,
  page,
  canManageGateway,
  exceeded,
}: GatewayBudgetExceededBannerProps): {
  title: string;
  body: ReactNode;
  actions: BannerAction[];
} {
  switch (exceeded.scope) {
    case "ORGANIZATION":
      return describeOrganizationBudget({
        organizationId,
        page,
        canManageGateway,
        resetsAt: formatGatewaySpendBudgetResetsAt(exceeded.interval),
      });
    case "GROUP":
      return describeGroupBudget(
        exceeded.groupName,
        formatGatewaySpendBudgetResetsAt(exceeded.interval),
      );
    case "USER":
      return describeUserBudget(
        formatGatewaySpendBudgetResetsAt(exceeded.interval),
      );
    case "API_KEY":
      return describeApiKeyBudget({
        organizationId,
        page,
        exceededCount: exceeded.exceededCount,
        key: exceeded.key,
      });
  }
}

function describeOrganizationBudget({
  organizationId,
  page,
  canManageGateway,
  resetsAt,
}: {
  organizationId: string;
  page: GatewayBudgetExceededBannerProps["page"];
  canManageGateway: boolean;
  resetsAt: string | undefined;
}) {
  if (canManageGateway) {
    const actions: BannerAction[] =
      page === "budgets"
        ? [ABOUT_BUDGETS_ACTION]
        : [
            {
              text: "Manage budget",
              href: buildGatewayPagePath(
                organizationId,
                GATEWAY_PAGE_SLUGS.budgets,
              ),
            },
            ABOUT_BUDGETS_ACTION,
          ];
    const body = resetsAt
      ? `AI Gateway requests in this organization are rejected until the budget resets on ${resetsAt}. Increase or remove the budget to resume traffic sooner.`
      : "AI Gateway requests in this organization are rejected until you increase or remove the budget.";

    return {
      title: "Organization budget reached",
      body,
      actions,
    };
  }

  const body = resetsAt
    ? `AI Gateway requests are rejected until the organization budget resets on ${resetsAt}. Contact an organization admin to increase the budget sooner.`
    : "AI Gateway requests are rejected because the organization budget has been reached. Contact an organization admin to increase or remove the budget.";

  return {
    title: "Organization budget reached",
    body,
    actions: [ABOUT_BUDGETS_ACTION],
  };
}

function describeGroupBudget(groupName: string, resetsAt: string | undefined) {
  const ending = resetsAt
    ? ` are rejected until the group budget resets on ${resetsAt}. Contact an organization admin to reset or increase it sooner.`
    : " are rejected until an organization admin resets or increases the group budget.";

  return {
    title: "Group budget reached",
    body: (
      <>
        Requests from members of &quot;
        <span className="ph-no-capture">{groupName}</span>
        &quot;{ending}
      </>
    ),
    actions: [ABOUT_BUDGETS_ACTION],
  };
}

function describeUserBudget(resetsAt: string | undefined) {
  const body = resetsAt
    ? `Requests with your gateway keys are rejected until your budget resets on ${resetsAt}. Contact an organization admin to reset or increase it sooner.`
    : "Requests with your gateway keys are rejected until an organization admin resets or increases your budget.";

  return {
    title: "Your user budget has been reached",
    body,
    actions: [ABOUT_BUDGETS_ACTION],
  };
}

function describeApiKeyBudget({
  organizationId,
  page,
  exceededCount,
  key,
}: {
  organizationId: string;
  page: GatewayBudgetExceededBannerProps["page"];
  exceededCount: number;
  key: Extract<
    GatewayBudgetExceededBannerProps["exceeded"],
    { scope: "API_KEY" }
  >["key"];
}) {
  const actions: BannerAction[] =
    page === "apiKeys"
      ? [ABOUT_BUDGETS_ACTION]
      : [
          {
            text: "View gateway keys",
            href: buildGatewayPagePath(
              organizationId,
              GATEWAY_PAGE_SLUGS.apiKeys,
            ),
          },
          ABOUT_BUDGETS_ACTION,
        ];

  if (!key) {
    return {
      title: `${exceededCount} gateway key budgets reached`,
      body: `Requests with ${exceededCount} of your gateway keys are rejected until their budgets reset or are updated.`,
      actions,
    };
  }

  const resetsAt = formatGatewaySpendBudgetResetsAt(key.interval);
  const ending = getSingleKeyEnding(resetsAt, key.canManageBudget);

  return {
    title: "Gateway key budget reached",
    body: (
      <>
        Requests with &quot;
        <span className="ph-no-capture">{key.name}</span>
        &quot;{ending}
      </>
    ),
    actions,
  };
}

function getSingleKeyEnding(
  resetsAt: string | undefined,
  canManageBudget: boolean,
) {
  if (canManageBudget) {
    return resetsAt
      ? ` are rejected until its budget resets on ${resetsAt}. Reset or increase the budget to resume sooner.`
      : " are rejected until you reset or increase its budget.";
  }

  return resetsAt
    ? ` are rejected until its budget resets on ${resetsAt}. Contact an organization admin to reset or increase it sooner.`
    : " are rejected until an organization admin resets or increases its budget.";
}
