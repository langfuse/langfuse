/* eslint-disable @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import React, { useState } from "react";
import { api, reportTrpcErrorWithoutToast } from "@/src/utils/api";
import {
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogBody,
} from "@/src/components/ui/dialog";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { Label } from "@/src/components/ui/label";
import { Textarea } from "@/src/components/ui/textarea";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { formatDashboardActionError } from "@/src/features/dashboard/lib/formatDashboardError";

interface EditDialogDashboardContentProps {
  closeDialog: () => void;
  projectId: string;
  dashboardId: string;
  initialName: string;
  initialDescription: string;
}

export function EditDialogDashboardContent({
  closeDialog,
  projectId,
  dashboardId,
  initialName,
  initialDescription,
}: EditDialogDashboardContentProps) {
  const [name, setName] = useState(initialName);
  const [description, setDescription] = useState(initialDescription);
  const [nameError, setNameError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const utils = api.useUtils();

  const updateDashboard = api.dashboard.updateDashboardMetadata.useMutation({
    onSuccess: () => {
      setSubmitError(null);
      utils.dashboard.invalidate();
      closeDialog();
    },
    onError: (e) => {
      reportTrpcErrorWithoutToast(e, "dashboards");
      setSubmitError(
        formatDashboardActionError(
          e,
          "Couldn't update dashboard. Please try again.",
        ),
      );
    },
  });

  const handleSave = () => {
    if (!name.trim()) {
      setNameError("Dashboard name is required");
      return;
    }

    setNameError(null);
    setSubmitError(null);
    updateDashboard.mutate({
      projectId,
      dashboardId,
      name: name.trim(),
      description: description.trim(),
    });
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Edit dashboard</DialogTitle>
      </DialogHeader>
      <DialogBody>
        <div className="grid gap-4 py-4">
          <div className="grid gap-2">
            <Label htmlFor="name">Name</Label>
            <Input
              id="name"
              value={name}
              aria-invalid={Boolean(nameError)}
              aria-describedby={
                nameError ? "edit-dashboard-name-error" : undefined
              }
              onChange={(e) => {
                setName(e.target.value);
                if (nameError && e.target.value.trim()) {
                  setNameError(null);
                }
              }}
              placeholder="Dashboard name"
            />
            <FormError id="edit-dashboard-name-error" message={nameError} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="description">Description</Label>
            <Textarea
              id="description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Dashboard description"
              rows={3}
            />
          </div>
          <FormError announce message={submitError} />
        </div>
      </DialogBody>
      <DialogFooter>
        <div className="flex gap-2">
          <Button onClick={closeDialog} variant="outline" type="button">
            Cancel
          </Button>
          <Button
            onClick={handleSave}
            type="button"
            loading={updateDashboard.isPending}
          >
            Save changes
          </Button>
        </div>
      </DialogFooter>
    </>
  );
}
