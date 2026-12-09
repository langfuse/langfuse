import { useState } from "react";
import { useRouter } from "next/router";
import { type TopicFacet } from "@langfuse/shared/topics";
import { ErrorPage } from "@/src/components/ErrorPage";
import Page from "@/src/components/layouts/Page";
import { Button } from "@/src/components/design-system/Button/Button";
import { Checkbox } from "@/src/components/design-system/Checkbox/Checkbox";
import { Spinner } from "@/src/components/layouts/Spinner";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { api } from "@/src/utils/api";
import { useCanViewTopics } from "../topicsAccess";
import { TopicsErrorMessage } from "../TopicsErrorMessage";
import {
  EMPTY_FACET_DRAFT,
  facetDraftError,
  facetDraftFromFacet,
  facetDraftOutputDefinition,
  facetDraftSettings,
  type FacetDraft,
} from "./topic-facet-draft";
import { TopicFacetForm } from "./TopicFacetForm";
import { TopicFacetTestPanel } from "./TopicFacetTestPanel";

export const NEW_TOPIC_FACET_ID = "new";

export const topicFacetHref = (projectId: string, facetId: string) =>
  `/project/${projectId}/topics/facets/${facetId}`;

/** Create or edit a custom facet, or view a built-in one and change its settings. */
export default function TopicFacetPage() {
  const router = useRouter();
  const projectId =
    typeof router.query.projectId === "string" ? router.query.projectId : "";
  const facetId =
    typeof router.query.facetId === "string" ? router.query.facetId : "";
  const from = typeof router.query.from === "string" ? router.query.from : null;
  const ruleId =
    typeof router.query.rule === "string" ? router.query.rule : null;
  const canView = useCanViewTopics(projectId);
  const facets = api.topics.facets.useQuery(
    { projectId },
    { enabled: Boolean(projectId) && canView },
  );
  if (!canView)
    return (
      <ErrorPage title="Not found" message="This page is not available." />
    );
  if (!facets.data)
    return (
      <Page headerProps={{ title: "Facet" }}>
        {facets.error ? (
          <TopicsErrorMessage message={facets.error.message} />
        ) : (
          <Spinner message="Loading facet" />
        )}
      </Page>
    );
  const isNew = facetId === NEW_TOPIC_FACET_ID;
  const facet = isNew
    ? undefined
    : facets.data.find((item) => item.id === facetId);
  if (!isNew && !facet)
    return <ErrorPage title="Not found" message="This facet does not exist." />;
  const source = isNew
    ? facets.data.find((item) => item.id === from)
    : undefined;
  // Remounts per facet so the form starts from the loaded definition.
  return (
    <TopicFacetPageContent
      key={`${facetId}:${from ?? ""}`}
      projectId={projectId}
      facet={facet}
      initialDraft={initialDraft(facet, source)}
      ruleId={isNew ? ruleId : null}
    />
  );
}

function initialDraft(
  facet: TopicFacet | undefined,
  source: TopicFacet | undefined,
): FacetDraft {
  if (facet) return facetDraftFromFacet(facet);
  if (source)
    return { ...facetDraftFromFacet(source), name: `${source.name} (custom)` };
  return EMPTY_FACET_DRAFT;
}

function TopicFacetPageContent({
  projectId,
  facet,
  initialDraft,
  ruleId,
}: {
  projectId: string;
  facet: TopicFacet | undefined;
  initialDraft: FacetDraft;
  /** The live map the page was opened from; a new facet can join it. */
  ruleId: string | null;
}) {
  const router = useRouter();
  const utils = api.useUtils();
  const canWrite = useHasProjectAccess({ projectId, scope: "topics:CUD" });
  const [draft, setDraft] = useState(initialDraft);
  const maps = api.topics.maps.useQuery({ projectId });
  const rule = maps.data?.rules.find((item) => item.id === ruleId);
  const [addToRule, setAddToRule] = useState(true);
  const saveFacet = api.topics.saveFacet.useMutation();
  const saveSettings = api.topics.saveFacetSettings.useMutation();
  const saveRule = api.topics.saveRule.useMutation();
  const saving =
    saveFacet.isPending || saveSettings.isPending || saveRule.isPending;
  const saveError = (saveFacet.error ?? saveSettings.error ?? saveRule.error)
    ?.message;
  const dirty = JSON.stringify(draft) !== JSON.stringify(initialDraft);
  const draftError = facetDraftError(draft);
  const builtIn = facet?.isBuiltIn === true;
  const version = Math.max(0, ...(facet?.versions ?? []).map((v) => v.version));

  const done = async () => {
    await Promise.all([
      utils.topics.facets.invalidate({ projectId }),
      utils.topics.maps.invalidate({ projectId }),
      utils.topics.currentResults.invalidate({ projectId }),
    ]);
    await router.push(`/project/${projectId}/topics`);
  };
  const save = async () => {
    if (builtIn && facet) {
      await saveSettings.mutateAsync({
        projectId,
        facetId: facet.id,
        settings: facetDraftSettings(draft),
      });
      return done();
    }
    const saved = await saveFacet.mutateAsync({
      projectId,
      facetId: facet?.id,
      name: draft.name.trim(),
      description: draft.description.trim(),
      prompt: draft.prompt.trim(),
      outputDefinition: facetDraftOutputDefinition(draft),
      settings: facetDraftSettings(draft),
    });
    const savedId = "facetId" in saved ? saved.facetId : saved.id;
    if (rule && addToRule && !rule.facetIds.includes(savedId))
      await saveRule.mutateAsync({
        projectId,
        id: rule.id,
        name: rule.name,
        filter: rule.filter,
        facetIds: [...rule.facetIds, savedId],
        sampling: rule.sampling,
      });
    await done();
  };

  const { title, saveText, editable } = pageMode(facet, version, canWrite);
  const actions = (
    <span className="flex items-center gap-2">
      {builtIn && facet && (
        <Button
          text="Duplicate to customize"
          variant="outline"
          disabled={!canWrite}
          onClick={() =>
            router.push(
              `${topicFacetHref(projectId, NEW_TOPIC_FACET_ID)}?from=${facet.id}`,
            )
          }
        />
      )}
      <Button
        text={saveText}
        disabled={!canWrite || !dirty || (!builtIn && draftError !== null)}
        loading={saving}
        onClick={() => {
          // Mutation errors show under the form.
          save().catch(() => undefined);
        }}
      />
    </span>
  );

  return (
    <Page
      scrollable={false}
      headerProps={{
        title,
        breadcrumb: [{ name: "Topics", href: `/project/${projectId}/topics` }],
        actionButtonsRight: actions,
      }}
    >
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-2">
        <div className="flex min-h-0 flex-col gap-4 overflow-y-auto border-r p-6">
          {builtIn && (
            <p className="bg-muted/40 text-muted-foreground rounded-md border px-3 py-2.5 text-sm">
              Langfuse maintains built-in facets, so their instructions and
              labels are fixed. You can change how maps and views use the
              labels, or duplicate the facet to adapt it.
            </p>
          )}
          {facet && !builtIn && (
            <p className="bg-muted/40 text-muted-foreground rounded-md border px-3 py-2.5 text-sm">
              Changing the instructions or labels creates version {version + 1}:
              new traces are summarized with it, and maps refit on their next
              run. Settings under Advanced keep the version.
            </p>
          )}
          <TopicFacetForm
            draft={draft}
            onChange={setDraft}
            editable={editable}
            lockName={Boolean(facet)}
          />
          {rule && (
            <label className="flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2.5 text-sm">
              <Checkbox
                checked={addToRule}
                onCheckedChange={(checked) => setAddToRule(checked === true)}
              />
              <span className="flex flex-col gap-0.5">
                <span className="text-xs font-bold">
                  Add to live map “{rule.name}”
                </span>
                <span className="text-muted-foreground text-xs">
                  New traces and refits of this map include the facet.
                </span>
              </span>
            </label>
          )}
          {dirty && !builtIn && draftError && (
            <p className="text-muted-foreground text-sm">{draftError}</p>
          )}
          {saveError && <TopicsErrorMessage message={saveError} />}
        </div>
        <div className="bg-muted/20 min-h-0 overflow-y-auto">
          <TopicFacetTestPanel
            projectId={projectId}
            prompt={draft.prompt}
            outputDefinition={facetDraftOutputDefinition(draft)}
            canRun={canWrite}
          />
        </div>
      </div>
    </Page>
  );
}

function pageMode(
  facet: TopicFacet | undefined,
  version: number,
  canWrite: boolean,
): {
  title: string;
  saveText: string;
  editable: "all" | "settings" | "none";
} {
  if (!facet)
    return {
      title: "New facet",
      saveText: "Create facet",
      editable: canWrite ? "all" : "none",
    };
  if (facet.isBuiltIn)
    return {
      title: `${facet.name} (built-in)`,
      saveText: "Save settings",
      editable: canWrite ? "settings" : "none",
    };
  return {
    title: `${facet.name} · v${version}`,
    saveText: "Save",
    editable: canWrite ? "all" : "none",
  };
}
