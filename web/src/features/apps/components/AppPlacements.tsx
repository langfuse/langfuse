import dynamic from "next/dynamic";
import { api } from "@/src/utils/api";
import { useInternalFeaturesEnabled } from "@/src/features/feature-flags/hooks/useInternalFeaturesEnabled";
import { type AppPlacement, type AppResource } from "../contracts";

const AppFrame = dynamic(
  () => import("./AppFrame").then((module) => module.AppFrame),
  { ssr: false },
);

type PlacementTarget =
  | { surface: "annotation_queue"; queueId: string }
  | { surface: "dashboard_widget"; dashboardId: string }
  | { surface: "tool_call"; toolName: string };

function matchesTarget(placement: AppPlacement, target: PlacementTarget) {
  if (
    placement.surface === "annotation_queue" &&
    target.surface === "annotation_queue"
  )
    return placement.config.queueId === target.queueId;
  if (
    placement.surface === "dashboard_widget" &&
    target.surface === "dashboard_widget"
  )
    return placement.config.dashboardId === target.dashboardId;
  if (placement.surface === "tool_call" && target.surface === "tool_call")
    return placement.config.toolName === target.toolName;
  return false;
}

type AppPlacementsProps = {
  projectId: string;
  target: PlacementTarget;
  resource: AppResource | null;
};

export function AppPlacements(props: AppPlacementsProps) {
  const internalFeaturesEnabled = useInternalFeaturesEnabled();
  return internalFeaturesEnabled ? <EnabledAppPlacements {...props} /> : [];
}

function EnabledAppPlacements({
  projectId,
  target,
  resource,
}: AppPlacementsProps) {
  const access = api.apps.enabled.useQuery(
    { projectId },
    { enabled: !!projectId, staleTime: 60_000 },
  );
  const apps = api.apps.list.useQuery(
    { projectId },
    { enabled: access.data === true },
  );
  const placements =
    apps.data?.flatMap((app) =>
      app.placements
        .filter(
          (placement) => placement.enabled && matchesTarget(placement, target),
        )
        .map((placement) => ({ appName: app.name, placement })),
    ) ?? [];

  if (!access.data) return [];
  return placements.map(({ appName, placement }) => (
    <section
      key={placement.id}
      data-sentry-block
      className="ph-no-capture flex flex-col gap-2 rounded-md border p-3"
    >
      <h3 className="text-sm font-bold">{appName}</h3>
      <MountedPlacement
        projectId={projectId}
        placementId={placement.id}
        resource={resource}
      />
    </section>
  ));
}

function MountedPlacement({
  projectId,
  placementId,
  resource,
}: {
  projectId: string;
  placementId: string;
  resource: AppResource | null;
}) {
  const mount = api.apps.mount.useQuery(
    { projectId, placementId, ...(resource ? { resource } : {}) },
    { refetchOnWindowFocus: false, refetchOnReconnect: false },
  );
  if (mount.isLoading)
    return <p className="text-muted-foreground text-sm">Loading app…</p>;
  if (!mount.data)
    return (
      <p role="alert" className="text-muted-foreground text-sm">
        App is unavailable.
      </p>
    );
  return (
    <AppFrame
      key={`${mount.data.placement.id}:${mount.data.placement.version}:${mount.data.placement.revision}:${resource?.id ?? ""}`}
      mount={mount.data}
    />
  );
}
