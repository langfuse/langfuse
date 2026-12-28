/* eslint-disable @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import React from "react";
import { useForm } from "react-hook-form";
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

type EditDashboardFormValues = {
  name: string;
  description: string;
};

export function EditDialogDashboardContent({
  closeDialog,
  projectId,
  dashboardId,
  initialName,
  initialDescription,
}: EditDialogDashboardContentProps) {
  const {
    register,
    handleSubmit,
    setError,
    clearErrors,
    formState: { errors },
  } = useForm<EditDashboardFormValues>({
    defaultValues: {
      name: initialName,
      description: initialDescription,
    },
  });
  const utils = api.useUtils();

  const updateDashboard = api.dashboard.updateDashboardMetadata.useMutation({
    onSuccess: () => {
      clearErrors("root");
      utils.dashboard.invalidate();
      closeDialog();
    },
    onError: (e) => {
      reportTrpcErrorWithoutToast(e, "dashboards");
      setError("root", {
        message: formatDashboardActionError(
          e,
          "Couldn't update dashboard. Please try again.",
        ),
      });
    },
  });

  const onSubmit = handleSubmit((values) => {
    clearErrors("root");
    updateDashboard.mutate({
      projectId,
      dashboardId,
      name: values.name.trim(),
      description: values.description.trim(),
    });
  });

  return (
    <form onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>Edit dashboard</DialogTitle>
      </DialogHeader>
      <DialogBody>
        <div className="grid gap-4 py-4">
          <div className="grid gap-2">
            <Label htmlFor="name">Name</Label>
            <Input
              id="name"
              aria-invalid={Boolean(errors.name)}
              aria-describedby={
                errors.name ? "edit-dashboard-name-error" : undefined
              }
              placeholder="Dashboard name"
              {...register("name", {
                validate: (value) =>
                  value.trim().length > 0 || "Dashboard name is required",
              })}
            />
            <FormError
              id="edit-dashboard-name-error"
              message={errors.name?.message}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="description">Description</Label>
            <Textarea
              id="description"
              placeholder="Dashboard description"
              rows={3}
              {...register("description")}
            />
          </div>
          <FormError announce message={errors.root?.message} />
        </div>
      </DialogBody>
      <DialogFooter>
        <div className="flex gap-2">
          <Button onClick={closeDialog} variant="outline" type="button">
            Cancel
          </Button>
          <Button type="submit" loading={updateDashboard.isPending}>
            Save changes
          </Button>
        </div>
      </DialogFooter>
    </form>
  );
}
