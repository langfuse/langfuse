import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/router";
import { Button } from "@/src/components/design-system/Button/Button";
import Page from "@/src/components/layouts/Page";
import { RouteParamsPendingFallback } from "@/src/components/RouteParamsPendingFallback/RouteParamsPendingFallback";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import {
  agentViewPatch,
  blankViewPatch,
} from "@/src/features/views/patch/agentViewPatch";
import { useReadyRouteParams } from "@/src/hooks/useReadyRouteParams";
import { api } from "@/src/utils/api";

export default function ViewsIndexPage() {
  const route = useReadyRouteParams(["projectId"]);
  if (!route.ready) return <RouteParamsPendingFallback />;
  return <ViewsIndex projectId={route.params.projectId} />;
}

function ViewsIndex({ projectId }: { projectId: string }) {
  const router = useRouter();
  const views = api.views.all.useQuery({ projectId });
  const canWrite = useHasProjectAccess({ projectId, scope: "dashboards:CUD" });
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const create = api.views.create.useMutation();
  const remove = api.views.delete.useMutation({
    onSuccess: async () => {
      setPendingDelete(null);
      await views.refetch();
    },
  });

  function createView(kind: "agent" | "empty") {
    create.mutate(
      {
        projectId,
        name: kind === "agent" ? "Agent view" : "Empty view",
        patch: kind === "agent" ? agentViewPatch() : blankViewPatch(),
      },
      {
        onSuccess: (created) => {
          const suffix = kind === "empty" ? "?mode=edit" : "";
          router.push(`/project/${projectId}/views/${created.id}${suffix}`);
        },
      },
    );
  }

  return (
    <Page
      withPadding
      headerProps={{
        title: "Views",
        actionButtonsRight: canWrite ? (
          <div className="flex items-center gap-2">
            <Button
              text="New empty view"
              variant="outline"
              onClick={() => createView("empty")}
              disabled={create.isPending}
            />
            <Button
              text="New agent view"
              onClick={() => createView("agent")}
              disabled={create.isPending}
            />
          </div>
        ) : undefined,
      }}
    >
      {create.error ? (
        <p className="text-destructive mb-3 text-sm">{create.error.message}</p>
      ) : null}
      {views.isLoading ? (
        <p className="text-muted-foreground text-sm">Loading</p>
      ) : null}
      {views.data && views.data.length === 0 ? (
        <p className="text-muted-foreground text-sm">No views yet.</p>
      ) : null}
      <ul className="flex max-w-2xl flex-col gap-2">
        {views.data?.map((view) => (
          <li
            key={view.id}
            className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2"
          >
            <Link
              href={`/project/${projectId}/views/${view.id}`}
              className="min-w-0 flex-1"
            >
              <span className="block truncate font-bold" title={view.name}>
                {view.name}
              </span>
              <span className="text-muted-foreground text-xs">
                Updated {new Date(view.updatedAt).toLocaleString()}
              </span>
            </Link>
            {canWrite ? (
              <Button
                text={pendingDelete === view.id ? "Confirm delete" : "Delete"}
                variant={pendingDelete === view.id ? "destructive" : "ghost"}
                size="sm"
                onClick={() => {
                  if (pendingDelete === view.id) {
                    remove.mutate({ projectId, viewId: view.id });
                    return;
                  }
                  setPendingDelete(view.id);
                }}
              />
            ) : null}
          </li>
        ))}
      </ul>
    </Page>
  );
}
