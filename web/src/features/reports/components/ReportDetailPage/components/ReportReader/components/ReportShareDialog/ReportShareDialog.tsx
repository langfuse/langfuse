"use client";

import { useId, useState } from "react";
import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import { Lock, Users, type IconComponent } from "@langfuse/icons";
import { type ReportVisibility } from "@langfuse/shared";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { RadioGroup } from "@/src/components/design-system/RadioGroup/RadioGroup";
import { cn } from "@/src/utils/tailwind";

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
  const groupId = useId();
  const [selectedVisibility, setSelectedVisibility] =
    useState<ReportVisibility>(
      share.mode === "owner" ? share.visibility : "PRIVATE",
    );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  if (share.mode === "adminUnshare") {
    const handleUnshare = async () => {
      setErrorMessage(null);
      try {
        await share.onUnshare();
        closeDialog();
      } catch (error) {
        setErrorMessage(
          error instanceof Error ? error.message : "Failed to unshare report.",
        );
      }
    };

    return (
      <Dialog
        noCapture
        size="sm"
        title={
          share.isOrphaned ? "Unshare and delete report" : "Unshare report"
        }
        description={reportTitle}
        actions={[
          {
            id: "confirm-unshare",
            label: share.isOrphaned ? "Unshare and delete" : "Unshare report",
            variant: share.isOrphaned ? "destructive" : "default",
            loading: share.isPending,
            onClick: handleUnshare,
          },
        ]}
      >
        <Dialog.Body>
          <Banner variant={share.isOrphaned ? "warning" : "info"}>
            {share.isOrphaned
              ? "This report’s creator is no longer available. Unsharing it will permanently delete the report and all of its revisions from this project."
              : "Unsharing this report makes it private to its creator again. Other project members will no longer be able to view it."}
          </Banner>
          {errorMessage ? (
            <Banner variant="error">{errorMessage}</Banner>
          ) : null}
        </Dialog.Body>
      </Dialog>
    );
  }

  const isSharing =
    share.visibility === "PRIVATE" && selectedVisibility === "PROJECT";
  const isUnsharing =
    share.visibility === "PROJECT" && selectedVisibility === "PRIVATE";
  const hasChanges = isSharing || isUnsharing;

  const actionLabel = (() => {
    if (isSharing) return "Share with project";
    if (isUnsharing) return "Unshare report";
    return "Save";
  })();

  const handleSave = async () => {
    setErrorMessage(null);
    try {
      if (isSharing) {
        await share.onShare();
        closeDialog();
        return;
      }
      if (isUnsharing) {
        await share.onUnshare();
        closeDialog();
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Failed to update report sharing.",
      );
    }
  };

  return (
    <Dialog
      noCapture
      size="sm"
      title="Share report"
      description={reportTitle}
      actions={[
        {
          id: "save-report-sharing",
          label: actionLabel,
          disabled: !hasChanges,
          loading: share.isPending,
          onClick: handleSave,
        },
      ]}
    >
      <Dialog.Body>
        <RadioGroupPrimitive.Root
          aria-label="Report visibility"
          className="flex flex-col gap-2"
          orientation="vertical"
          value={selectedVisibility}
          onValueChange={(nextValue) => {
            if (nextValue === "PRIVATE" || nextValue === "PROJECT") {
              setSelectedVisibility(nextValue);
            }
          }}
        >
          {VISIBILITY_OPTIONS.map((option) => {
            const Icon = option.icon;
            const disabled =
              option.value === "PROJECT" &&
              share.visibility === "PRIVATE" &&
              !share.canShare;
            const itemId = `${groupId}-${option.value}`;
            return (
              <label
                key={option.value}
                htmlFor={itemId}
                className={cn(
                  "has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/5 flex items-start gap-3 rounded-md border p-3 text-sm transition-colors",
                  disabled
                    ? "cursor-not-allowed opacity-50"
                    : "hover:bg-accent cursor-pointer",
                )}
              >
                <span className="bg-muted mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md">
                  <Icon size="base" color="muted" aria-hidden="true" />
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="font-bold">{option.label}</span>
                  <span className="text-muted-foreground text-xs">
                    {option.description}
                  </span>
                </span>
                <span className="mt-1 shrink-0">
                  <RadioGroup.Item
                    id={itemId}
                    value={option.value}
                    disabled={disabled}
                  />
                </span>
              </label>
            );
          })}
        </RadioGroupPrimitive.Root>

        {isSharing ? (
          <Banner variant="warning">{SHARE_CONFIRMATION_MESSAGE}</Banner>
        ) : null}

        {isUnsharing ? (
          <Banner variant="info">
            Unsharing this report makes it private to you. Other project members
            will no longer be able to view it.
          </Banner>
        ) : null}

        {errorMessage ? <Banner variant="error">{errorMessage}</Banner> : null}
      </Dialog.Body>
    </Dialog>
  );
}
