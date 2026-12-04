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
  facetDraftFromFacet,
  facetDraftIsValid,
  facetDraftOutputDefinition,
  type FacetDraft,
} from "../topic-facet-draft";
import { TopicFacetForm } from "./TopicFacetForm";
import { TopicFacetTestPanel } from "./TopicFacetTestPanel";

export const NEW_TOPIC_FACET_ID = "new";

export const topicFacetHref = (projectId: string, facetId: string) =>
  `/project/${projectId}/topics/facets/${facetId}`;

type Mode = "create" | "edit" | "builtin";

/** Create, edit, or inspect a built-in facet, with tests on sample traces. */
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
  // Remounts per facet so the form starts from the loaded definition.
  return (
    <TopicFacetPageContent
      key={`${facetId}:${from ?? ""}`}
      projectId={projectId}
      facet={facet}
      facets={facets.data}
      initialBasedOnId={isNew ? from : null}
      ruleId={isNew ? ruleId : null}
    />
  );
}

function TopicFacetPageContent({
  projectId,
  facet,
  facets,
  initialBasedOnId,
  ruleId,
}: {
  projectId: string;
  facet: TopicFacet | undefined;
  facets: TopicFacet[];
  initialBasedOnId: string | null;
  /** The live map the page was opened from; a new facet can join it. */
  ruleId: string | null;
}) {
  const router = useRouter();
  const utils = api.useUtils();
  const canWrite = useHasProjectAccess({ projectId, scope: "topics:CUD" });
  const builtIns = facets.filter((item) => item.isBuiltIn);
  const mode = facetMode(facet);
  const copyOf = (id: string | null): FacetDraft => {
    const source = builtIns.find((item) => item.id === id);
    return source
      ? { ...facetDraftFromFacet(source), name: `${source.name} (custom)` }
      : EMPTY_FACET_DRAFT;
  };
  const [initialDraft] = useState<FacetDraft>(() =>
    facet ? facetDraftFromFacet(facet) : copyOf(initialBasedOnId),
  );
  const [draft, setDraft] = useState(initialDraft);
  const [basedOnId, setBasedOnId] = useState(initialBasedOnId);
  const maps = api.topics.maps.useQuery({ projectId });
  const usedByMaps = facet
    ? (maps.data?.rules.filter((rule) => rule.facetIds.includes(facet.id))
        .length ?? 0)
    : 0;
  const rule = maps.data?.rules.find((item) => item.id === ruleId);
  const [addToRule, setAddToRule] = useState(true);
  const saveFacet = api.topics.saveFacet.useMutation();
  const saveRule = api.topics.saveRule.useMutation();
  const saving = saveFacet.isPending || saveRule.isPending;
  const saveError = (saveFacet.error ?? saveRule.error)?.message;
  const outputDefinition = facetDraftOutputDefinition(draft);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initialDraft);
  const nextVersion = (facet?.versions[0]?.version ?? 0) + 1;
  const save = async () => {
    const saved = await saveFacet.mutateAsync({
      projectId,
      facetId: facet?.id,
      name: draft.name.trim(),
      description: draft.description.trim(),
      prompt: draft.prompt.trim(),
      outputDefinition,
    });
    const savedId = "id" in saved ? saved.id : saved.facetId;
    if (rule && addToRule && !rule.facetIds.includes(savedId))
      await saveRule.mutateAsync({
        projectId,
        id: rule.id,
        name: rule.name,
        filter: rule.filter,
        facetIds: [...rule.facetIds, savedId],
        sampling: rule.sampling,
      });
    await Promise.all([
      utils.topics.facets.invalidate({ projectId }),
      utils.topics.maps.invalidate({ projectId }),
      utils.topics.currentResults.invalidate({ projectId }),
    ]);
    await router.push(`/project/${projectId}/topics`);
  };

  const titles: Record<Mode, string> = {
    create: "New facet",
    builtin: `${facet?.name} (built-in)`,
    edit: `${facet?.name} · v${nextVersion - 1}`,
  };
  const title = titles[mode];
  const action =
    mode === "builtin" ? (
      <Button
        text="Duplicate to customize"
        disabled={!canWrite}
        onClick={() =>
          router.push(
            `${topicFacetHref(projectId, NEW_TOPIC_FACET_ID)}?from=${facet?.id}`,
          )
        }
      />
    ) : (
      <Button
        text={
          mode === "create" ? "Create facet" : `Save as version ${nextVersion}`
        }
        disabled={
          !canWrite || !facetDraftIsValid(draft) || (mode === "edit" && !dirty)
        }
        loading={saving}
        onClick={() => {
          // Mutation errors show under the form.
          save().catch(() => undefined);
        }}
      />
    );

  return (
    <Page
      scrollable={false}
      headerProps={{
        title,
        breadcrumb: [{ name: "Topics", href: `/project/${projectId}/topics` }],
        actionButtonsRight: action,
      }}
    >
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-2">
        <div className="min-h-0 overflow-y-auto border-r p-6">
          {mode === "builtin" && (
            <p className="bg-muted/40 text-muted-foreground mb-6 rounded-md border px-3 py-2.5 text-sm">
              Built-in facets are maintained by Langfuse and cannot be edited.
              You can still test them, or duplicate one to adapt its prompt.
            </p>
          )}
          {mode === "edit" && usedByMaps > 0 && (
            <p className="bg-muted/40 text-muted-foreground mb-6 rounded-md border px-3 py-2.5 text-sm">
              Used by {usedByMaps} live {usedByMaps === 1 ? "map" : "maps"}.
              Saving creates version {nextVersion}: new traces are summarized
              with it, and the maps refit on their next run.
            </p>
          )}
          <TopicFacetForm
            draft={draft}
            onChange={setDraft}
            readOnly={mode === "builtin" || !canWrite}
            lockName={mode === "edit"}
            startFrom={
              mode === "create"
                ? {
                    options: builtIns.map(({ id, name }) => ({ id, name })),
                    selectedId: basedOnId,
                    onSelect: (id) => {
                      setBasedOnId(id);
                      setDraft(copyOf(id));
                    },
                  }
                : undefined
            }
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
                  Future traces and refits of this map include the new facet.
                </span>
              </span>
            </label>
          )}
          {saveError && <TopicsErrorMessage message={saveError} />}
        </div>
        <div className="bg-muted/20 min-h-0 overflow-y-auto">
          <TopicFacetTestPanel
            projectId={projectId}
            prompt={draft.prompt}
            outputDefinition={outputDefinition}
            canRun={canWrite}
          />
        </div>
      </div>
    </Page>
  );
}

function facetMode(facet: TopicFacet | undefined): Mode {
  if (!facet) return "create";
  return facet.isBuiltIn ? "builtin" : "edit";
}
