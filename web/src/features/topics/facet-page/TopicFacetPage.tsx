import { useRef, useState } from "react";
import { useRouter } from "next/router";
import { type TopicFacet } from "@langfuse/shared/topics";
import { ErrorPage } from "@/src/components/ErrorPage";
import Page from "@/src/components/layouts/Page";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { Callout } from "@/src/components/design-system/Callout/Callout";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { Tag } from "@/src/components/design-system/Tag/Tag";
import { Spinner } from "@/src/components/layouts/Spinner";
import {
  useHaloComposer,
  visibleHaloComposer,
} from "@/src/features/in-app-agent/lib/useHaloComposer";
import { useViewCapture } from "@/src/features/posthog-analytics/useViewCapture";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { api } from "@/src/utils/api";
import { useCanViewTopics } from "../topicsAccess";
import {
  facetBackfillProperties,
  facetCreationSource,
} from "../topicsAnalytics";
import { TopicsErrorMessage } from "../TopicsErrorMessage";
import { useTopicsCapture } from "../useTopicsCapture";
import {
  EMPTY_FACET_DRAFT,
  facetDraftChange,
  facetDraftError,
  FACET_NAME_TAKEN,
  facetDraftFromFacet,
  facetDraftOutputDefinition,
  facetDraftOutputConfig,
  labelTableError,
  type FacetDraft,
  withDraftOutputConfig,
} from "./topic-facet-draft";
import { TopicFacetForm, type CopyFromFacet } from "./TopicFacetForm";
import {
  TopicFacetSavedDialog,
  type TopicFacetSavedSubmit,
} from "./TopicFacetSavedDialog";
import { TopicFacetTestPanel } from "./TopicFacetTestPanel";

export const NEW_TOPIC_FACET_ID = "new";

export const topicFacetHref = (projectId: string, facetId: string) =>
  `/project/${projectId}/topics/facets/${facetId}`;

/** Create or edit a custom facet, or view a built-in one and change its label display. */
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
      facets={facets.data}
      source={source}
      ruleId={isNew ? ruleId : null}
      duplicateRuleId={ruleId}
    />
  );
}

/** A copy of another facet. */
function copiedDraft(source: TopicFacet): FacetDraft {
  return { ...facetDraftFromFacet(source), name: `${source.name} (custom)` };
}

function facetKind(facet: TopicFacet) {
  const latest = Math.max(0, ...facet.versions.map((v) => v.version));
  const labeled = facet.versions.some(
    (version) => version.version === latest && version.outputDefinition?.labels,
  );
  return `${facet.isBuiltIn ? "Built-in" : "Custom"}, ${labeled ? "summary and labels" : "summary only"}`;
}

function TopicFacetPageContent({
  projectId,
  facet,
  facets,
  source,
  ruleId,
  duplicateRuleId,
}: {
  projectId: string;
  facet: TopicFacet | undefined;
  facets: TopicFacet[];
  source: TopicFacet | undefined;
  /** The live map the page was opened from; a new facet can join it. */
  ruleId: string | null;
  /** The live map a duplicate of this facet is opened from. */
  duplicateRuleId: string | null;
}) {
  const router = useRouter();
  const utils = api.useUtils();
  const canWrite = useHasProjectAccess({ projectId, scope: "topics:CUD" });
  const halo = visibleHaloComposer(useHaloComposer());
  const [initialDraft, setInitialDraft] = useState<FacetDraft>(() => {
    if (facet) return facetDraftFromFacet(facet);
    return source ? copiedDraft(source) : EMPTY_FACET_DRAFT;
  });
  const [draft, setDraft] = useState(initialDraft);
  const [copiedFrom, setCopiedFrom] = useState(source);
  const maps = api.topics.maps.useQuery({ projectId });
  const saveFacet = api.topics.saveFacet.useMutation();
  const saveOutputConfig = api.topics.saveFacetOutputConfig.useMutation();
  const addToMaps = api.topics.addFacetToMaps.useMutation();
  const saving = saveFacet.isPending || saveOutputConfig.isPending;
  const saveError = (saveFacet.error ?? saveOutputConfig.error)?.message;

  const isNew = !facet;
  const capture = useTopicsCapture();
  const [entry] = useState(
    () =>
      ({
        startMode: source ? "duplicate" : "scratch",
        initialSource: facetCreationSource(source),
      }) as const,
  );
  const creation = {
    ...entry,
    source: facetCreationSource(copiedFrom),
  } as const;
  useViewCapture(isNew && canWrite ? "new" : null, () =>
    capture("topics:facet_creation_started", creation),
  );
  // Keep the submitted source even if the draft changes while saving.
  const savedCreation = useRef(creation);
  const captureBackfill = (submit?: TopicFacetSavedSubmit) =>
    capture("topics:facet_creation_backfill_chosen", {
      ...savedCreation.current,
      ...facetBackfillProperties(maps.data?.rules ?? [], submit),
    });

  const builtIn = facet?.isBuiltIn === true;
  const version = Math.max(0, ...(facet?.versions ?? []).map((v) => v.version));
  const change = facetDraftChange(initialDraft, draft);
  // A version saved elsewhere, e.g. by Halo, replaces the form, keeping display edits; other edits raise a callout.
  const [loadedVersion, setLoadedVersion] = useState(version);
  if (facet && version !== loadedVersion) {
    const latest = facetDraftFromFacet(facet);
    if (change !== "version" || facetDraftChange(latest, draft) === "none") {
      setLoadedVersion(version);
      setInitialDraft(latest);
      setDraft(
        change === "config" ? withDraftOutputConfig(latest, draft) : latest,
      );
    }
  }
  const newerVersion = facet && version !== loadedVersion ? version : null;
  // A facet just saved stays on this page behind the saved dialog.
  const savedId =
    saveFacet.data && "versions" in saveFacet.data ? saveFacet.data.id : null;
  const nameTaken =
    isNew &&
    facets.some(
      (item) =>
        item.id !== savedId &&
        item.name.trim().toLowerCase() === draft.name.trim().toLowerCase(),
    );
  // The server repeats the check, for a facet created since the list loaded.
  const nameError =
    nameTaken ||
    (saveFacet.error?.message === FACET_NAME_TAKEN &&
      saveFacet.variables?.name === draft.name.trim())
      ? FACET_NAME_TAKEN
      : null;
  const draftError = facetDraftError(draft) ?? (nameTaken ? nameError : null);
  const editable = facetEditable(builtIn, canWrite);

  const backToTopics = () =>
    router.push(
      `/project/${projectId}/topics${ruleId ? `?map=live_${ruleId}` : ""}`,
    );
  const invalidate = () =>
    Promise.all([
      utils.topics.facets.invalidate({ projectId }),
      utils.topics.maps.invalidate({ projectId }),
      utils.topics.currentResults.invalidate({ projectId }),
      utils.topics.forTrace.invalidate({ projectId }),
      utils.topics.facetUpdates.invalidate({ projectId }),
    ]);

  const save = async (
    openSaved: (saved: { id: string; name: string }) => void,
  ) => {
    // Each save shows only its own outcome.
    saveFacet.reset();
    saveOutputConfig.reset();
    if (facet && (builtIn || change === "config")) {
      const outputConfig = facetDraftOutputConfig(draft);
      if (outputConfig)
        await saveOutputConfig.mutateAsync({
          projectId,
          facetId: facet.id,
          outputConfig,
        });
      await invalidate();
      setInitialDraft(draft);
      return;
    }
    const saved = await saveFacet.mutateAsync({
      projectId,
      facetId: facet?.id,
      name: draft.name.trim(),
      description: draft.description.trim(),
      prompt: draft.prompt.trim(),
      outputDefinition: facetDraftOutputDefinition(draft),
      outputConfig: facetDraftOutputConfig(draft),
    });
    if ("versions" in saved) {
      savedCreation.current = creation;
      capture("topics:facet_creation_saved", creation);
    }
    await invalidate();
    if ("versions" in saved) openSaved({ id: saved.id, name: saved.name });
    else setInitialDraft(draft);
  };

  const submitSaved = async (
    saved: { id: string; name: string },
    submit: TopicFacetSavedSubmit,
  ) => {
    await addToMaps.mutateAsync({
      projectId,
      facetId: saved.id,
      ruleIds: submit.ruleIds,
      backfillTraces: submit.backfillTraces,
    });
    captureBackfill(submit);
    await invalidate();
    await router.push(
      `/project/${projectId}/topics?map=live_${submit.ruleIds[0]}&topicFacet=${saved.id}`,
    );
  };

  const { footerNote, primaryText, primaryDisabled } = footerState({
    isNew,
    builtIn,
    change,
    regroups: initialDraft.mode !== draft.mode,
    draftError,
    labelError: labelTableError(draft),
    canSave: canWrite,
    canSaveConfig: editable !== "none",
  });

  const copyFrom: CopyFromFacet[] = facets.map((item) => ({
    id: item.id,
    name: item.name,
    kind: facetKind(item),
  }));

  return (
    <DialogController<{ id: string; name: string }>
      onDismiss={() => {
        if (!addToMaps.isPending && !addToMaps.isSuccess) captureBackfill();
        backToTopics().catch(() => undefined);
      }}
      renderDialog={({ state }) => (
        <TopicFacetSavedDialog
          projectId={projectId}
          facet={state}
          fromRule={maps.data?.rules.find((rule) => rule.id === ruleId)}
          rules={maps.data?.rules ?? []}
          submitting={addToMaps.isPending}
          error={addToMaps.error?.message ?? null}
          onSubmit={(submit) => {
            // Mutation errors show in the dialog.
            submitSaved(state, submit).catch(() => undefined);
          }}
        />
      )}
    >
      {({ openDialog }) => (
        <Page
          scrollable={false}
          headerProps={{
            title: isNew ? "New facet" : (facet?.name ?? "Facet"),
            breadcrumb: [
              { name: "Topics", href: `/project/${projectId}/topics` },
            ],
            actionButtonsLeft: facet ? (
              <>
                <Badge text={`# ${version}`} color="outline" size="lg" />
                {builtIn && <Tag text="built-in" />}
              </>
            ) : undefined,
            actionButtonsRight:
              facet && builtIn ? (
                <Button
                  text="Duplicate to customize"
                  variant="outline"
                  size="sm"
                  disabled={!canWrite}
                  onClick={() =>
                    router.push(
                      `${topicFacetHref(projectId, NEW_TOPIC_FACET_ID)}?from=${facet.id}${duplicateRuleId ? `&rule=${duplicateRuleId}` : ""}`,
                    )
                  }
                />
              ) : undefined,
          }}
        >
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-2">
              <div className="min-h-0 overflow-y-auto border-r p-6">
                {builtIn && (
                  <p className="bg-muted/40 text-muted-foreground mb-4 rounded-md border px-3 py-2.5 text-sm">
                    Langfuse maintains built-in facets, so their instructions
                    and labels are fixed. You can still change how maps show
                    their labels, or duplicate the facet to adapt it.
                  </p>
                )}
                {newerVersion !== null && facet && (
                  <div className="mb-4">
                    <Callout
                      variant="warning"
                      align="top"
                      actions={[
                        {
                          type: "button",
                          label: `Load version ${newerVersion}`,
                          onClick: () => {
                            const latest = facetDraftFromFacet(facet);
                            setLoadedVersion(newerVersion);
                            setInitialDraft(latest);
                            setDraft(latest);
                          },
                        },
                      ]}
                    >
                      <span>
                        Version {newerVersion} was saved while you were editing.
                        Saving now replaces it with your edits.
                      </span>
                    </Callout>
                  </div>
                )}
                <TopicFacetForm
                  draft={draft}
                  onChange={setDraft}
                  editable={editable}
                  isNew={isNew}
                  halo={isNew && canWrite ? halo : undefined}
                  improveWithHalo={
                    facet && editable === "all" && halo
                      ? {
                          halo,
                          facet: { id: facet.id, name: facet.name, version },
                        }
                      : undefined
                  }
                  labelError={labelTableError(draft)}
                  nameError={nameError}
                  copyFrom={
                    isNew
                      ? {
                          facets: copyFrom,
                          copiedFrom: copiedFrom?.name ?? null,
                          onPick: (id) => {
                            const picked = facets.find(
                              (item) => item.id === id,
                            );
                            setCopiedFrom(picked);
                            setDraft(
                              picked ? copiedDraft(picked) : EMPTY_FACET_DRAFT,
                            );
                          },
                        }
                      : undefined
                  }
                />
              </div>
              <div className="bg-muted/20 flex min-h-0 flex-col overflow-y-auto">
                <TopicFacetTestPanel
                  projectId={projectId}
                  prompt={draft.prompt}
                  outputDefinition={facetDraftOutputDefinition(draft)}
                  outputError={labelTableError(draft)}
                  canRun={canWrite}
                  onTestStarted={() => {
                    if (isNew)
                      capture("topics:facet_creation_test_started", creation);
                  }}
                />
              </div>
            </div>
            <footer className="bg-background flex shrink-0 items-center gap-3 border-t px-6 py-3">
              <span
                className="text-muted-foreground min-w-0 flex-1 truncate text-sm"
                title={footerNote}
              >
                {saveError ?? footerNote}
              </span>
              <Button
                text="Close"
                variant="outline"
                onClick={() => {
                  backToTopics().catch(() => undefined);
                }}
              />
              <Button
                text={primaryText}
                disabled={primaryDisabled}
                loading={saving}
                onClick={() => {
                  // Mutation errors show in the footer.
                  save((saved) => openDialog(saved)).catch(() => undefined);
                }}
              />
            </footer>
          </div>
        </Page>
      )}
    </DialogController>
  );
}

function facetEditable(
  builtIn: boolean,
  canWrite: boolean,
): "all" | "config" | "none" {
  if (!canWrite) return "none";
  // A built-in facet only changes how maps show its labels.
  return builtIn ? "config" : "all";
}

/** The footer's note and primary action for the pending change. */
function footerState(input: {
  isNew: boolean;
  builtIn: boolean;
  change: "none" | "config" | "version";
  /** The clustering mode changed, which applies at the next fit, not on read. */
  regroups: boolean;
  draftError: string | null;
  labelError: string | null;
  canSave: boolean;
  canSaveConfig: boolean;
}) {
  if (input.isNew)
    return {
      footerNote: input.draftError ?? "",
      primaryText: "Create facet",
      primaryDisabled: !input.canSave || input.draftError !== null,
    };
  if (input.change === "version")
    return {
      footerNote:
        "Instructions or labels changed: new traces use them, and maps update on their next refresh.",
      primaryText: "Save",
      primaryDisabled: !input.canSave || input.draftError !== null,
    };
  if (input.change === "config")
    return {
      footerNote: input.regroups
        ? "Topic grouping changed: maps regroup on their next refresh."
        : "Only how labels show changed: maps update right away.",
      primaryText: "Save",
      primaryDisabled: !input.canSaveConfig || input.labelError !== null,
    };
  return {
    footerNote: "No changes.",
    primaryText: "Save",
    primaryDisabled: true,
  };
}
