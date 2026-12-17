"use client";

import { type ComponentProps, useState } from "react";
import { Lock, Users, type IconComponent } from "@langfuse/icons";
import { type ReportVisibility } from "@langfuse/shared";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { RadioCardGroup } from "@/src/components/design-system/RadioCardGroup/RadioCardGroup";
import { assertUnreachable } from "@/src/utils/types";

const SHARE_CONFIRMATION_MESSAGE =
  "Sharing makes this report’s saved contents, including any data copied or generated from query results, visible to project members with report access. They can see that content even if they would not have access to the underlying data.";

const VISIBILITY_OPTIONS: ReadonlyArray<{
  value: ReportVisibility;
  label: string;
  description: string;
  icon: IconComponent;
}> = [
  {
    value: "PRIVATE",
    label: "Private to me",
    description: "Only you can view and edit this report.",
    icon: Lock,
  },
  {
    value: "PROJECT",
    label: "Project",
    description: "Project members with report access can view this report.",
    icon: Users,
  },
];

export type ReportShareConfig =
  | {
      mode: "owner";
      visibility: ReportVisibility;
      canShare: boolean;
      isPending: boolean;
      onShare: () => Promise<void>;
      onUnshare: () => Promise<void>;
    }
  | {
      mode: "adminUnshare";
      isOrphaned: boolean;
      isPending: boolean;
      onUnshare: () => Promise<void>;
    };

export function ReportShareDialog({
  reportTitle,
  closeDialog,
  share,
}: {
  reportTitle: string;
  closeDialog: () => void;
  share: ReportShareConfig;
}) {
  const [selectedVisibility, setSelectedVisibility] =
    useState<ReportVisibility>(
      share.mode === "owner" ? share.visibility : "PRIVATE",
    );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const runAction = async (
    action: () => Promise<void>,
    fallbackError: string,
  ) => {
    setErrorMessage(null);
    try {
      await action();
      closeDialog();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : fallbackError);
    }
  };

  const dialog = ((): {
    title: string;
    action: NonNullable<ComponentProps<typeof Dialog>["actions"]>[number];
    banner: {
      variant: ComponentProps<typeof Banner>["variant"];
      message: string;
    } | null;
  } => {
    if (share.mode === "adminUnshare") {
      return {
        title: share.isOrphaned
          ? "Unshare and delete report"
          : "Unshare report",
        action: {
          id: "confirm-unshare",
          label: share.isOrphaned ? "Unshare and delete" : "Unshare report",
          variant: share.isOrphaned ? "destructive" : "default",
          loading: share.isPending,
          onClick: () =>
            runAction(share.onUnshare, "Failed to unshare report."),
        },
        banner: share.isOrphaned
          ? {
              variant: "warning",
              message:
                "This report’s creator is no longer available. Unsharing it will permanently delete the report and all of its revisions from this project.",
            }
          : {
              variant: "info",
              message:
                "Unsharing this report makes it private to its creator again. Other project members will no longer be able to view it.",
            },
      };
    }

    if (share.mode === "owner") {
      const isSharing =
        share.visibility === "PRIVATE" && selectedVisibility === "PROJECT";
      const isUnsharing =
        share.visibility === "PROJECT" && selectedVisibility === "PRIVATE";

      const pendingAction = (() => {
        if (isSharing) {
          return {
            label: "Share with project",
            run: share.onShare,
            banner: {
              variant: "warning" as const,
              message: SHARE_CONFIRMATION_MESSAGE,
            },
          };
        }
        if (isUnsharing) {
          return {
            label: "Unshare report",
            run: share.onUnshare,
            banner: {
              variant: "info" as const,
              message:
                "Unsharing this report makes it private to you. Other project members will no longer be able to view it.",
            },
          };
        }
        return null;
      })();

      return {
        title: "Share report",
        action: {
          id: "save-report-sharing",
          label: pendingAction?.label ?? "Save",
          disabled: pendingAction === null,
          loading: share.isPending,
          onClick: pendingAction
            ? () =>
                runAction(pendingAction.run, "Failed to update report sharing.")
            : undefined,
        },
        banner: pendingAction?.banner ?? null,
      };
    }

    return assertUnreachable(share);
  })();

  return (
    <Dialog
      noCapture
      size="sm"
      title={dialog.title}
      description={reportTitle}
      actions={[dialog.action]}
    >
      <Dialog.Body>
        {share.mode === "owner" ? (
          <RadioCardGroup
            aria-label="Report visibility"
            orientation="vertical"
            value={selectedVisibility}
            onValueChange={setSelectedVisibility}
            options={VISIBILITY_OPTIONS.map((option) => ({
              ...option,
              disabled:
                option.value === "PROJECT" &&
                share.visibility === "PRIVATE" &&
                !share.canShare,
            }))}
          />
        ) : null}

        {dialog.banner ? (
          <Banner variant={dialog.banner.variant}>
            {dialog.banner.message}
          </Banner>
        ) : null}

        {errorMessage ? <Banner variant="error">{errorMessage}</Banner> : null}
      </Dialog.Body>
    </Dialog>
  );
}
