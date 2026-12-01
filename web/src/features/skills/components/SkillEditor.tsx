/* eslint-disable @repo/no-length-as-boolean */
import {
  type ComponentProps,
  useCallback,
  useMemo,
  useRef,
  useState,
} from "react";
import { useMediaQuery } from "react-responsive";
import dynamic from "next/dynamic";
import { StringParam, useQueryParam, withDefault } from "use-query-params";
import { useStore } from "zustand";
import { useShallow } from "zustand/react/shallow";
import {
  Download,
  ChevronDown,
  SquareArrowOutUpRight,
  Loader2,
  Pencil,
  Sparkles,
  TriangleAlert,
  RotateCcw,
  Save,
  Terminal,
} from "@langfuse/icons";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { SkillLinkedTraces } from "@/src/features/skills/components/SkillLinkedTraces";
import { SkillUsage } from "@/src/features/skills/components/SkillUsage";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import Page from "@/src/components/layouts/Page";
import { Button } from "@/src/components/ui/button";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { Button as DesignSystemButton } from "@/src/components/design-system/Button/Button";
import { InstallSkillDialog } from "@/src/features/skills/components/InstallSkillDialog";
import { useSkillHaloActions } from "@/src/features/skills/components/useSkillHaloActions";
import { useIsInAppAgentLauncherVisible } from "@/src/features/in-app-agent/components/InAppAiAgentProvider";
import { showErrorToast } from "@/src/features/notifications/showErrorToast";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { createSkillVersionFromDraft } from "@/src/features/skills/actions/createSkillVersion";
import { downloadSkillVersion } from "@/src/features/skills/actions/downloadSkillVersion";
import { useUiExportsDisabledReason } from "@/src/ee/features/ui-exports/hooks/useUiExportsDisabledReason";
import { saveSkillLabels } from "@/src/features/skills/actions/saveSkillLabels";
import { saveSkillTags } from "@/src/features/skills/actions/saveSkillTags";
import { CreateSkillVersionDialog } from "@/src/features/skills/components/CreateSkillVersionDialog";
import { Dropzone } from "@/src/components/design-system/Dropzone/Dropzone";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/src/components/ui/resizable";
import {
  SkillFileExplorer,
  type SkillFileExplorerState,
} from "@/src/features/skills/components/SkillFileExplorer";
import { importSkillFiles } from "@/src/features/skills/actions/importSkillFiles";
import {
  getParentFolderPaths,
  parentFolder,
} from "@/src/features/skills/components/skillFileTree";
import { classifyTrpcToastError } from "@/src/utils/trpcErrorClassification";
import {
  createSkillDraftFile,
  type SkillDraftFile,
  type SkillEditorInitialValue,
  type SkillEditorStore,
} from "@/src/features/skills/components/skillEditorStore";
import {
  SkillLabelsSelect,
  SkillTagsSelect,
} from "@/src/features/skills/components/SkillMetadataSelect";
import { SkillVersionHistory } from "@/src/features/skills/components/SkillVersionHistory";
import { SkillFileView } from "@/src/features/skills/components/SkillFileView";
import { useSkillFileContents } from "@/src/features/skills/hooks/useSkillFileContents";
import { useLangfuseV4WriteMode } from "@/src/features/organizations/hooks";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import {
  parseSkillFrontmatterMetadata,
  SKILL_NAME_RULES,
} from "@/src/features/skills/utils/parseSkillFrontmatterMetadata";
import { api } from "@/src/utils/api";
import { cn } from "@/src/utils/tailwind";

const SkillAnalytics = dynamic(() =>
  import("@/src/features/skills/components/SkillAnalytics").then(
    (module) => module.SkillAnalytics,
  ),
);

export function SkillEditor({
  projectId,
  store,
  canCreate,
  view,
  onCreated,
  history,
  metadataOptions,
  headerProps,
}: {
  headerProps: ComponentProps<typeof Page>["headerProps"];
  projectId: string;
  store: SkillEditorStore;
  canCreate: boolean;
  view:
    | { kind: "draft"; onDiscard: () => Promise<void> }
    | {
        kind: "version";
        skillId: string;
        hasDraft: boolean;
        onEdit: () => Promise<void>;
      };
  onCreated: (created: { name: string; version: number }) => Promise<void>;
  history:
    | { kind: "new" }
    | {
        kind: "versions";
        versions: Array<{
          version: number;
          labels: string[];
          commitMessage: string | null;
          createdAt: Date;
          createdBy: string;
          creator: string | null | undefined;
        }>;
        selectedVersion: number;
        draftStore: SkillEditorStore | null;
        onSelectDraft: () => Promise<void>;
        hasMore: boolean;
        isLoadingMore: boolean;
        loadMoreError: boolean;
        onLoadMore: () => void;
        onSelect: (version: number) => Promise<void>;
      };
  metadataOptions: { labels: string[]; tags: string[] };
}) {
  const dirty = useStore(store, (state) => state.dirty);
  const isImporting = useStore(store, (state) => state.isImporting);
  const fileCount = useStore(store, (state) => Object.keys(state.files).length);
  const name = useStore(store, (state) => state.name);
  const isHaloVisible = useIsInAppAgentLauncherVisible();
  const baseVersion = useStore(store, (state) => state.baseVersion);
  const labels = useStore(store, (state) => state.labels);
  const tags = useStore(store, (state) => state.tags);
  const skillMarkdown = useStore(
    store,
    (state) => state.files["SKILL.md"]?.content,
  );
  const metadata =
    skillMarkdown === undefined
      ? null
      : parseSkillFrontmatterMetadata(skillMarkdown);
  const draftName = metadata?.name.trim() ?? name;
  const nameError = useMemo(() => {
    if (skillMarkdown === undefined) return null;
    return metadata
      ? metadata.nameError
      : `Add valid YAML frontmatter with a name in SKILL.md. ${SKILL_NAME_RULES}`;
  }, [skillMarkdown, metadata]);
  const hasNameChanged =
    baseVersion !== null &&
    skillMarkdown !== undefined &&
    (metadata?.name.trim() ?? "") !== name;
  const createsNewSkill = baseVersion === null || hasNameChanged;
  const nameAvailability = api.skills.all.useQuery(
    { projectId, name: draftName, page: 1, limit: 1 },
    { enabled: createsNewSkill && !nameError && Boolean(draftName) },
  );
  const isCheckingName =
    createsNewSkill && !nameError && nameAvailability.isPending;
  const createDisabledReason = useMemo(() => {
    if (!createsNewSkill || nameError) return nameError;
    if (nameAvailability.data?.data.length) {
      return `A skill named "${draftName}" already exists. Choose a different name.`;
    }
    if (nameAvailability.isError) {
      return "Could not check whether this skill name is available. Please try again.";
    }
    return nameError;
  }, [
    createsNewSkill,
    nameError,
    nameAvailability.data,
    nameAvailability.isError,
    draftName,
  ]);
  const nameWarning = [
    hasNameChanged
      ? `Versions must keep the name "${name}". Reset the name or create a new skill.`
      : null,
    createDisabledReason,
  ]
    .filter(Boolean)
    .join(" ");
  const createVersion = api.skills.createVersion.useMutation();
  const setVersionLabels = api.skills.setLabels.useMutation();
  const setVersionTags = api.skills.setTags.useMutation();
  const utils = api.useUtils();
  const capture = usePostHogClientCapture();
  const [isSaving, setIsSaving] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const isDraft = view.kind === "draft";
  const { isV4 } = useReadPath();
  const v4WriteMode = useLangfuseV4WriteMode();
  const canReadMetrics = v4WriteMode !== null && v4WriteMode !== "legacy";
  const [selectedTab, setSelectedTab] = useQueryParam(
    "tab",
    withDefault(StringParam, "files"),
  );
  const activeTab =
    isV4 &&
    !isDraft &&
    ["usage", "linked-traces", "metrics"].includes(selectedTab)
      ? "usage"
      : "files";
  const canEditFiles = isDraft && canCreate && !isSaving;
  const isDesktop = useMediaQuery({ query: "(min-width: 768px)" });
  const [treeState, setTreeState] = useState<SkillFileExplorerState>(() => ({
    selectedFolder: "",
    expandedFolders: new Set(store.getState().folders),
    pendingEntry: null,
  }));
  const handleSelectFile = (path: string) => {
    store.getState().actions.selectFile(path);
    setTreeState((current) => ({
      ...current,
      selectedFolder: parentFolder(path),
      expandedFolders: new Set([
        ...current.expandedFolders,
        ...getParentFolderPaths([path]),
      ]),
    }));
  };
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const showUpload = canEditFiles && isUploadOpen;
  const uploadPanelRef = useRef<HTMLElement | null>(null);
  const focusUploadPanel = useCallback((node: HTMLElement | null) => {
    uploadPanelRef.current = node;
    if (!node) return;
    const previousFocus = document.activeElement;
    node.focus();
    return () => {
      uploadPanelRef.current = null;
      requestAnimationFrame(() => {
        if (previousFocus instanceof HTMLElement) previousFocus.focus();
      });
    };
  }, []);
  const cancelUpload = () => {
    if (!store.getState().isImporting) setIsUploadOpen(false);
  };
  const createButtonTitle = canCreate
    ? (createDisabledReason ??
      (baseVersion !== null && !dirty
        ? "Edit the skill to create a new version"
        : undefined))
    : "You do not have write access";

  const save = async (createNew: boolean): Promise<boolean> => {
    if (
      !canCreate ||
      !isDraft ||
      isSaving ||
      store.getState().isImporting ||
      createDisabledReason ||
      isCheckingName ||
      (!createNew && (hasNameChanged || !store.getState().dirty))
    )
      return false;
    setIsUploadOpen(false);
    setIsSaving(true);
    try {
      const created = await createSkillVersionFromDraft({
        projectId,
        store,
        createVersion: (input) => createVersion.mutateAsync(input),
      });
      capture("skills:version_create", {
        fileCount,
        isFirstVersion: createNew,
      });
      showSuccessToast({
        operation: "skill_version.create",
        title: "Skill version created",
        description: `Version ${created.version} is now available.`,
      });
      await onCreated(created);
      return true;
    } catch (error) {
      showErrorToast(
        "Failed to create skill version",
        error instanceof Error ? error.message : "Please try again.",
        classifyTrpcToastError(error, "skill_version.create"),
      );
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  const saveLabels = async (
    version: number,
    labels: string[],
  ): Promise<boolean> => {
    try {
      await saveSkillLabels({
        projectId,
        name,
        version,
        labels,
        store,
        setLabels: (input) => setVersionLabels.mutateAsync(input),
        getLabels: async (selectedVersion) =>
          (
            await utils.skills.byName.fetch({
              projectId,
              name,
              version: selectedVersion,
            })
          ).labels,
        invalidate: () =>
          Promise.all([
            utils.skills.all.invalidate(),
            utils.skills.byName.invalidate(),
            utils.skills.skillVersions.invalidate(),
          ]),
      });
      showSuccessToast({
        operation: "skill_labels.update",
        title: "Skill labels updated",
        description: `Version ${version} now uses the selected labels.`,
      });
      return true;
    } catch (error) {
      showErrorToast(
        "Failed to update skill labels",
        error instanceof Error ? error.message : "Please try again.",
        classifyTrpcToastError(error, "skill_labels.update"),
      );
      return false;
    }
  };

  const saveTags = async (tags: string[]): Promise<boolean> => {
    if (baseVersion === null) return false;
    try {
      await saveSkillTags({
        projectId,
        name,
        version: baseVersion,
        tags,
        store,
        setTags: (input) => setVersionTags.mutateAsync(input),
        invalidate: () =>
          Promise.all([
            utils.skills.all.invalidate(),
            utils.skills.filterOptions.invalidate(),
            utils.skills.byName.invalidate(),
            utils.skills.skillVersions.invalidate(),
          ]),
      });
      showSuccessToast({
        operation: "skill_tags.update",
        title: "Skill tags updated",
        description: "All versions now use the selected tags.",
      });
      return true;
    } catch (error) {
      showErrorToast(
        "Failed to update skill tags",
        error instanceof Error ? error.message : "Please try again.",
        classifyTrpcToastError(error, "skill_tags.update"),
      );
      return false;
    }
  };

  const download = async () => {
    if (baseVersion === null) return;
    setIsDownloading(true);
    try {
      const result = await downloadSkillVersion({
        projectId,
        name,
        version: baseVersion,
        getVersion: (input) => utils.client.skills.byName.query(input),
        getFileContents: (input) => utils.skills.fileContents.fetch(input),
      });
      capture("skills:version_download", { fileCount: result.fileCount });
    } catch (error) {
      showErrorToast(
        "Download failed",
        "Could not download this skill version. Please try again.",
        classifyTrpcToastError(error, "skill_version.download"),
      );
    } finally {
      setIsDownloading(false);
    }
  };

  const uiExportsDisabledReason = useUiExportsDisabledReason({ projectId });
  const downloadTitle = isDownloading
    ? "Downloading…"
    : `Download v${baseVersion} as ZIP`;
  const downloadDisabled = (() => {
    if (uiExportsDisabledReason) {
      return { reason: uiExportsDisabledReason };
    }
    if (isDownloading) {
      return { reason: "Download in progress" };
    }
    return undefined;
  })();
  const usageTab = isV4 && view.kind === "version" && baseVersion !== null && (
    <Tabs.Content value="usage" layout="fill">
      <SkillUsage
        key={`${projectId}:${name}`}
        projectId={projectId}
        name={name}
        version={baseVersion}
      >
        {canReadMetrics ? (
          <SkillAnalytics
            projectId={projectId}
            skillId={view.skillId}
            name={name}
            version={baseVersion}
            paths={Object.keys(store.getState().files).toSorted()}
          />
        ) : (
          <SkillLinkedTraces
            projectId={projectId}
            name={name}
            version={baseVersion}
          />
        )}
      </SkillUsage>
    </Tabs.Content>
  );

  const renderHeaderActions = (
    openDialog: (
      state:
        | { kind: "save"; createNew: boolean }
        | { kind: "discard" }
        | { kind: "install" },
    ) => void,
    closeMenu?: () => void,
  ) => (
    <div className="flex max-w-full flex-wrap items-center justify-start gap-2 sm:justify-end">
      {baseVersion !== null ? (
        <>
          <SkillMetadataFields
            store={store}
            canEdit={canCreate}
            isSavingLabels={setVersionLabels.isPending}
            isSavingTags={setVersionTags.isPending}
            onSaveLabels={(labels) =>
              baseVersion === null
                ? Promise.resolve(false)
                : saveLabels(baseVersion, labels)
            }
            onSaveTags={saveTags}
            metadataOptions={metadataOptions}
          />
          <div className="bg-border hidden h-6 w-px sm:block" />
        </>
      ) : null}
      {baseVersion !== null && !isDraft ? (
        <DropdownMenu
          ariaLabel="Use skill"
          items={[
            {
              type: "item",
              id: "install",
              title: "Install with CLI",
              icon: Terminal,
              onClick: () => {
                closeMenu?.();
                openDialog({ kind: "install" });
              },
            },
            {
              type: "item",
              id: "download",
              title: downloadTitle,
              icon: Download,
              disabled: downloadDisabled,
              onClick: download,
            },
            {
              type: "item",
              id: "api",
              title: "API",
              icon: SquareArrowOutUpRight,
              href: "https://api.reference.langfuse.com/#tag/skills",
              linkTarget: "_blank",
            },
          ]}
        >
          {({ getTriggerProps }) => (
            <DesignSystemButton
              text="Use skill"
              variant="secondary"
              icon={ChevronDown}
              {...getTriggerProps()}
            />
          )}
        </DropdownMenu>
      ) : null}
      {nameWarning ? (
        <Tooltip label={nameWarning}>
          {({ getTriggerProps }) => (
            <button
              type="button"
              aria-label="Skill name warning"
              className="text-dark-yellow flex shrink-0 items-center"
              {...getTriggerProps()}
            >
              <TriangleAlert size="base" />
            </button>
          )}
        </Tooltip>
      ) : null}
      {hasNameChanged ? (
        <Tooltip label={`Reset name to "${name}"`}>
          {({ getTriggerProps }) => (
            <IconButton
              {...getTriggerProps()}
              icon={RotateCcw}
              label="Reset skill name"
              size="sm"
              onClick={() => store.getState().actions.resetName()}
            />
          )}
        </Tooltip>
      ) : null}
      {!isDraft && view.kind === "version" ? (
        <SkillEditActions
          canEdit={canCreate}
          hasDraft={view.hasDraft}
          halo={
            isHaloVisible && baseVersion !== null
              ? { skillName: name, version: baseVersion }
              : null
          }
          onEditManually={async () => {
            closeMenu?.();
            await view.onEdit();
          }}
          onBeforeHalo={closeMenu}
        />
      ) : null}
      {isDraft ? (
        <>
          <Button
            variant="outline"
            disabled={isSaving || isImporting}
            onClick={async () => {
              closeMenu?.();
              if (view.kind !== "draft") return;
              if (dirty) openDialog({ kind: "discard" });
              else await view.onDiscard();
            }}
          >
            Discard draft
          </Button>
          <Button
            onClick={() => {
              closeMenu?.();
              openDialog({ kind: "save", createNew: createsNewSkill });
            }}
            disabled={
              !canCreate ||
              isSaving ||
              isImporting ||
              (!createsNewSkill && !dirty) ||
              Boolean(createDisabledReason) ||
              isCheckingName
            }
            title={createButtonTitle}
          >
            <Save size="base" __rawClassName="mr-1.5" />
            Publish
          </Button>
        </>
      ) : null}
    </div>
  );

  return (
    <DialogController<
      | { kind: "save"; createNew: boolean }
      | { kind: "discard" }
      | { kind: "install" }
    >
      renderDialog={({ state, closeDialog }) => {
        if (state.kind === "install") {
          if (baseVersion === null) return null;
          return (
            <InstallSkillDialog
              projectId={projectId}
              initialValues={{
                by: "all",
                name,
                version: baseVersion,
                label: labels.includes("production") ? "production" : "latest",
                tag: tags[0] ?? "my-tag",
              }}
              labels={labels}
              tags={tags}
            />
          );
        }
        return state.kind === "discard" ? (
          <Dialog
            title="Discard draft?"
            text="Unsaved changes will be lost."
            actions={[
              {
                label: "Discard draft",
                variant: "destructive",
                onClick: async () => {
                  if (view.kind === "draft") await view.onDiscard();
                  closeDialog();
                },
              },
            ]}
          />
        ) : (
          <CreateSkillVersionDialog
            projectId={projectId}
            store={store}
            name={state.createNew ? draftName : name}
            isFirstVersion={state.createNew}
            isSaving={isSaving}
            disabled={
              isImporting ||
              Boolean(createDisabledReason) ||
              isCheckingName ||
              (!state.createNew && (hasNameChanged || !dirty))
            }
            onConfirm={async () => {
              if (await save(state.createNew)) closeDialog();
            }}
          />
        );
      }}
    >
      {({ openDialog }) => (
        <Page
          headerProps={{
            ...headerProps,
            actionButtonsRight: renderHeaderActions(openDialog),
            actionButtonsMenu: ({ closeMenu }) =>
              renderHeaderActions(openDialog, () =>
                closeMenu({ handoffFocus: true }),
              ),
          }}
        >
          <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-1">
            {showUpload ? (
              <section
                ref={focusUploadPanel}
                tabIndex={-1}
                aria-label="Upload files"
                aria-busy={isImporting}
                className="bg-background flex min-h-0 flex-col gap-3 p-4 outline-none [grid-area:1/1]"
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    cancelUpload();
                  }
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold">Upload files or folders</p>
                    {isImporting ? (
                      <p
                        role="status"
                        className="text-muted-foreground text-sm"
                      >
                        Adding files to draft…
                      </p>
                    ) : null}
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={isImporting}
                    onClick={cancelUpload}
                  >
                    Cancel
                  </Button>
                </div>
                <div className="flex min-h-0 flex-1">
                  <Dropzone
                    src={undefined}
                    variant="panel"
                    accept={undefined}
                    maxFiles={10_000}
                    maxSize={undefined}
                    minSize={undefined}
                    isDisabled={isImporting}
                    onError={(error) => {
                      showErrorToast("Could not add files", error.message, {
                        operation: "skill_files.add",
                        errorOrigin: "frontend",
                        errorCategory: "user_input",
                      });
                      uploadPanelRef.current?.focus();
                    }}
                    onDrop={async (files) => {
                      store.setState({ isImporting: true });
                      try {
                        const paths = await importSkillFiles(store, files);
                        setTreeState((current) => ({
                          selectedFolder: "",
                          pendingEntry: null,
                          expandedFolders: new Set([
                            ...current.expandedFolders,
                            ...getParentFolderPaths(paths),
                          ]),
                        }));
                        setIsUploadOpen(false);
                      } finally {
                        store.setState({ isImporting: false });
                      }
                    }}
                  />
                </div>
              </section>
            ) : null}
            <div
              className={cn(
                "flex min-h-0 flex-1 flex-col overflow-y-auto [grid-area:1/1] md:overflow-hidden",
                showUpload && "invisible",
              )}
              inert={showUpload}
              aria-hidden={showUpload}
            >
              <div className="flex min-h-[720px] flex-1 flex-col overflow-hidden border-t md:min-h-[560px] md:flex-row">
                {history.kind === "versions" ? (
                  <SkillVersionHistory
                    projectId={projectId}
                    name={name}
                    {...history}
                    isDraft={isDraft}
                    canEdit={canCreate}
                    labelOptions={metadataOptions.labels}
                    isSavingLabels={setVersionLabels.isPending}
                    onSaveLabels={saveLabels}
                  />
                ) : (
                  <SkillVersionHistory kind="new" />
                )}
                <div className="flex min-h-[720px] min-w-0 flex-1 flex-col md:min-h-0">
                  <Tabs
                    value={activeTab}
                    onValueChange={(value) => setSelectedTab(value)}
                    layout="fill"
                  >
                    <Tabs.List variant="underline">
                      <Tabs.Trigger value="files" label="Files" />
                      <Tabs.Trigger
                        value="usage"
                        label="Usage"
                        disabled={isDraft || !isV4}
                        tooltip={
                          !isV4
                            ? "Skill tracing is only supported in Langfuse v4."
                            : undefined
                        }
                      />
                    </Tabs.List>
                    {usageTab}
                    <Tabs.Content value="files" layout="fill">
                      <ResizablePanelGroup
                        key={isDesktop ? "desktop" : "mobile"}
                        orientation={isDesktop ? "horizontal" : "vertical"}
                      >
                        <ResizablePanel
                          defaultSize={isDesktop ? "28%" : "32%"}
                          minSize={isDesktop ? "20%" : "24%"}
                          maxSize={isDesktop ? "42%" : "50%"}
                        >
                          <SkillFileExplorer
                            store={store}
                            readOnly={!isDraft || !canCreate}
                            disabled={isSaving}
                            state={treeState}
                            onStateChange={setTreeState}
                            onUpload={() => setIsUploadOpen(true)}
                          />
                        </ResizablePanel>
                        <ResizableHandle withHandle />
                        <ResizablePanel
                          defaultSize={isDesktop ? "72%" : "68%"}
                          minSize={isDesktop ? "45%" : "42%"}
                        >
                          <SkillFileEditor
                            projectId={projectId}
                            store={store}
                            isDraft={isDraft}
                            editable={canEditFiles}
                            onSelectFile={handleSelectFile}
                          />
                        </ResizablePanel>
                      </ResizablePanelGroup>
                    </Tabs.Content>
                  </Tabs>
                </div>
              </div>
            </div>
          </div>
        </Page>
      )}
    </DialogController>
  );
}

function SkillMetadataFields({
  store,
  canEdit,
  isSavingLabels,
  isSavingTags,
  onSaveLabels,
  onSaveTags,
  metadataOptions,
}: {
  store: SkillEditorStore;
  canEdit: boolean;
  isSavingLabels: boolean;
  isSavingTags: boolean;
  onSaveLabels: (labels: string[]) => Promise<boolean>;
  onSaveTags: (tags: string[]) => Promise<boolean>;
  metadataOptions: { labels: string[]; tags: string[] };
}) {
  const labels = useStore(store, (state) => state.labels);
  const tags = useStore(store, (state) => state.tags);

  return (
    <div className="ph-no-capture flex max-w-full flex-wrap items-center gap-2">
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="text-muted-foreground text-xs">Labels</span>
        <SkillLabelsSelect
          showOnlyOnHover={false}
          value={labels}
          options={metadataOptions.labels}
          disabled={!canEdit}
          isSaving={isSavingLabels}
          onSave={onSaveLabels}
        />
      </div>
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="text-muted-foreground text-xs">Tags</span>
        <SkillTagsSelect
          value={tags}
          options={metadataOptions.tags}
          disabled={!canEdit}
          isSaving={isSavingTags}
          onSave={onSaveTags}
        />
      </div>
    </div>
  );
}

function SkillFileEditor({
  projectId,
  store,
  isDraft,
  editable,
  onSelectFile,
}: {
  projectId: string;
  store: SkillEditorStore;
  isDraft: boolean;
  editable: boolean;
  onSelectFile: (path: string) => void;
}) {
  const filePaths = useStore(
    store,
    useShallow((state) => Object.keys(state.files)),
  );
  const activePath = useStore(store, (state) => state.activePath);
  const activeFile = useStore(store, (state) => state.files[state.activePath]!);
  const updateActiveFile = useStore(
    store,
    (state) => state.actions.updateActiveFile,
  );
  const fileContents = useSkillFileContents(projectId, activeFile);
  const { refetch } = fileContents;
  const content = activeFile.content ?? fileContents.data?.content;

  const placeholder = useMemo(() => {
    if (content === undefined && fileContents.isError) {
      return (
        <div className="flex flex-col items-start gap-2 text-sm">
          <p>{fileContents.error.message}</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              refetch();
            }}
          >
            Retry
          </Button>
        </div>
      );
    }
    if (content === undefined) {
      return (
        <div role="status" className="flex items-center gap-2 text-sm">
          <Loader2 size="base" __rawClassName="animate-spin" /> Loading file…
        </div>
      );
    }
    return null;
  }, [content, fileContents.isError, fileContents.error, refetch]);

  return (
    <SkillFileView
      key={isDraft ? "draft" : "version"}
      path={activePath}
      content={content}
      fileNavigation={{ paths: filePaths, onSelect: onSelectFile }}
      mode={
        isDraft
          ? { kind: "draft", editable, onChange: updateActiveFile }
          : { kind: "view" }
      }
    >
      {placeholder}
    </SkillFileView>
  );
}

export const NEW_SKILL_INITIAL_VALUE: SkillEditorInitialValue = {
  name: "",
  baseVersion: null,
  labels: [],
  tags: [],
  files: [
    createSkillDraftFile(
      "SKILL.md",
      "---\nname: my-skill\ndescription: Describe when and how to use this skill.\n---\n\n# Instructions\n\nAdd instructions for the agent here.\n",
    ),
  ],
};

export function toSkillEditorInitialValue(skill: {
  name: string;
  version: number;
  labels: string[];
  tags: string[];
  files: SkillDraftFile[];
}): SkillEditorInitialValue {
  return {
    name: skill.name,
    baseVersion: skill.version,
    labels: skill.labels,
    tags: skill.tags,
    files: skill.files,
  };
}

function SkillEditActions(props: {
  canEdit: boolean;
  hasDraft: boolean;
  halo: { skillName: string; version: number } | null;
  onEditManually: () => Promise<void>;
  onBeforeHalo?: () => void;
}) {
  // The Halo menu trigger cannot show a reason, so read-only users get the plain button.
  if (!props.halo || !props.canEdit) {
    return (
      <Button
        disabled={!props.canEdit}
        title={!props.canEdit ? "You do not have write access" : undefined}
        onClick={props.onEditManually}
      >
        <Pencil size="base" __rawClassName="mr-1.5" />
        {props.hasDraft ? "Resume draft" : "Edit"}
      </Button>
    );
  }
  return <SkillEditMenu {...props} halo={props.halo} />;
}

function SkillEditMenu(
  props: ComponentProps<typeof SkillEditActions> & {
    halo: { skillName: string; version: number };
  },
) {
  const { isRunning, improveSkill } = useSkillHaloActions();
  const { skillName, version } = props.halo;
  const haloBusy = isRunning
    ? { reason: "Halo is still working on another request." }
    : undefined;
  return (
    <DropdownMenu
      ariaLabel="Edit skill"
      items={[
        {
          type: "item",
          id: "edit-manually",
          title: props.hasDraft ? "Resume draft" : "Edit manually",
          icon: Pencil,
          onClick: props.onEditManually,
        },
        {
          type: "item",
          id: "improve-with-halo",
          title: "Improve with Halo",
          tooltip: "Halo reviews the skill and proposes fixes.",
          icon: Sparkles,
          disabled: haloBusy,
          onClick: () => {
            props.onBeforeHalo?.();
            return improveSkill(skillName, version);
          },
        },
      ]}
    >
      {({ getTriggerProps }) => (
        <DesignSystemButton
          text={props.hasDraft ? "Resume draft" : "Edit"}
          variant="primary"
          icon={ChevronDown}
          {...getTriggerProps()}
        />
      )}
    </DropdownMenu>
  );
}
