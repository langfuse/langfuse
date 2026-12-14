import { type ComponentProps } from "react";
import { expect, within } from "storybook/test";

import preview from "../../../../../.storybook/preview";
import { PresetLockFooter } from "./PresetLockFooter";

const meta = preview.meta({
  component: PresetLockFooter,
  args: {
    plan: "cloud:hobby",
    organizationId: "org-1",
    state: {
      kind: "plan",
      liftingPlan: "cloud:core",
      via: "upgrade",
      limit: { used: 90, max: 30 },
    },
  } satisfies ComponentProps<typeof PresetLockFooter>,
  decorators: [
    (Story) => (
      <div className="w-64 rounded-md border p-1">
        <Story />
      </div>
    ),
  ],
});

export const OwnerOnHobby = meta.story({
  name: "(Test) Owner on Hobby: the history kept, and one upgrade link",
  play: async ({ canvasElement }) => {
    const footer = within(canvasElement);
    await expect(footer.getByText("Hobby keeps 30 days.")).toBeVisible();
    await expect(
      footer.getByRole("link", { name: "Upgrade to Core" }),
    ).toHaveAttribute(
      "href",
      "/organization/org-1/settings/billing?plans=open&source=lock&plan=core&lock=data-history",
    );
  },
});

export const MemberOnHobby = meta.story({
  args: {
    state: {
      kind: "plan",
      liftingPlan: "cloud:core",
      via: "askOwner",
      limit: { used: 90, max: 30 },
    },
  } satisfies Partial<ComponentProps<typeof PresetLockFooter>>,
});

export const OwnerOnCore = meta.story({
  args: {
    plan: "cloud:core",
    state: {
      kind: "plan",
      liftingPlan: "cloud:pro",
      via: "upgrade",
      limit: { used: 365, max: 90 },
    },
  } satisfies Partial<ComponentProps<typeof PresetLockFooter>>,
});
