import { useRouter } from "next/router";
import { Edit, HomeIcon } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import Page from "@/src/components/layouts/Page";
import { RouteParamsPendingFallback } from "@/src/components/RouteParamsPendingFallback/RouteParamsPendingFallback";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { showErrorToast } from "@/src/features/notifications/showErrorToast";
import { classifyTrpcToastError } from "@/src/utils/trpcErrorClassification";
import {
  parseViewDefinition,
  type ViewDefinition,
} from "@/src/features/views/definition/schema";
import { ViewRenderer } from "@/src/features/views/page/ViewRenderer";
import { resolvePage } from "@/src/features/views/page/location";
import { resolveTemplate } from "@/src/features/views/data/template";
import { usePathViewNavigation } from "@/src/features/views/page/useViewNavigation";
import {
  useViewTimeRange,
  ViewTimeRangePicker,
} from "@/src/features/views/page/ViewTimeRangePicker";
import { ViewEditor } from "@/src/features/views/editor/ViewEditor";
import { useReadyRouteParams } from "@/src/hooks/useReadyRouteParams";
import { api } from "@/src/utils/api";

export default function ViewScreen() {
  const route = useReadyRouteParams(["projectId", "viewId"]);
  if (!route.ready) return <RouteParamsPendingFallback />;
  return (
    <ViewLoader
      projectId={route.params.projectId}
      viewId={route.params.viewId}
    />
  );
}

function ViewMessage({ title, message }: { title: string; message: string }) {
  return (
    <Page withPadding headerProps={{ title }}>
      <p className="text-muted-foreground text-sm">{message}</p>
    </Page>
  );
}

function ViewLoader({
  projectId,
  viewId,
}: {
  projectId: string;
  viewId: string;
}) {
  const view = api.views.byId.useQuery({ projectId, viewId });
  if (view.isLoading) return <ViewMessage title="Views" message="Loading" />;
  if (!view.data)
    return <ViewMessage title="Views" message="View not found." />;
  const parsed = parseViewDefinition(view.data.definition);
  if (!parsed.ok)
    return <ViewMessage title={view.data.name} message={parsed.error} />;
  return (
    <ViewDetail
      key={`${view.data.id}:${String(view.data.updatedAt)}`}
      projectId={projectId}
      view={view.data}
      definition={parsed.definition}
    />
  );
}

function ViewDetail({
  projectId,
  view,
  definition,
}: {
  projectId: string;
  view: {
    id: string;
    name: string;
    description: string | null;
    isHome: boolean;
  };
  definition: ViewDefinition;
}) {
  const router = useRouter();
  const canWrite = useHasProjectAccess({ projectId, scope: "dashboards:CUD" });
  const navigation = usePathViewNavigation(projectId, view.id);
  const { timeRange, setTimeRange, absolute } = useViewTimeRange();
  const utils = api.useUtils();
  const setHome = api.views.setHome.useMutation({
    onSuccess: () => utils.views.invalidate(),
    onError: (error) =>
      showErrorToast(
        "Could not change the project home",
        error.message,
        classifyTrpcToastError(error, "views.setHome"),
      ),
  });
  const editing = canWrite && router.query.mode === "edit";
  const { page, params } = resolvePage(
    definition,
    navigation.location.slug,
    navigation.location.param,
  );
  const isDetail = !editing && page.id !== definition.pages[0]!.id;
  const title = isDetail
    ? resolveTemplate(page.title, params) || view.name
    : view.name;
  const setMode = (mode: "edit" | undefined) => {
    const query = Object.fromEntries(
      Object.entries(router.query).filter(([key]) => key !== "mode"),
    );
    router.push(
      { pathname: router.pathname, query: mode ? { ...query, mode } : query },
      undefined,
      { shallow: true },
    );
  };

  return (
    <Page
      withPadding
      scrollable
      headerProps={{
        title,
        breadcrumb: [
          {
            name: "Views",
            href: `/project/${encodeURIComponent(projectId)}/views`,
          },
          {
            name: view.name,
            href: isDetail
              ? navigation.hrefFor({ slug: definition.pages[0]!.slug })
              : undefined,
          },
          ...(isDetail ? [{ name: title }] : []),
        ],
        help: view.description ? { description: view.description } : undefined,
        actionButtonsRight:
          canWrite && !editing ? (
            <div className="flex items-center gap-2">
              <Button
                text={view.isHome ? "Remove from Home" : "Set as Home"}
                icon={HomeIcon}
                variant="outline"
                loading={setHome.isPending}
                onClick={() =>
                  setHome.mutate({
                    projectId,
                    viewId: view.isHome ? null : view.id,
                  })
                }
              />
              <Button
                text="Edit"
                icon={Edit}
                variant="outline"
                onClick={() => setMode("edit")}
              />
            </div>
          ) : undefined,
      }}
    >
      <ViewTimeRangePicker timeRange={timeRange} setTimeRange={setTimeRange} />
      {editing ? (
        <ViewEditor
          projectId={projectId}
          viewId={view.id}
          initialDefinition={definition}
          initialSlug={navigation.location.slug}
          initialParam={navigation.location.param}
          timeRange={absolute}
          onClose={() => setMode(undefined)}
        />
      ) : (
        <ViewRenderer
          projectId={projectId}
          definition={definition}
          navigation={navigation}
          timeRange={absolute}
        />
      )}
    </Page>
  );
}
