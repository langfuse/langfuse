import { useState } from "react";
import { useRouter } from "next/router";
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

export default function NewDashboardPage() {
  const router = useRouter();
  const { projectId } = router.query as { projectId: string };

  const [dashboardName, setDashboardName] = useState("New dashboard");
  const [dashboardDescription, setDashboardDescription] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const hasCUDAccess = useHasProjectAccess({
    projectId,
    scope: "dashboards:CUD",
  });

  const createDashboard = api.dashboard.createDashboard.useMutation({
    onSuccess: (data) => {
      setSubmitError(null);
      router.push(
        `/project/${projectId}/dashboards/${encodeURIComponent(data.id)}`,
      );
    },
    onError: (error) => {
      reportTrpcErrorWithoutToast(error, "dashboards");
      setSubmitError(
        formatDashboardActionError(
          error,
          "Couldn't create dashboard. Please try again.",
        ),
      );
    },
  });

  const handleCreateDashboard = () => {
    const trimmedName = dashboardName.trim();
    if (!trimmedName) {
      setNameError("Dashboard name is required");
      return;
    }

    setNameError(null);
    setSubmitError(null);
    createDashboard.mutate({
      projectId,
      name: trimmedName,
      description: dashboardDescription,
    });
  };

  const createButton = (
    <Button
      text="Create"
      onClick={handleCreateDashboard}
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
      <form
        className="mx-auto my-8 max-w-xl space-y-6"
        onSubmit={(e) => {
          e.preventDefault();
          if (hasCUDAccess && !createDashboard.isPending) {
            handleCreateDashboard();
          }
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="dashboard-name">Dashboard name</Label>
          <Input
            id="dashboard-name"
            value={dashboardName}
            aria-invalid={Boolean(nameError)}
            aria-describedby={nameError ? "dashboard-name-error" : undefined}
            onChange={(e) => {
              setDashboardName(e.target.value);
              if (nameError && e.target.value.trim()) {
                setNameError(null);
              }
            }}
            placeholder="Enter dashboard name"
          />
          <FormError id="dashboard-name-error" message={nameError} />
        </div>

        <div className="space-y-2">
          <Label htmlFor="dashboard-description">Description</Label>
          <Textarea
            id="dashboard-description"
            value={dashboardDescription}
            onChange={(e) => {
              setDashboardDescription(e.target.value);
            }}
            placeholder="Describe the purpose of this dashboard. Optional, but very helpful."
            rows={4}
          />
        </div>

        <FormError announce message={submitError} />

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
