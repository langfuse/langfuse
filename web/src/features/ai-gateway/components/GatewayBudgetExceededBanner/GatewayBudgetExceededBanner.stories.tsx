import preview from "@/.storybook/preview";
import {
  GatewayBudgetExceededBanner,
  type GatewayBudgetExceededBannerProps,
} from "./GatewayBudgetExceededBanner";

const ORG_ID = "org-1";

const meta = preview.meta({
  component: GatewayBudgetExceededBanner,
});

export const OwnerOrganizationMonthly = meta.story({
  args: {
    organizationId: ORG_ID,
    page: "overview",
    canManageGateway: true,
    exceeded: {
      scope: "ORGANIZATION",
      interval: "MONTHLY",
    },
  },
});

export const OwnerOrganizationNeverResets = meta.story({
  args: {
    organizationId: ORG_ID,
    page: "budgets",
    canManageGateway: true,
    exceeded: {
      scope: "ORGANIZATION",
      interval: "TOTAL",
    },
  },
});

export const MemberOrganizationMonthly = meta.story({
  args: {
    organizationId: ORG_ID,
    page: "overview",
    canManageGateway: false,
    exceeded: {
      scope: "ORGANIZATION",
      interval: "MONTHLY",
    },
  },
});

export const MemberUserWeekly = meta.story({
  args: {
    organizationId: ORG_ID,
    page: "budgets",
    canManageGateway: false,
    exceeded: {
      scope: "USER",
      interval: "WEEKLY",
    },
  },
});

export const MemberKeyAdminManaged = meta.story({
  args: {
    organizationId: ORG_ID,
    page: "budgets",
    canManageGateway: false,
    exceeded: {
      scope: "API_KEY",
      exceededCount: 1,
      key: {
        name: "Claude Code laptop",
        interval: "DAILY",
        canManageBudget: false,
      },
    },
  },
});

export const MemberKeySelfManaged = meta.story({
  args: {
    organizationId: ORG_ID,
    page: "apiKeys",
    canManageGateway: false,
    exceeded: {
      scope: "API_KEY",
      exceededCount: 1,
      key: {
        name: "Local experiments",
        interval: "DAILY",
        canManageBudget: true,
      },
    },
  },
});

export const MemberMultipleKeys = meta.story({
  args: {
    organizationId: ORG_ID,
    page: "overview",
    canManageGateway: false,
    exceeded: {
      scope: "API_KEY",
      exceededCount: 3,
    },
  },
});

const matrixStates: ReadonlyArray<{
  label: string;
  props: GatewayBudgetExceededBannerProps;
}> = [
  {
    label: "Owner / organization (recurring, on Overview)",
    props: {
      organizationId: ORG_ID,
      page: "overview",
      canManageGateway: true,
      exceeded: { scope: "ORGANIZATION", interval: "MONTHLY" },
    },
  },
  {
    label: "Owner / organization (never resets, on Budgets)",
    props: {
      organizationId: ORG_ID,
      page: "budgets",
      canManageGateway: true,
      exceeded: { scope: "ORGANIZATION", interval: "TOTAL" },
    },
  },
  {
    label: "Member / organization (recurring)",
    props: {
      organizationId: ORG_ID,
      page: "overview",
      canManageGateway: false,
      exceeded: { scope: "ORGANIZATION", interval: "MONTHLY" },
    },
  },
  {
    label: "Member / organization (never resets)",
    props: {
      organizationId: ORG_ID,
      page: "overview",
      canManageGateway: false,
      exceeded: { scope: "ORGANIZATION", interval: "TOTAL" },
    },
  },
  {
    label: "Member / user (recurring)",
    props: {
      organizationId: ORG_ID,
      page: "budgets",
      canManageGateway: false,
      exceeded: { scope: "USER", interval: "WEEKLY" },
    },
  },
  {
    label: "Member / user (never resets)",
    props: {
      organizationId: ORG_ID,
      page: "budgets",
      canManageGateway: false,
      exceeded: { scope: "USER", interval: "TOTAL" },
    },
  },
  {
    label: "Member / 1 key (admin-managed, recurring)",
    props: {
      organizationId: ORG_ID,
      page: "budgets",
      canManageGateway: false,
      exceeded: {
        scope: "API_KEY",
        exceededCount: 1,
        key: {
          name: "Claude Code laptop",
          interval: "DAILY",
          canManageBudget: false,
        },
      },
    },
  },
  {
    label: "Member / 1 key (self-managed, never resets, on Gateway keys)",
    props: {
      organizationId: ORG_ID,
      page: "apiKeys",
      canManageGateway: false,
      exceeded: {
        scope: "API_KEY",
        exceededCount: 1,
        key: {
          name: "Local experiments",
          interval: "TOTAL",
          canManageBudget: true,
        },
      },
    },
  },
  {
    label: "Member / multiple keys",
    props: {
      organizationId: ORG_ID,
      page: "overview",
      canManageGateway: false,
      exceeded: { scope: "API_KEY", exceededCount: 3 },
    },
  },
];

export const VariantMatrix = meta.story({
  args: {
    organizationId: ORG_ID,
    page: "overview",
    canManageGateway: true,
    exceeded: { scope: "ORGANIZATION", interval: "MONTHLY" },
  },
  parameters: { controls: { disable: true } },
  render: () => (
    <div className="flex max-w-3xl flex-col gap-4">
      {matrixStates.map(({ label, props }) => (
        <div key={label} className="flex flex-col gap-1">
          <span className="text-muted-foreground text-xs">{label}</span>
          <GatewayBudgetExceededBanner {...props} />
        </div>
      ))}
    </div>
  ),
});
