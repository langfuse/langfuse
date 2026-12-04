import { useState } from "react";
import { useRouter } from "next/router";
import { Button } from "@/src/components/design-system/Button/Button";
import Page from "@/src/components/layouts/Page";
import { RouteParamsPendingFallback } from "@/src/components/RouteParamsPendingFallback/RouteParamsPendingFallback";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { NodeCanvas } from "@/src/features/views/components/NodeCanvas";
import { ViewStage } from "@/src/features/views/components/ViewStage";
import { parsePatch, type Patch } from "@/src/features/views/patch/schema";
import { useViewEvaluation } from "@/src/features/views/useViewEvaluation";
import { useReadyRouteParams } from "@/src/hooks/useReadyRouteParams";
import { api } from "@/src/utils/api";

function readPath(value: string | string[] | undefined) {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") return [value];
  return [];
}

function snapshot(name: string, patch: Patch) {
  return JSON.stringify({ name, patch });
}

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

function ViewLoader({
  projectId,
  viewId,
}: {
  projectId: string;
  viewId: string;
}) {
  const view = api.views.byId.useQuery({ projectId, viewId });
  if (view.isLoading) {
    return (
      <Page headerProps={{ title: "Views" }}>
        <p className="text-muted-foreground p-6 text-sm">Loading</p>
      </Page>
    );
  }
  if (!view.data) {
    return (
      <Page headerProps={{ title: "Views" }}>
        <p className="text-muted-foreground p-6 text-sm">View not found.</p>
      </Page>
    );
  }
  const parsed = parsePatch(view.data.patch);
  if (!parsed.ok) {
    return (
      <Page headerProps={{ title: view.data.name }}>
        <p className="text-destructive p-6 text-sm">{parsed.error}</p>
      </Page>
    );
  }
  return (
    <ViewEditor
      key={view.data.id}
      projectId={projectId}
      viewId={viewId}
      savedName={view.data.name}
      savedPatch={parsed.patch}
    />
  );
}

function ViewEditor({
  projectId,
  viewId,
  savedName,
  savedPatch,
}: {
  projectId: string;
  viewId: string;
  savedName: string;
  savedPatch: Patch;
}) {
  const router = useRouter();
  const utils = api.useUtils();
  const [name, setName] = useState(savedName);
  const [patch, setPatch] = useState(savedPatch);
  const [savedKey, setSavedKey] = useState(() =>
    snapshot(savedName, savedPatch),
  );
  const editing = router.query.mode === "edit";
  const path = readPath(router.query.path);
  const evaluation = useViewEvaluation({ projectId, patch, path });
  const canWrite = useHasProjectAccess({ projectId, scope: "dashboards:CUD" });
  const update = api.views.update.useMutation();
  const trimmed = name.trim();
  const nameOk =
    trimmed.length > 0 && trimmed.length <= 120 && !trimmed.includes("<");
  const dirty = snapshot(name, patch) !== savedKey;

  function toggle() {
    const query = { ...router.query };
    if (editing) delete query.mode;
    else query.mode = "edit";
    router.push({ pathname: router.pathname, query }, undefined, {
      shallow: true,
    });
  }

  function save() {
    if (!nameOk) return;
    update.mutate(
      { projectId, viewId, name: trimmed, patch },
      {
        onSuccess: () => {
          setName(trimmed);
          setSavedKey(snapshot(trimmed, patch));
          utils.views.byId.setData({ projectId, viewId }, (current) =>
            current ? { ...current, name: trimmed, patch } : current,
          );
          utils.views.all.invalidate({ projectId });
        },
      },
    );
  }

  return (
    <Page
      scrollable={!editing}
      headerProps={{
        title: name.trim() || "Views",
        actionButtonsRight: (
          <div className="flex items-center gap-2">
            <Button
              text={editing ? "View page" : "Edit patch"}
              variant="outline"
              onClick={toggle}
            />
            {canWrite ? (
              <Button
                text="Save"
                onClick={save}
                disabled={!dirty || !nameOk || update.isPending}
                loading={update.isPending}
              />
            ) : null}
            <Button
              text="All views"
              variant="text"
              href={`/project/${projectId}/views`}
            />
          </div>
        ),
      }}
    >
      {update.error ? (
        <p className="text-destructive px-3 py-2 text-sm">
          {update.error.message}
        </p>
      ) : null}
      {editing ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <NodeCanvas
            patch={patch}
            evaluation={evaluation.data}
            name={name}
            canWrite={canWrite}
            onName={setName}
            onPatch={setPatch}
          />
        </div>
      ) : (
        <ViewStage
          projectId={projectId}
          viewId={viewId}
          patch={patch}
          evaluation={evaluation.data}
          loading={evaluation.isFetching}
        />
      )}
    </Page>
  );
}
