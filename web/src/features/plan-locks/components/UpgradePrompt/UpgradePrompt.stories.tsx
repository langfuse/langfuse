import { Braces, Receipt, ScrollText } from "@langfuse/icons";
import { type ComponentProps } from "react";
import { expect, within } from "storybook/test";

import preview from "../../../../../.storybook/preview";
import { UpgradePrompt } from "./UpgradePrompt";

type Args = ComponentProps<typeof UpgradePrompt>;

const meta = preview.meta({
  component: UpgradePrompt,
  args: {
    size: "banner",
    icon: Braces,
    title: "Automate your organization with the Admin API",
    description:
      "Create projects and manage members and their roles from your own scripts.",
    nextStep: {
      type: "link",
      text: "Upgrade to Pro + Teams",
      href: "/organization/org-1/settings/billing?plans=open&plan=team",
    },
    learnMore: {
      text: "Learn more",
      href: "https://langfuse.com/docs/administration/scim-and-org-api",
    },
  } satisfies Args,
});

export const BannerForOwner = meta.story({
  name: "(Test) Banner, owner: the upgrade and the docs",
  play: async ({ canvasElement }) => {
    const prompt = within(canvasElement);
    await expect(
      prompt.getByRole("link", { name: "Upgrade to Pro + Teams" }),
    ).toHaveAttribute(
      "href",
      "/organization/org-1/settings/billing?plans=open&plan=team",
    );
    await expect(
      prompt.getByRole("link", { name: /Learn more/ }),
    ).toBeVisible();
  },
});

export const BannerForMember = meta.story({
  name: "(Test) Banner, member: told to ask an owner, no upgrade link",
  args: {
    nextStep: { type: "note", text: "Ask an owner to upgrade to Pro + Teams." },
  } satisfies Partial<Args>,
  play: async ({ canvasElement }) => {
    const prompt = within(canvasElement);
    await expect(
      prompt.getByText("Ask an owner to upgrade to Pro + Teams."),
    ).toBeVisible();
    await expect(prompt.queryByRole("link", { name: /Upgrade/ })).toBeNull();
  },
});

export const BannerForSales = meta.story({
  args: {
    icon: ScrollText,
    title: "See who changed what, and when",
    description:
      "Every change to projects, members, keys and settings, for security reviews, compliance and incident investigations.",
    nextStep: {
      type: "link",
      text: "Talk to sales",
      href: "https://langfuse.com/talk-to-us",
    },
    learnMore: {
      text: "Learn more",
      href: "https://langfuse.com/docs/administration/audit-logs",
    },
  } satisfies Partial<Args>,
});

export const SectionForOwner = meta.story({
  args: {
    size: "section",
    icon: Receipt,
    title: "Hear before a bill surprises you",
    description: "Get an email when your bill passes an amount you set.",
    nextStep: {
      type: "link",
      text: "Upgrade to Core",
      href: "/organization/org-1/settings/billing?plans=open&plan=core",
    },
    learnMore: {
      text: "Learn more",
      href: "https://langfuse.com/docs/administration/spend-alerts",
    },
  } satisfies Partial<Args>,
});

export const SectionForMember = meta.story({
  args: {
    ...SectionForOwner.input.args,
    nextStep: { type: "note", text: "Ask an owner to upgrade to Core." },
  } satisfies Partial<Args>,
});

export const PhoneWidth = meta.story({
  decorators: [
    (Story) => (
      <div className="w-80">
        <Story />
      </div>
    ),
  ],
});
