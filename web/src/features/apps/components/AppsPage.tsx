import { useState } from "react";
import { useRouter } from "next/router";
import { api } from "@/src/utils/api";
import Page from "@/src/components/layouts/Page";
import { Button } from "@/src/components/design-system/Button/Button";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { AppSourceEditor } from "./AppSourceEditor";
import { type AppSource } from "../contracts";

export default function AppsPage() {
  const router = useRouter();
  const projectId =
    typeof router.query.projectId === "string" ? router.query.projectId : "";
  const access = api.apps.enabled.useQuery(
    { projectId },
    { enabled: !!projectId },
  );
  const content = access.data ? (
    <AppsContent projectId={projectId} />
  ) : (
    <p>Apps are not available for this project.</p>
  );

  return (
    <Page headerProps={{ title: "Apps" }} scrollable withPadding>
      {access.isLoading ? <p>Loading apps…</p> : content}
    </Page>
  );
}

function AppsContent({ projectId }: { projectId: string }) {
  const canConfigure = useHasProjectAccess({
    projectId,
    scope: "project:update",
  });

  return (
    <div
      data-sentry-block
      className="ph-no-capture flex max-w-4xl flex-col gap-6"
    >
      <p className="text-muted-foreground text-sm">
        Internal preview. Project admins configure immutable app versions and
        pin them to placements.
      </p>
      <section className="flex flex-col gap-3" aria-label="Saved apps">
        <SavedApps projectId={projectId} canConfigure={canConfigure} />
      </section>
      {canConfigure ? <CreateAppForm projectId={projectId} /> : null}
    </div>
  );
}

function SavedApps({
  projectId,
  canConfigure,
}: {
  projectId: string;
  canConfigure: boolean;
}) {
  const apps = api.apps.list.useQuery({ projectId });
  if (apps.isLoading) return <p>Loading saved apps…</p>;
  if (apps.isError) return <p role="alert">Apps could not be loaded.</p>;
  if (!apps.data || apps.data.length === 0)
    return (
      <p className="text-muted-foreground text-sm">
        No apps yet. Paste a prebuilt HTML app or connect an HTTPS app.
      </p>
    );
  return apps.data.map((app) => (
    <div
      key={app.id}
      className="flex items-center justify-between gap-3 rounded-md border p-4"
    >
      <div className="min-w-0">
        <p className="truncate font-bold" title={app.name}>
          {app.name}
        </p>
        <p className="text-muted-foreground text-sm">
          {app.versions.length} versions · {app.placements.length} placements
        </p>
      </div>
      <Button
        text={canConfigure ? "Manage app" : "Open app"}
        variant="outline"
        href={`/project/${projectId}/apps/${app.id}`}
      />
    </div>
  ));
}

function CreateAppForm({ projectId }: { projectId: string }) {
  const [name, setName] = useState("");
  const [source, setSource] = useState<AppSource>({ mode: "hosted", html: "" });
  const [error, setError] = useState("");
  const create = api.apps.create.useMutation();
  const router = useRouter();
  const utils = api.useUtils();

  async function save() {
    setError("");
    try {
      const app = await create.mutateAsync({ projectId, name, source });
      await utils.apps.list.invalidate({ projectId });
      await router.push(`/project/${projectId}/apps/${app.appId}`);
    } catch {
      setError(
        "App could not be saved. Check the name and source, then try again.",
      );
    }
  }

  return (
    <section className="flex flex-col gap-4 rounded-md border p-4">
      <h2 className="text-lg font-bold">New app</h2>
      <label className="flex flex-col gap-1 text-sm">
        Name
        <Input
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={100}
          placeholder="Project explorer"
        />
      </label>
      <AppSourceEditor value={source} onChange={setSource} />
      <div>
        <Button
          text="Create app"
          loading={create.isPending}
          disabled={
            !name.trim() ||
            !(source.mode === "hosted" ? source.html.trim() : source.url.trim())
          }
          onClick={save}
        />
      </div>
      {error ? (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      ) : null}
    </section>
  );
}
