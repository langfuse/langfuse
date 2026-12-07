import { Edit } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import Page from "@/src/components/layouts/Page";
import { RouteParamsPendingFallback } from "@/src/components/RouteParamsPendingFallback/RouteParamsPendingFallback";
import ProjectHomePage from "@/src/features/dashboard/ProjectHomePage";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import {
  parseViewDefinition,
  type ViewDefinition,
} from "@/src/features/views/definition/schema";
import { ViewRenderer } from "@/src/features/views/page/ViewRenderer";
import { resolvePage } from "@/src/features/views/page/location";
import { resolveTemplate } from "@/src/features/views/data/template";
import { useHomeViewNavigation } from "@/src/features/views/page/useViewNavigation";
import {
  useViewTimeRange,
  ViewTimeRangePicker,
} from "@/src/features/views/page/ViewTimeRangePicker";
import { useReadyRouteParams } from "@/src/hooks/useReadyRouteParams";
import { api } from "@/src/utils/api";

/** Project Home: the view set as Home, or the home dashboard when there is none. */
export default function ProjectHome() {
  const route = useReadyRouteParams(["projectId"]);
  if (!route.ready) return <RouteParamsPendingFallback />;
  return <ProjectHomeLoader projectId={route.params.projectId} />;
}

function ProjectHomeLoader({ projectId }: { projectId: string }) {
  const home = api.views.home.useQuery({ projectId });
  if (home.isLoading)
    return (
      <Page withPadding scrollable headerProps={{ title: "Home" }}>
        <div className="bg-skeleton h-64 w-full rounded-md" />
      </Page>
    );
  const parsed = home.data ? parseViewDefinition(home.data.definition) : null;
  if (!home.data || !parsed?.ok) return <ProjectHomePage />;
  return (
    <HomeView
      key={`${home.data.id}:${String(home.data.updatedAt)}`}
      projectId={projectId}
      viewId={home.data.id}
      name={home.data.name}
      definition={parsed.definition}
    />
  );
}

function HomeView({
  projectId,
  viewId,
  name,
  definition,
}: {
  projectId: string;
  viewId: string;
  name: string;
  definition: ViewDefinition;
}) {
  const canWrite = useHasProjectAccess({ projectId, scope: "dashboards:CUD" });
  const navigation = useHomeViewNavigation(projectId);
  const { timeRange, setTimeRange, absolute } = useViewTimeRange();
  const { page, params } = resolvePage(
    definition,
    navigation.location.slug,
    navigation.location.param,
  );
  const isDetail = page.id !== definition.pages[0]!.id;
  const title = isDetail ? resolveTemplate(page.title, params) || name : name;
  return (
    <Page
      withPadding
      scrollable
      headerProps={{
        title,
        breadcrumb: [
          {
            name: "Home",
            href: isDetail
              ? navigation.hrefFor({ slug: definition.pages[0]!.slug })
              : undefined,
          },
          ...(isDetail ? [{ name: title }] : []),
        ],
        help: { description: "This view is set as the project Home." },
        actionButtonsRight: canWrite ? (
          <Button
            text="Edit view"
            icon={Edit}
            variant="outline"
            href={`/project/${encodeURIComponent(projectId)}/views/${encodeURIComponent(viewId)}?mode=edit`}
          />
        ) : undefined,
      }}
    >
      <ViewTimeRangePicker timeRange={timeRange} setTimeRange={setTimeRange} />
      <ViewRenderer
        projectId={projectId}
        definition={definition}
        navigation={navigation}
        timeRange={absolute}
      />
    </Page>
  );
}
