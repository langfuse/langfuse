import { useRouter } from "next/router";
import { useForm } from "react-hook-form";
import { api, reportTrpcErrorWithoutToast } from "@/src/utils/api";
import Page from "@/src/components/layouts/Page";
import { Button } from "@/src/components/design-system/Button/Button";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { Input } from "@/src/components/ui/input";
import { Textarea } from "@/src/components/ui/textarea";
import { Label } from "@/src/components/ui/label";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { formatDashboardActionError } from "@/src/features/dashboard/lib/formatDashboardError";

type NewDashboardFormValues = {
  name: string;
  description: string;
};

export default function NewDashboardPage() {
  const router = useRouter();
  const { projectId } = router.query as { projectId: string };

  const {
    register,
    handleSubmit,
    setError,
    clearErrors,
    formState: { errors },
  } = useForm<NewDashboardFormValues>({
    defaultValues: {
      name: "New dashboard",
      description: "",
    },
  });

  const hasCUDAccess = useHasProjectAccess({
    projectId,
    scope: "dashboards:CUD",
  });

  const createDashboard = api.dashboard.createDashboard.useMutation({
    onSuccess: (data) => {
      clearErrors("root");
      router.push(
        `/project/${projectId}/dashboards/${encodeURIComponent(data.id)}`,
      );
    },
    onError: (error) => {
      reportTrpcErrorWithoutToast(error, "dashboards");
      setError("root", {
        message: formatDashboardActionError(
          error,
          "Couldn't create dashboard. Please try again.",
        ),
      });
    },
  });

  const onSubmit = handleSubmit((values) => {
    if (!hasCUDAccess || createDashboard.isPending) return;
    clearErrors("root");
    createDashboard.mutate({
      projectId,
      name: values.name.trim(),
      description: values.description,
    });
  });

  const createButton = (
    <Button
      text="Create"
      onClick={onSubmit}
      disabled={createDashboard.isPending || !hasCUDAccess}
      loading={createDashboard.isPending}
    />
  );

  return (
    <Page
      withPadding
      headerProps={{
        title: "Create dashboard",
        help: {
          description: "Create a new dashboard for your project",
        },
        actionButtonsRight: (
          <>
            <Button
              variant="outline"
              text="Cancel"
              onClick={() => router.push(`/project/${projectId}/dashboards`)}
            />
            {hasCUDAccess ? (
              createButton
            ) : (
              <DisabledActionTooltip label="You don't have permission to create dashboards">
                {createButton}
              </DisabledActionTooltip>
            )}
          </>
        ),
      }}
    >
      <form className="mx-auto my-8 max-w-xl space-y-6" onSubmit={onSubmit}>
        <div className="space-y-2">
          <Label htmlFor="dashboard-name">Dashboard name</Label>
          <Input
            id="dashboard-name"
            aria-invalid={Boolean(errors.name)}
            aria-describedby={errors.name ? "dashboard-name-error" : undefined}
            placeholder="Enter dashboard name"
            {...register("name", {
              validate: (value) =>
                value.trim().length > 0 || "Dashboard name is required",
            })}
          />
          <FormError id="dashboard-name-error" message={errors.name?.message} />
        </div>

        <div className="space-y-2">
          <Label htmlFor="dashboard-description">Description</Label>
          <Textarea
            id="dashboard-description"
            placeholder="Describe the purpose of this dashboard. Optional, but very helpful."
            rows={4}
            {...register("description")}
          />
        </div>

        <FormError announce message={errors.root?.message} />

        <div className="text-muted-foreground text-sm">
          <p>
            After creating the dashboard, you can add widgets to visualize your
            data.
          </p>
        </div>
      </form>
    </Page>
  );
}
