import { useRouter } from "next/router";
import { api } from "@/src/utils/api";
import Page from "@/src/components/layouts/Page";
import { Button } from "@/src/components/design-system/Button/Button";
import { AppFrame } from "./AppFrame";

export default function AppViewPage() {
  const router = useRouter();
  const projectId =
    typeof router.query.projectId === "string" ? router.query.projectId : "";
  const appId =
    typeof router.query.appId === "string" ? router.query.appId : "";
  const placementId =
    typeof router.query.placementId === "string"
      ? router.query.placementId
      : "";
  const mount = api.apps.mount.useQuery(
    { projectId, placementId },
    {
      enabled: !!projectId && !!placementId,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
    },
  );
  const validMount =
    mount.data?.app.id === appId && mount.data.placement.surface === "app"
      ? mount.data
      : undefined;
  const content = validMount ? (
    <AppFrame
      key={`${validMount.placement.id}:${validMount.placement.version}:${validMount.placement.revision}`}
      mount={validMount}
    />
  ) : (
    <p role="alert">
      App is unavailable. Check that the placement is enabled and you still have
      access.
    </p>
  );

  return (
    <Page
      headerProps={{
        title: "App",
        actionButtonsRight: (
          <Button
            text="Configure"
            variant="outline"
            href={`/project/${projectId}/apps/${appId}`}
          />
        ),
      }}
    >
      <div
        data-sentry-block
        className="ph-no-capture flex min-h-0 flex-1 flex-col p-3"
      >
        {mount.isLoading ? <p>Loading app…</p> : content}
      </div>
    </Page>
  );
}
