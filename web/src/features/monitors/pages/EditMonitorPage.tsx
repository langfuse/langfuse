/* oxlint-disable eqeqeq -- tRPC error code guard matches existing APIError typing */
/* eslint-disable @typescript-eslint/no-use-before-define */
import { useRouter } from "next/router";
import { useState } from "react";

import { ErrorPage } from "@/src/components/ErrorPage";
import Page from "@/src/components/layouts/Page";
import { Trash2 } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { DeleteMonitorDialogController } from "@/src/features/monitors/components/DeleteMonitorDialogController/DeleteMonitorDialogController";
import { MonitorForm } from "@/src/features/monitors/components/MonitorForm";
import { MonitorPagePermissions } from "@/src/features/monitors/components/MonitorPagePermissions";
import { formatMonitorActionError } from "@/src/features/monitors/fns/formatMonitorActionError";
import { invalidateMonitorQueriesAfterDelete } from "@/src/features/monitors/fns/invalidateMonitorQueriesAfterDelete";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
  type APIError,
} from "@/src/utils/api";
import { type Monitor } from "@langfuse/shared/monitors";

/** EditMonitorPage gates the edit-monitor route and defers all data fetching to EditMonitorPageContent so blocked users never trigger the monitor query. */
export default function EditMonitorPage() {
  return (
    <MonitorPagePermissions scope="alerts:read">
      <EditMonitorPageRouter />
    </MonitorPagePermissions>
  );
}

/** EditMonitorPageRouter fetches data and renders loading, error and editor pages based on the state of the query */
function EditMonitorPageRouter() {
  const router = useRouter();
  const projectId = router.query.projectId as string;
  const monitorId = router.query.monitorId as string;

  const { data, error, isPending } = api.monitors.get.useQuery(
    { projectId, id: monitorId },
    { enabled: Boolean(monitorId), meta: { silentHttpCodes: [403, 404] } },
  );

  if (isPending) {
    return <EditMonitorLoadingPage projectId={projectId} />;
  }

  if (error) {
    return <GetMonitorErrorPage error={error} />;
  }

  return <EditMonitorFormPage monitor={data} />;
}

/** EditMonitorFormPage renders the edit monitors form */
const EditMonitorFormPage = ({ monitor }: { monitor: Monitor }) => {
  const router = useRouter();
  const utils = api.useUtils();
  const [liveName, setLiveName] = useState(monitor.name);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const canDelete = useHasProjectAccess({
    projectId: monitor.projectId,
    scope: "alerts:CUD",
  });
  const deleteMonitor = api.monitors.delete.useMutation({
    onSuccess: async () => {
      setDeleteError(null);
      await invalidateMonitorQueriesAfterDelete(utils.monitors);
      await router.replace(`/project/${monitor.projectId}/alerts`);
    },
    onError: (error) => {
      reportTrpcErrorWithoutToast(error, "monitors");
      setDeleteError(
        formatMonitorActionError(
          error,
          "Couldn't delete the alert. Try again.",
        ),
      );
    },
  });

  return (
    <Page
      withPadding
      headerProps={{
        ...getHeaderProps(monitor.projectId, liveName),
        hideTitleRow: true,
      }}
    >
      <MonitorForm
        projectId={monitor.projectId}
        monitor={monitor}
        onNameChange={setLiveName}
        secondaryAction={
          canDelete && (
            <DeleteMonitorDialogController
              monitorName={monitor.name}
              deleting={deleteMonitor.isPending}
              error={deleteError ?? undefined}
              onAfterDismiss={() => setDeleteError(null)}
              onDelete={async () => {
                setDeleteError(null);
                try {
                  await deleteMonitor.mutateAsync({
                    projectId: monitor.projectId,
                    id: monitor.id,
                  });
                } catch (error) {
                  reportNonTrpcError(error, "monitors");
                  setDeleteError(
                    formatMonitorActionError(
                      error,
                      "Couldn't delete the alert. Try again.",
                    ),
                  );
                  throw error;
                }
              }}
            >
              {({ openDialog }) => (
                <Button
                  type="button"
                  variant="destructive"
                  icon={Trash2}
                  text="Delete alert"
                  onClick={() => {
                    setDeleteError(null);
                    openDialog();
                  }}
                />
              )}
            </DeleteMonitorDialogController>
          )
        }
      />
    </Page>
  );
};

/** GetMonitorErrorPage renders the error message returned by the api.monitors.get method */
const GetMonitorErrorPage = ({ error }: { error: APIError }) => {
  if (error?.data?.code == "NOT_FOUND") {
    return (
      <ErrorPage
        title="Alert not found"
        message="This alert doesn't exist or has been deleted."
      />
    );
  }

  if (error?.data?.code == "FORBIDDEN") {
    return (
      <ErrorPage
        title="You don't have access to this alert"
        message="Ask a project admin if you need access to view or edit alerts."
      />
    );
  }

  return (
    <ErrorPage
      title="Couldn't load this alert"
      message={formatMonitorActionError(
        error,
        "Couldn't load this alert. Try again.",
      )}
    />
  );
};

/** EditMonitorLoadingPage renders a loading page while the monitor is loading */
const EditMonitorLoadingPage = ({ projectId }: { projectId: string }) => (
  <Page withPadding headerProps={getHeaderProps(projectId)} />
);

/** getHeaderProps returns the page header properties for the EditMonitors page */
const getHeaderProps = (projectId: string, monitorName?: string) => ({
  title: `Edit Alert${monitorName ? " - " + monitorName : ""}`,
  breadcrumb: [{ name: "Alerts", href: `/project/${projectId}/alerts` }],
});
