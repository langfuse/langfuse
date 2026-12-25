import { ArrowLeft } from "@langfuse/icons";
import { type ComponentProps } from "react";
import { expect, fn, userEvent } from "storybook/test";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import Page from "@/src/components/layouts/Page";
import preview from "../../../../../../../.storybook/preview";
import {
  getHaloAutomationStatus,
  HaloAutomationDetail,
} from "./HaloAutomationDetail";
import { HaloAutomationDetailActions } from "./HaloAutomationDetailActions";

const automation = {
  id: "daily-summary",
  name: "Daily summary",
  instruction: "Summarize traces",
  triggers: ["0 9 * * *"],
  timeZone: "UTC",
  deletedAt: null,
  pausedAt: null,
  isOwner: true,
};

type StoryArgs = ComponentProps<typeof HaloAutomationDetail> & {
  pauseToggle: ComponentProps<
    typeof HaloAutomationDetailActions
  >["pauseToggle"];
  runNow: { confirm: () => Promise<void>; error?: string; reset: () => void };
  onBack: () => void;
};

function DetailPagePreview({
  pauseToggle,
  runNow,
  onBack,
  ...detailProps
}: StoryArgs) {
  const isDeleted = Boolean(detailProps.automation.deletedAt);
  const isPaused = Boolean(detailProps.automation.pausedAt);
  const canEdit =
    detailProps.canManage && detailProps.automation.isOwner && !isDeleted;

  return (
    <ConfirmationDialogController
      title="Run Halo automation now?"
      text="This queues a manual run without changing the schedule. Check run history for the outcome."
      confirmLabel="Run now"
      variant="default"
      error={runNow.error}
      onAfterDismiss={runNow.reset}
      onConfirm={runNow.confirm}
    >
      {({ openDialog: openRunNowDialog }) => (
        <Page
          headerProps={{
            title: detailProps.automation.name,
            titleLeading: (
              <IconButton
                icon={ArrowLeft}
                label="Back to automations"
                variant="ghost"
                size="sm"
                onClick={onBack}
              />
            ),
            titleBadges: (
              <Badge {...getHaloAutomationStatus(detailProps.automation)} />
            ),
            actionButtonsRight: canEdit ? (
              <HaloAutomationDetailActions
                isPaused={isPaused}
                pauseToggle={pauseToggle}
                onRunNow={() => {
                  openRunNowDialog();
                }}
              />
            ) : undefined,
            breadcrumb: [
              { name: "Halo", href: "/project/demo/halo" },
              { name: "Automations", href: "/project/demo/halo/automations" },
              { name: detailProps.automation.name },
            ],
          }}
        >
          <HaloAutomationDetail {...detailProps} />
        </Page>
      )}
    </ConfirmationDialogController>
  );
}

const defaultArgs: StoryArgs = {
  automation,
  canManage: true,
  save: { onSubmit: fn(), isSaving: false },
  pauseToggle: { onToggle: fn(), isPending: false },
  runNow: { confirm: fn(async () => {}), reset: fn() },
  onBack: fn(),
  history: { data: { status: "success", data: [] }, onViewTranscript: fn() },
};

const meta = preview.meta({
  component: DetailPagePreview,
  parameters: { layout: "fullscreen" },
});
export default meta;

export const OwnerWithWriteAccess = meta.story({
  name: "(Test) Owner with write access can pause, run now, and edit inline",
  args: {
    ...defaultArgs,
    pauseToggle: { onToggle: fn(), isPending: false },
    onBack: fn(),
  },
  play: async ({ args, canvas }) => {
    const backButton = canvas.getByRole("button", {
      name: "Back to automations",
    });
    await expect(backButton).toBeVisible();
    await userEvent.click(backButton);
    await expect(args.onBack).toHaveBeenCalledTimes(1);

    const pauseButton = canvas.getByRole("button", { name: "Pause" });
    await expect(pauseButton).toBeVisible();
    await userEvent.click(pauseButton);
    await expect(args.pauseToggle.onToggle).toHaveBeenCalledTimes(1);

    await expect(canvas.getByRole("button", { name: "Run now" })).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Save changes" }),
    ).toBeDisabled();
    await expect(
      canvas.getByRole("heading", { name: "Run history" }),
    ).toBeVisible();
  },
});

export const PausedAutomation = meta.story({
  name: "(Test) Paused automation shows Resume button",
  args: {
    ...defaultArgs,
    automation: {
      ...automation,
      pausedAt: new Date("2026-12-10T09:00:00Z"),
    },
    pauseToggle: { onToggle: fn(), isPending: false },
  },
  play: async ({ args, canvas }) => {
    const resumeButton = canvas.getByRole("button", { name: "Resume" });
    await expect(resumeButton).toBeVisible();
    await userEvent.click(resumeButton);
    await expect(args.pauseToggle.onToggle).toHaveBeenCalledTimes(1);
  },
});

export const OwnerWithoutWriteAccess = meta.story({
  name: "(Test) Owner without write access sees read-only config and run history",
  args: { ...defaultArgs, canManage: false },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("heading", { name: "Run history" }),
    ).toBeVisible();
    await expect(
      canvas.queryByRole("button", { name: "Pause" }),
    ).not.toBeInTheDocument();
    await expect(
      canvas.queryByRole("button", { name: "Run now" }),
    ).not.toBeInTheDocument();
    await expect(
      canvas.queryByRole("button", { name: "Save changes" }),
    ).not.toBeInTheDocument();
  },
});

export const NonOwnerWithWriteAccess = meta.story({
  name: "(Test) Non-owner with write access sees read-only config without run history",
  args: { ...defaultArgs, automation: { ...automation, isOwner: false } },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("heading", { name: "Daily summary" }),
    ).toBeVisible();
    await expect(
      canvas.queryByRole("button", { name: "Pause" }),
    ).not.toBeInTheDocument();
    await expect(
      canvas.queryByRole("button", { name: "Run now" }),
    ).not.toBeInTheDocument();
    await expect(
      canvas.queryByRole("heading", { name: "Run history" }),
    ).not.toBeInTheDocument();
  },
});
