import { encodeFiltersGeneric } from "@langfuse/shared";
import { useRouter } from "next/router";
import { api } from "@/src/utils/api";
import { RouteParamsPendingFallback } from "@/src/components/RouteParamsPendingFallback/RouteParamsPendingFallback";
import { useReadyRouteParams } from "@/src/hooks/useReadyRouteParams";
import { default as TracesTable } from "@/src/features/traces/TracesTable";
import { default as ScoresTable } from "@/src/features/scores/ScoresTable";
import { TablePeekViewTraceDetail } from "@/src/components/table/peek/TablePeekViewTraceDetail";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";
import { formatUsd } from "@/src/fns/formatting/formatUsd.pure";
import { StringParam, useQueryParam, withDefault } from "use-query-params";
import { DetailPageNav } from "@/src/features/navigate-detail-pages/DetailPageNav";
import { default as SessionsTable } from "@/src/features/sessions/SessionsTable";
import { cn } from "@/src/utils/tailwind";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { ActionButton } from "@/src/components/ActionButton";
import { LayoutDashboard } from "@langfuse/icons";
import Page from "@/src/components/layouts/Page";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import { default as ObservationsEventsTable } from "@/src/features/events/components/EventsTable";

const tabs = ["Traces", "Sessions", "Scores"] as const;

function formatUserActiveLabel(
  userData: {
    firstTrace?: Date | null;
    lastTrace?: Date | null;
  },
  isV4: boolean,
): string {
  if (userData.firstTrace) {
    return `${userData.firstTrace.toLocaleString()} - ${userData.lastTrace?.toLocaleString()}`;
  }
  if (isV4) {
    return "No activity yet";
  }
  return "No traces yet";
}

export default function UserDetailPage() {
  const route = useReadyRouteParams(["projectId", "userId"]);
  if (!route.ready) return <RouteParamsPendingFallback />;
  return (
    <UserDetailView
      projectId={route.params.projectId}
      userId={route.params.userId}
    />
  );
}

function UserDetailView({
  projectId,
  userId,
}: {
  projectId: string;
  userId: string;
}) {
  const router = useRouter();
  const { isV4 } = useReadPath();

  const userV3 = api.users.byId.useQuery(
    {
      projectId: projectId,
      userId,
    },
    { enabled: Boolean(projectId) && Boolean(userId) && !isV4 },
  );

  const userV4 = api.users.byIdFromEvents.useQuery(
    {
      projectId: projectId,
      userId,
    },
    { enabled: Boolean(projectId) && Boolean(userId) && isV4 },
  );

  const user = isV4 ? userV4 : userV3;
  const dashboardFilter = encodeFiltersGeneric([
    { column: "user", type: "string", operator: "=", value: userId },
  ]);

  const [currentTab, setCurrentTab] = useQueryParam(
    "tab",
    withDefault(StringParam, tabs[0]),
  );

  const renderTabContent = () => {
    switch (currentTab as (typeof tabs)[number]) {
      case "Sessions":
        return <SessionsTab userId={userId} projectId={projectId} />;
      case "Traces":
        return <TracesTab userId={userId} projectId={projectId} />;
      case "Scores":
        return <ScoresTab userId={userId} projectId={projectId} />;
      default:
        return null;
    }
  };

  const handleTabChange = async (tab: string) => {
    const newQuery = { ...router.query };
    for (const key of [
      "filter",
      "orderBy",
      "peek",
      "peekView",
      "sessionPeek",
      "traceId",
      "observation",
      "timestamp",
      "aggregation",
      "traceView",
    ]) {
      delete newQuery[key];
    }
    await router.replace({ query: newQuery });
    setCurrentTab(tab);
  };

  return (
    <Page
      headerProps={{
        title: userId,
        breadcrumb: [{ name: "Users", href: `/project/${projectId}/users` }],
        itemType: "USER",
        actionButtonsRight: (
          <>
            <ActionButton
              href={`/project/${projectId}?filter=${encodeURIComponent(dashboardFilter)}`}
              variant="secondary"
              icon={<LayoutDashboard size="base" color="default" />}
            >
              Dashboard
            </ActionButton>
            <DetailPageNav
              currentId={encodeURIComponent(userId)}
              path={(entry) =>
                `/project/${projectId}/users/${encodeURIComponent(entry.id)}`
              }
              listKey="users"
            />
          </>
        ),
      }}
    >
      <>
        {user.data && (
          <div className="flex flex-wrap gap-2 px-4 py-4">
            <Badge
              color="outline"
              text={`Observations: ${formatNumber(user.data.totalObservations, { notation: "compact" })}`}
            />
            <Badge
              color="outline"
              text={`Traces: ${formatNumber(user.data.totalTraces, { notation: "compact" })}`}
            />
            <Badge
              color="outline"
              text={`Total Tokens: ${formatNumber(user.data.totalTokens, { notation: "compact" })}`}
            />
            <Badge
              color="outline"
              text={`Total Cost: ${formatUsd(user.data.sumCalculatedTotalCost)}`}
            />
            <Badge
              color="outline"
              text={`Active: ${formatUserActiveLabel(user.data, isV4)}`}
            />
          </div>
        )}

        <div className="border-border border-t" />

        <div>
          <div className="sm:hidden">
            <label htmlFor="tabs" className="sr-only">
              Select a tab
            </label>
            <select
              id="tabs"
              name="tabs"
              className="border-border bg-background text-foreground block w-full rounded-sm py-2 pr-10 pl-3 text-base focus:outline-hidden sm:text-sm"
              defaultValue={currentTab}
              onChange={(e) => handleTabChange(e.currentTarget.value)}
            >
              {tabs.map((tab) => (
                <option key={tab}>{tab}</option>
              ))}
            </select>
          </div>
          <div className="hidden sm:block">
            <div className="border-border border-b">
              <nav className="-mb-px flex" aria-label="Tabs">
                {tabs.map((tab) => (
                  <button
                    key={tab}
                    className={cn(
                      tab === currentTab
                        ? "border-primary-accent text-foreground"
                        : "text-muted-foreground hover:border-border hover:text-foreground border-transparent",
                      "border-b-2 px-4 py-3 text-sm font-bold whitespace-nowrap",
                    )}
                    aria-current={tab === currentTab ? "page" : undefined}
                    onClick={() => handleTabChange(tab)}
                  >
                    {tab}
                  </button>
                ))}
              </nav>
            </div>
          </div>
        </div>
        <div className="flex flex-1 overflow-hidden">{renderTabContent()}</div>
      </>
    </Page>
  );
}

type TabProps = {
  userId: string;
  projectId: string;
};

function ScoresTab({ userId, projectId }: TabProps) {
  const { isV4 } = useReadPath();

  return (
    <ScoresTable
      projectId={projectId}
      userId={userId}
      hiddenColumns={["userId"]}
      renderTracePeek={({ closePeek, expandPeek }) => (
        <TablePeekViewTraceDetail
          projectId={projectId}
          itemType="TRACE"
          tableName="scores"
          closePeek={closePeek}
          expandPeek={expandPeek}
          isV4={isV4}
        />
      )}
    />
  );
}

function TracesTab({ userId, projectId }: TabProps) {
  const { isV4 } = useReadPath();

  if (isV4) {
    return (
      <ObservationsEventsTable
        projectId={projectId}
        userId={userId}
        omittedFilter={["userId"]}
        errorMessage="Couldn't load traces"
      />
    );
  }

  return (
    <TracesTable
      projectId={projectId}
      userId={userId}
      omittedFilter={["userId"]}
    />
  );
}

function SessionsTab({ userId, projectId }: TabProps) {
  const { isV4 } = useReadPath();

  return (
    <SessionsTable
      projectId={projectId}
      userId={userId}
      omittedFilter={["userIds"]}
      isV4={isV4}
    />
  );
}
