import { type Plan } from "@langfuse/shared";
import { type ComponentProps } from "react";
import { expect, within } from "storybook/test";

import preview from "../../../../../.storybook/preview";
import { locks } from "@/src/features/plan-locks/constants/locks";
import { lockCopy } from "@/src/features/plan-locks/constants/lockCopy";
import { resolveLock } from "@/src/features/plan-locks/fns/resolveLock";
import { type LockId } from "@/src/features/plan-locks/types";
import { LockedPage } from "./LockedPage";

type Args = ComponentProps<typeof LockedPage>;

const featureLocks = (Object.keys(lockCopy) as LockId[]).filter(
  (id) => "title" in lockCopy[id],
);

/** Every feature lock as one user on one plan sees it, from the real lock rules. */
const Gallery = ({
  plan,
  canBill,
  size,
}: {
  plan: Plan;
  canBill: boolean;
  size: "section" | "banner";
}) => (
  <div className="flex flex-col gap-4">
    {featureLocks.map((id) => {
      const state = resolveLock({
        rule: locks[id],
        plan,
        canAct: true,
        canBill,
      });
      if (state.kind !== "plan") return null;
      return (
        <LockedPage
          key={id}
          id={id}
          state={state}
          plan={plan}
          organizationId="org-1"
          size={size}
        />
      );
    })}
  </div>
);

const meta = preview.meta({
  component: LockedPage,
  args: {
    id: "blob-exports",
    plan: "cloud:hobby",
    organizationId: "org-1",
    state: { kind: "plan", liftingPlan: "cloud:team", via: "upgrade" },
  } satisfies Args,
});

export const OwnerOnHobby = meta.story({
  name: "(Test) Owner on Hobby: upgrade to the plan, and the docs",
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await expect(
      page.getByRole("link", { name: "Upgrade to Pro + Teams" }),
    ).toHaveAttribute(
      "href",
      "/organization/org-1/settings/billing?plans=open&source=lock&plan=team&lock=blob-exports",
    );
    await expect(
      page.getByRole("link", { name: /Learn more/ }),
    ).toHaveAttribute(
      "href",
      "https://langfuse.com/docs/api-and-data-platform/features/export-to-blob-storage?ref=app-plan-lock",
    );
  },
});

export const MemberOnHobby = meta.story({
  args: {
    state: { kind: "plan", liftingPlan: "cloud:team", via: "askOwner" },
  } satisfies Partial<Args>,
});

export const SalesLed = meta.story({
  args: {
    id: "audit-logs",
    plan: "cloud:pro",
    state: {
      kind: "plan",
      liftingPlan: "cloud:enterprise",
      via: "talkToUs",
    },
  } satisfies Partial<Args>,
});

export const SpendAlertsSection = meta.story({
  args: {
    id: "spend-alerts",
    size: "section",
    state: { kind: "plan", liftingPlan: "cloud:core", via: "upgrade" },
  } satisfies Partial<Args>,
});

export const EveryLockForOwnerOnHobby = meta.story({
  render: () => <Gallery plan="cloud:hobby" canBill size="banner" />,
});

export const EveryLockForMemberOnHobby = meta.story({
  render: () => <Gallery plan="cloud:hobby" canBill={false} size="banner" />,
});

export const EveryLockForOwnerOnPro = meta.story({
  render: () => <Gallery plan="cloud:pro" canBill size="banner" />,
});

export const EverySectionForOwnerOnHobby = meta.story({
  render: () => <Gallery plan="cloud:hobby" canBill size="section" />,
});

/** A locked page or section as the app shows it: its own heading and intro, then the banner, from the real lock rules. */
const section = (plan: Plan, id: LockId, heading: string, intro: string) => (
  <div className="flex flex-col gap-3">
    <div>
      <p className="text-lg font-bold">{heading}</p>
      <p className="text-muted-foreground text-sm">{intro}</p>
    </div>
    <LockedPage
      id={id}
      state={resolveLock({
        rule: locks[id],
        plan,
        canAct: true,
        canBill: true,
      })}
      plan={plan}
      organizationId="org-1"
    />
  </div>
);

export const ApiKeysPage = meta.story({
  render: () =>
    section(
      "cloud:hobby",
      "admin-api",
      "Organization API Keys",
      "Keys for the organization's own API.",
    ),
});

export const GroupsPage = meta.story({
  render: () =>
    section(
      "cloud:hobby",
      "groups",
      "Groups",
      "Groups are synced from your identity provider through SCIM or created here.",
    ),
});

export const AuditLogsPage = meta.story({
  render: () =>
    section(
      "cloud:pro",
      "audit-logs",
      "Organization Audit Logs",
      "Track who changed what in your organization and when.",
    ),
});

/** The SSO page on a plan without SSO: each section keeps its heading, with a banner under it. */
const SsoPage = ({ plan }: { plan: Plan }) => (
  <div className="flex max-w-3xl flex-col gap-8">
    {section(
      plan,
      "verified-domains",
      "Verified Domains",
      "You can only configure SSO for domains your organization owns. Verify a domain via DNS to enable SSO for it.",
    )}
    {section(
      plan,
      "sso",
      "SSO Configuration",
      "Configure Single Sign-On per verified domain. Once active, every user signing in with that domain is redirected to your identity provider.",
    )}
  </div>
);

export const SsoPageOnHobby = meta.story({
  name: "(Test) SSO page on Hobby: both sections upgrade to Pro + Teams",
  render: () => <SsoPage plan="cloud:hobby" />,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    const upgrades = page.getAllByRole("link", {
      name: "Upgrade to Pro + Teams",
    });
    await expect(upgrades).toHaveLength(2);
    await expect(
      page.queryByRole("link", { name: "Talk to sales" }),
    ).toBeNull();
  },
});

export const SsoPageOnPro = meta.story({
  render: () => <SsoPage plan="cloud:pro" />,
});
