import { expect, fn, spyOn } from "storybook/test";

import preview from "@/.storybook/preview";
import { addUserIdPrompt } from "@/src/features/open-in-agent/constants/promptTemplates";
import { FEATURE_ENTRIES } from "../../constants/featureEntries";
import { FeatureEmptyState } from "./FeatureEmptyState";

const base = {
  tracingHref: "/project/demo/traces",
  rememberedTool: null,
  isOpenInHintShown: false,
  actions: {
    onRetry: fn(),
    onOpenIn: fn(),
    onAfterCopyPrompt: fn(),
    onAfterSetUpTracingClick: fn(),
    onAfterFollowGuideClick: fn(),
  },
};

const meta = preview.meta({ component: FeatureEmptyState });

export const SessionsNoTraces = meta.story({
  args: {
    ...base,
    entry: FEATURE_ENTRIES.sessions,
    state: {
      name: "requiresFeature",
      requires: "tracing",
      isFromSession: false,
    },
  },
});

export const SessionsWithoutSessionId = meta.story({
  args: {
    ...base,
    entry: FEATURE_ENTRIES.sessions,
    state: { name: "missingData", missing: "session-id" },
  },
});

export const SessionsCheckFailed = meta.story({
  args: { ...base, entry: FEATURE_ENTRIES.sessions, state: { name: "error" } },
});

export const UsersNoTraces = meta.story({
  args: {
    ...base,
    entry: FEATURE_ENTRIES.users,
    state: {
      name: "requiresFeature",
      requires: "tracing",
      isFromSession: false,
    },
  },
});

export const UsersWithoutUserId = meta.story({
  args: {
    ...base,
    entry: FEATURE_ENTRIES.users,
    state: { name: "missingData", missing: "user-id" },
  },
});

export const UsersCheckFailed = meta.story({
  args: { ...base, entry: FEATURE_ENTRIES.users, state: { name: "error" } },
});

export const OpenedInTool = meta.story({
  args: {
    ...base,
    entry: FEATURE_ENTRIES.sessions,
    state: { name: "missingData", missing: "session-id" },
    rememberedTool: "cursor",
    isOpenInHintShown: true,
  },
});

export const NarrowWidth = meta.story({
  args: {
    ...base,
    entry: FEATURE_ENTRIES.sessions,
    state: {
      name: "requiresFeature",
      requires: "tracing",
      isFromSession: false,
    },
  },
  globals: { viewport: { value: "phone", isRotated: false } },
  parameters: {
    viewport: {
      options: {
        phone: { name: "Phone", styles: { width: "360px", height: "800px" } },
      },
    },
  },
});

export const TestCopiesThisPagesPrompt = meta.story({
  name: "(Test) Copy puts this page's prompt on the clipboard",
  args: {
    ...base,
    entry: FEATURE_ENTRIES.users,
    state: { name: "missingData", missing: "user-id" },
  },
  play: async ({ canvas, userEvent, args }) => {
    const writeText = spyOn(
      navigator.clipboard,
      "writeText",
    ).mockResolvedValue();
    try {
      const copyButton = canvas.getByRole("button", { name: "Copy prompt" });
      await expect(copyButton.closest("[inert]")).toBeNull();
      await userEvent.click(copyButton);
      await expect(writeText).toHaveBeenCalledWith(addUserIdPrompt.build({}));
      await expect(
        canvas.getByRole("button", { name: "Copied" }),
      ).toBeVisible();
      await expect(args.actions.onAfterCopyPrompt).toHaveBeenCalledOnce();
      await expect(
        canvas.getByText(FEATURE_ENTRIES.users.guideText).closest("a"),
      ).toHaveAttribute(
        "href",
        expect.stringMatching(/\/features\/users#set-up-user-tracking$/),
      );
      await expect(
        canvas.getByText("Waiting for traces with a user id"),
      ).toBeVisible();
    } finally {
      writeText.mockRestore();
    }
  },
});

export const TestNoTracesPointsToTracingSetup = meta.story({
  name: "(Test) No traces: points to tracing setup without the id prompt",
  args: {
    ...base,
    entry: FEATURE_ENTRIES.sessions,
    state: {
      name: "requiresFeature",
      requires: "tracing",
      isFromSession: false,
    },
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("heading", { name: "See the full conversation" }),
    ).toBeVisible();
    await expect(
      canvas.getByText(
        "Set up tracing with your coding agent to group traces from the same chat automatically.",
      ),
    ).toBeVisible();
    await expect(
      canvas.getByRole("heading", { name: "Send your first trace" }),
    ).toBeVisible();
    await expect(canvas.getByText("No traces yet")).toBeVisible();
    await expect(
      canvas.getByRole("heading", {
        name: "Sessions appear here as soon as traces arrive with a session id",
      }),
    ).toBeVisible();
    await expect(
      canvas.getByRole("link", { name: "Set up tracing" }),
    ).toHaveAttribute("href", "/project/demo/traces");
    await expect(
      canvas.queryByRole("button", { name: "Copy prompt" }),
    ).not.toBeInTheDocument();
  },
});

export const TestFailedCheckOffersRetry = meta.story({
  name: "(Test) A failed check offers Retry and no setup",
  args: { ...base, entry: FEATURE_ENTRIES.sessions, state: { name: "error" } },
  play: async ({ canvas, userEvent, args }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Retry" }));
    await expect(args.actions.onRetry).toHaveBeenCalledOnce();
    await expect(
      canvas.queryByRole("link", { name: "Set up tracing" }),
    ).not.toBeInTheDocument();
    await expect(
      canvas.queryByRole("button", { name: "Copy prompt" }),
    ).not.toBeInTheDocument();
  },
});
