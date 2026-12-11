import { type Plan } from "@langfuse/shared";
import { type ComponentProps } from "react";
import { expect, within } from "storybook/test";

import preview from "../../../../../.storybook/preview";
import { locks } from "@/src/features/plan-locks/constants/locks";
import { resolveLock } from "@/src/features/plan-locks/fns/resolveLock";
import { type LockId } from "@/src/features/plan-locks/types";
import { LockMessage } from "./LockMessage";

type Args = ComponentProps<typeof LockMessage>;

/** A lock as one user on one plan meets it, from the real lock rules. */
const lockOf = (
  id: LockId,
  plan: Plan,
  { canBill = true, used }: { canBill?: boolean; used?: number } = {},
): Args => ({
  id,
  plan,
  organizationId: "org-1",
  state: resolveLock({ rule: locks[id], plan, canAct: true, canBill, used }),
});

const meta = preview.meta({
  component: LockMessage,
  args: lockOf("alerts", "cloud:hobby", { used: 2 }),
});

export const LimitForOwner = meta.story({
  name: "(Test) Limit, owner on Hobby: the plan's gain, one upgrade button",
  play: async ({ canvasElement }) => {
    const message = within(canvasElement);
    await expect(
      message.getByText(
        "You've used all 2 alerts on Hobby. To create more, upgrade to Core for 20 alerts.",
      ),
    ).toBeVisible();
    await expect(
      message.getByRole("link", { name: "Upgrade to Core" }),
    ).toHaveAttribute(
      "href",
      "/organization/org-1/settings/billing?plans=open&source=lock&plan=core&lock=alerts",
    );
  },
});

export const LimitForMember = meta.story({
  name: "(Test) Limit, member on Hobby: asks an owner, no link",
  args: lockOf("alerts", "cloud:hobby", { used: 2, canBill: false }),
  play: async ({ canvasElement }) => {
    const message = within(canvasElement);
    await expect(
      message.getByText(
        "You've used all 2 alerts on Hobby. To create more, ask an owner to upgrade to Core.",
      ),
    ).toBeVisible();
    await expect(message.queryByRole("link")).toBeNull();
  },
});

export const LimitOfOne = meta.story({
  args: lockOf("annotation-queues", "cloud:hobby", { used: 1 }),
});

export const LimitToSales = meta.story({
  name: "(Test) Limit past Pro's 50 alerts: talk to sales about Enterprise",
  args: lockOf("alerts", "cloud:pro", { used: 50 }),
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("link", { name: "Talk to sales" }),
    ).toBeVisible();
  },
});

export const LimitOnTopPlan = meta.story({
  name: "(Test) Limit on Enterprise: contact support",
  args: lockOf("alerts", "cloud:enterprise", { used: 100 }),
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("link", { name: "Contact support" }),
    ).toHaveAttribute("href", "https://langfuse.com/support?ref=app-plan-lock");
  },
});

export const FeatureForOwner = meta.story({
  name: "(Test) Feature, owner: the plan, the upgrade and the docs",
  args: lockOf("blob-exports", "cloud:hobby"),
  play: async ({ canvasElement }) => {
    const message = within(canvasElement);
    await expect(
      message.getByRole("link", { name: "Upgrade to Pro + Teams" }),
    ).toBeVisible();
    await expect(
      message.getByRole("link", { name: /Learn more/ }),
    ).toHaveAttribute(
      "href",
      "https://langfuse.com/docs/api-and-data-platform/features/export-to-blob-storage?ref=app-plan-lock",
    );
  },
});

export const FeatureForMember = meta.story({
  args: lockOf("project-roles", "cloud:hobby", { canBill: false }),
});

export const FeatureOnEnterprise = meta.story({
  args: lockOf("external-media", "cloud:pro"),
});

export const RoleLock = meta.story({
  args: {
    ...lockOf("alerts", "cloud:team"),
    state: { kind: "role" },
  } satisfies Args,
});
