import { useState } from "react";
import { useRouter } from "next/router";
import { api, type RouterOutputs } from "@/src/utils/api";
import Page from "@/src/components/layouts/Page";
import { Button } from "@/src/components/design-system/Button/Button";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { Checkbox } from "@/src/components/design-system/Checkbox/Checkbox";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { type AppPlacement, type AppSource } from "../contracts";
import { AppSourceEditor } from "./AppSourceEditor";

type SavedApp = RouterOutputs["apps"]["list"][number];
type SavedPlacement = SavedApp["placements"][number];

export default function AppDetailsPage() {
  const router = useRouter();
  const projectId =
    typeof router.query.projectId === "string" ? router.query.projectId : "";
  const appId =
    typeof router.query.appId === "string" ? router.query.appId : "";
  const access = api.apps.enabled.useQuery(
    { projectId },
    { enabled: !!projectId },
  );
  const content = access.data ? (
    <AppDetails projectId={projectId} appId={appId} />
  ) : (
    <p>Apps are not available for this project.</p>
  );
  return (
    <Page headerProps={{ title: "App configuration" }} scrollable withPadding>
      {access.isLoading ? <p>Loading app…</p> : content}
    </Page>
  );
}

function AppDetails({
  projectId,
  appId,
}: {
  projectId: string;
  appId: string;
}) {
  const apps = api.apps.list.useQuery({ projectId });
  const canConfigure = useHasProjectAccess({
    projectId,
    scope: "project:update",
  });
  const app = apps.data?.find((candidate) => candidate.id === appId);
  if (apps.isLoading) return <p>Loading app…</p>;
  if (!app) return <p>App could not be loaded.</p>;

  return (
    <div
      data-sentry-block
      className="ph-no-capture flex max-w-4xl flex-col gap-6"
    >
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-bold">{app.name}</h1>
        <Button
          text="All apps"
          href={`/project/${projectId}/apps`}
          variant="outline"
        />
      </div>
      <section className="flex flex-col gap-3" aria-label="Placements">
        <h2 className="text-lg font-bold">Placements</h2>
        <p className="text-muted-foreground text-sm">
          Each placement pins one version. Saving another version leaves
          existing placements unchanged.
        </p>
        {app.placements.map((placement) => (
          <div
            key={placement.id}
            className="flex flex-col gap-3 rounded-md border p-4"
          >
            {canConfigure ? (
              <PlacementForm
                key={`${placement.id}:${placement.revision}`}
                projectId={projectId}
                app={app}
                initialPlacement={placement}
              />
            ) : (
              <p>
                {placement.surface} · Version {placement.version}
              </p>
            )}
            {placement.surface === "app" && placement.enabled ? (
              <div>
                <Button
                  text="Open app"
                  href={`/project/${projectId}/apps/${app.id}/view?placementId=${placement.id}`}
                  variant="outline"
                />
              </div>
            ) : null}
          </div>
        ))}
        {canConfigure ? (
          <details className="rounded-md border p-4">
            <summary className="cursor-pointer font-bold">
              Add placement
            </summary>
            <div className="pt-4">
              <PlacementForm
                key={app.versions.length}
                projectId={projectId}
                app={app}
                initialPlacement={null}
              />
            </div>
          </details>
        ) : null}
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-bold">Version history</h2>
        {app.versions.map((version) => (
          <p key={version.version} className="text-sm">
            Version {version.version} ·{" "}
            {version.mode === "hosted" ? "Hosted HTML" : "External HTTPS"} ·{" "}
            {new Date(version.createdAt).toLocaleString()}
          </p>
        ))}
      </section>
      {canConfigure ? (
        <AddVersionForm projectId={projectId} appId={appId} />
      ) : null}
    </div>
  );
}

function AddVersionForm({
  projectId,
  appId,
}: {
  projectId: string;
  appId: string;
}) {
  const [source, setSource] = useState<AppSource>({ mode: "hosted", html: "" });
  const [notice, setNotice] = useState("");
  const saveVersion = api.apps.addVersion.useMutation();
  const utils = api.useUtils();

  async function save() {
    setNotice("");
    try {
      const version = await saveVersion.mutateAsync({
        projectId,
        appId,
        source,
      });
      await utils.apps.list.invalidate({ projectId });
      setSource({ mode: "hosted", html: "" });
      setNotice(`Version ${version.version} saved. Pin a placement to use it.`);
    } catch {
      setNotice(
        "Version could not be saved. Check the source, then try again.",
      );
    }
  }

  return (
    <section className="flex flex-col gap-4 rounded-md border p-4">
      <h2 className="text-lg font-bold">New version</h2>
      <AppSourceEditor value={source} onChange={setSource} />
      <div>
        <Button
          text="Save version"
          loading={saveVersion.isPending}
          disabled={
            !(source.mode === "hosted" ? source.html.trim() : source.url.trim())
          }
          onClick={save}
        />
      </div>
      {notice ? (
        <p role="status" className="text-sm">
          {notice}
        </p>
      ) : null}
    </section>
  );
}

function PlacementForm({
  projectId,
  app,
  initialPlacement,
}: {
  projectId: string;
  app: SavedApp;
  initialPlacement: SavedPlacement | null;
}) {
  const [surface, setSurface] = useState<AppPlacement["surface"]>(
    initialPlacement?.surface ?? "app",
  );
  const [version, setVersion] = useState(
    String(initialPlacement?.version ?? app.versions[0]?.version ?? 1),
  );
  const [target, setTarget] = useState(() => {
    const config = initialPlacement?.config;
    if (!config) return "";
    if ("queueId" in config) return String(config.queueId);
    if ("dashboardId" in config) return String(config.dashboardId);
    if ("toolName" in config) return String(config.toolName);
    return "";
  });
  const [height, setHeight] = useState(
    String(
      initialPlacement && "heightPx" in initialPlacement.config
        ? initialPlacement.config.heightPx
        : 400,
    ),
  );
  const [scrollbars, setScrollbars] = useState(
    initialPlacement && "scrollbars" in initialPlacement.config
      ? Boolean(initialPlacement.config.scrollbars)
      : true,
  );
  const [enabled, setEnabled] = useState(initialPlacement?.enabled ?? true);
  const [notice, setNotice] = useState("");
  const savePlacement = api.apps.updatePlacement.useMutation();
  const utils = api.useUtils();

  async function save() {
    const layout = { heightPx: Number(height), scrollbars };
    const placement = buildPlacement(surface, target, layout);
    setNotice("");
    try {
      await savePlacement.mutateAsync({
        projectId,
        appId: app.id,
        ...(initialPlacement
          ? {
              placementId: initialPlacement.id,
              expectedRevision: initialPlacement.revision,
            }
          : {}),
        version: Number(version),
        enabled,
        placement,
      });
      await Promise.all([
        utils.apps.list.invalidate({ projectId }),
        utils.apps.mount.invalidate(),
      ]);
      setNotice("Placement saved.");
    } catch {
      setNotice(
        "Placement could not be saved. It may have changed; reload before retrying.",
      );
    }
  }

  const targetLabel = {
    app: "",
    annotation_queue: "Annotation queue ID",
    dashboard_widget: "Dashboard ID",
    tool_call: "Exact tool name",
  }[surface];
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm">
          Surface
          <SelectInput
            value={surface}
            options={[
              { value: "app", label: "Standalone page" },
              { value: "annotation_queue", label: "Annotation queue" },
              { value: "dashboard_widget", label: "Dashboard" },
              { value: "tool_call", label: "Tool observation" },
            ]}
            onValueChange={(next) => {
              setSurface(next);
              setTarget("");
            }}
            placeholder="Choose surface"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Pinned version
          <SelectInput
            noCapture
            value={version}
            options={app.versions.map((item) => ({
              value: String(item.version),
              label: `Version ${item.version} · ${item.mode}`,
            }))}
            onValueChange={setVersion}
            placeholder="Choose version"
          />
        </label>
      </div>
      {surface !== "app" ? (
        <>
          <label className="flex flex-col gap-1 text-sm">
            {targetLabel}
            <Input
              value={target}
              onChange={(event) => setTarget(event.target.value)}
              placeholder={targetLabel}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Height in pixels (120–1200)
            <Input
              type="number"
              min={120}
              max={1200}
              value={height}
              onChange={(event) => setHeight(event.target.value)}
            />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={scrollbars}
              onCheckedChange={(checked) => setScrollbars(checked === true)}
            />
            Allow scrolling inside app
          </label>
        </>
      ) : null}
      {surface === "tool_call" ? (
        <p className="text-muted-foreground text-xs">
          Appears in matching TOOL observation details. Inline calls inside chat
          messages are not included.
        </p>
      ) : null}
      {surface === "dashboard_widget" ? (
        <p className="text-muted-foreground text-xs">
          Appears as an app card beside the dashboard’s regular grid.
          Drag-and-drop app layout is not available in this preview.
        </p>
      ) : null}
      <label className="flex items-center gap-2 text-sm">
        <Checkbox
          checked={enabled}
          onCheckedChange={(checked) => setEnabled(checked === true)}
        />
        Enabled
      </label>
      <div>
        <Button
          text={initialPlacement ? "Save placement" : "Add placement"}
          variant="outline"
          loading={savePlacement.isPending}
          disabled={surface !== "app" && !target.trim()}
          onClick={save}
        />
      </div>
      {notice ? (
        <p role="status" className="text-sm">
          {notice}
        </p>
      ) : null}
    </div>
  );
}

function buildPlacement(
  surface: AppPlacement["surface"],
  target: string,
  layout: { heightPx: number; scrollbars: boolean },
): AppPlacement {
  switch (surface) {
    case "app":
      return { surface, config: {} };
    case "annotation_queue":
      return { surface, config: { queueId: target, ...layout } };
    case "dashboard_widget":
      return { surface, config: { dashboardId: target, ...layout } };
    case "tool_call":
      return { surface, config: { toolName: target, ...layout } };
  }
}
