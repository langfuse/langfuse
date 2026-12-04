import { Field } from "@/src/features/views/editor/Field";
import { useState } from "react";
import { PencilIcon, PlusIcon, Settings2Icon } from "@langfuse/icons";
import { api } from "@/src/utils/api";
import { Button } from "@/src/components/design-system/Button/Button";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import {
  parseViewDefinition,
  type BlockKind,
  type ViewDefinition,
  type ViewLink,
  type ViewPage,
} from "@/src/features/views/definition/schema";
import { BLOCK_CATALOG } from "@/src/features/views/catalog";
import { type Cell } from "@/src/features/views/data/table";
import { ViewPageProvider } from "@/src/features/views/page/ViewPageProvider";
import { PageBody } from "@/src/features/views/page/PageBody";
import {
  newBlock,
  newPage,
  newRequest,
  newTransform,
  updatePage,
  updateTab,
} from "@/src/features/views/editor/editDefinition";
import {
  DataMap,
  type MapSelection,
} from "@/src/features/views/editor/DataMap";
import { PageSettingsSidebar } from "@/src/features/views/editor/PageSettingsSidebar";
import {
  ViewPartEditorDialog,
  type PartEditorState,
} from "@/src/features/views/editor/ViewPartEditorDialog";

type Surface = "layout" | "data";

/**
 * Edits a view in place: the same renderer readers see, plus a data map that
 * separates requests, transforms, and widgets. Parts edit in dialogs; page settings use a sidebar.
 */
export function ViewEditor({
  projectId,
  viewId,
  initialDefinition,
  initialSlug,
  initialParam,
  timeRange,
  onClose,
}: {
  projectId: string;
  viewId: string;
  initialDefinition: ViewDefinition;
  initialSlug?: string;
  initialParam?: string;
  timeRange: { from: Date; to: Date };
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(initialDefinition);
  const [pageId, setPageId] = useState(
    () =>
      initialDefinition.pages.find((page) => page.slug === initialSlug)?.id ??
      initialDefinition.pages[0]!.id,
  );
  const [param, setParam] = useState(initialParam ?? "");
  const [tabId, setTabId] = useState<string | null>(null);
  const [surface, setSurface] = useState<Surface>("layout");
  const [pageSettingsOpen, setPageSettingsOpen] = useState(false);

  const page =
    draft.pages.find((item) => item.id === pageId) ?? draft.pages[0]!;
  const tab = page.tabs.find((item) => item.id === tabId) ?? page.tabs[0]!;
  const params = page.param ? { [page.param.name]: param } : {};
  const validation = parseViewDefinition(draft);
  const disconnected = draft.pages.flatMap((item) => {
    const sources = new Set(
      [...item.requests, ...item.transforms].map((node) => node.id),
    );
    return item.tabs.flatMap((currentTab) =>
      currentTab.blocks
        .filter((block) => "input" in block && !sources.has(block.input))
        .map((block) => block.title || BLOCK_CATALOG[block.kind].label),
    );
  });

  const utils = api.useUtils();
  const save = api.views.update.useMutation({
    onSuccess: async () => {
      await utils.views.invalidate();
      onClose();
    },
  });

  const setPage = (next: ViewPage) =>
    setDraft((current) => updatePage(current, page.id, () => next));
  const goToPage = (id: string, nextParam = "") => {
    setPageId(id);
    setParam(nextParam);
    setTabId(null);
  };
  const open = (link: ViewLink, row?: Record<string, Cell>) => {
    const value = link.param ? row?.[link.param] : undefined;
    goToPage(
      link.page,
      value === null || value === undefined ? "" : String(value),
    );
  };
  return (
    <DialogController<PartEditorState>
      renderDialog={({ state, closeDialog }) => (
        <ViewPartEditorDialog
          initial={state}
          definition={draft}
          projectId={projectId}
          params={state.page.param ? { [state.page.param.name]: param } : {}}
          timeRange={timeRange}
          onApply={(next) => {
            setDraft((current) =>
              updatePage(current, state.page.id, () => next),
            );
            closeDialog();
          }}
        />
      )}
    >
      {({ openDialog }) => {
        const editPart = (selection: NonNullable<MapSelection>) =>
          openDialog({ page, selection, intent: "edit" });
        const addBlock = (kind: BlockKind) => {
          const block = newBlock(page, tab, kind);
          openDialog({
            page: updateTab(page, tab.id, (current) => ({
              ...current,
              blocks: [...current.blocks, block],
            })),
            selection: { type: "block", id: block.id },
            intent: "create",
          });
        };
        return (
          <div className="flex flex-col gap-3">
            <div className="bg-surface flex flex-col gap-3 rounded-lg border p-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <PencilIcon size="base" color="secondary" aria-hidden />
                  <h2 className="text-sm font-bold">Edit view</h2>
                  {draft !== initialDefinition ? (
                    <Badge text="Unsaved changes" color="amber" size="sm" />
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  <Button text="Cancel" variant="ghost" onClick={onClose} />
                  <Button
                    text="Save changes"
                    loading={save.isPending}
                    disabled={!validation.ok}
                    onClick={() =>
                      save.mutate({ projectId, viewId, definition: draft })
                    }
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex items-end gap-1">
                  <div className="w-56">
                    <Field.Select
                      label="Page"
                      value={page.id}
                      options={draft.pages.map((item) => ({
                        value: item.id,
                        label: `${item.title} · /${item.slug}`,
                      }))}
                      onChange={(id) => goToPage(id)}
                    />
                  </div>
                  <IconButton
                    label="Add page"
                    icon={PlusIcon}
                    size="md"
                    onClick={() => {
                      const created = newPage(draft);
                      setDraft((current) => ({
                        ...current,
                        pages: [...current.pages, created],
                      }));
                      goToPage(created.id);
                      setPageSettingsOpen(true);
                    }}
                  />
                </div>
                {page.param ? (
                  <div className="w-56">
                    <Field
                      label={`Preview ${page.param.label.toLowerCase()}`}
                      value={param}
                      placeholder={`{{${page.param.name}}}`}
                      onChange={setParam}
                    />
                  </div>
                ) : null}
                <div className="pb-0.5">
                  <Tabs
                    value={surface}
                    onValueChange={(value) => setSurface(value as Surface)}
                  >
                    <Tabs.List variant="inset" size="sm">
                      <Tabs.Trigger value="layout" label="Layout" />
                      <Tabs.Trigger value="data" label="Data map" />
                    </Tabs.List>
                  </Tabs>
                </div>
                <div className="ml-auto flex flex-wrap items-center gap-2">
                  <Button
                    text="Page settings"
                    icon={Settings2Icon}
                    variant="outline"
                    aria-pressed={pageSettingsOpen}
                    onClick={() => setPageSettingsOpen(!pageSettingsOpen)}
                  />
                  <DropdownMenu
                    items={(Object.keys(BLOCK_CATALOG) as BlockKind[]).map(
                      (kind) => ({
                        id: kind,
                        type: "item" as const,
                        title: BLOCK_CATALOG[kind].label,
                        description: BLOCK_CATALOG[kind].description,
                        onClick: () => addBlock(kind),
                      }),
                    )}
                  >
                    {({ getTriggerProps }) => (
                      <Button
                        text="Add widget"
                        icon={PlusIcon}
                        variant="outline"
                        {...getTriggerProps()}
                      />
                    )}
                  </DropdownMenu>
                </div>
              </div>
            </div>
            {!validation.ok ? (
              <Banner
                variant="warning"
                title={
                  disconnected.length > 0
                    ? "Connect data before saving"
                    : "Fix this before saving"
                }
              >
                {disconnected.length > 0
                  ? `Open each widget's settings and choose a data source: ${disconnected.join(", ")}.`
                  : validation.error}
              </Banner>
            ) : null}
            {save.error ? (
              <Banner variant="error" title="Saving failed">
                {save.error.message}
              </Banner>
            ) : null}
            <ViewPageProvider
              key={page.id}
              projectId={projectId}
              definition={draft}
              page={page}
              params={params}
              timeRange={timeRange}
              open={open}
            >
              <div
                className={
                  pageSettingsOpen
                    ? "grid min-w-0 grid-cols-1 items-start md:grid-cols-[minmax(0,1fr)_20rem]"
                    : "min-w-0"
                }
              >
                <div
                  className={pageSettingsOpen ? "min-w-0 md:pr-4" : "min-w-0"}
                >
                  {surface === "layout" ? (
                    <PageBody
                      tabId={tab.id}
                      onTabChange={setTabId}
                      editing={{
                        selectedBlockId: null,
                        onSelectBlock: (id) => editPart({ type: "block", id }),
                        onBlocksChange: (id, blocks) =>
                          setPage(
                            updateTab(page, id, (current) => ({
                              ...current,
                              blocks,
                            })),
                          ),
                        onRemoveBlock: (id, blockId) =>
                          setPage(
                            updateTab(page, id, (current) => ({
                              ...current,
                              blocks: current.blocks.filter(
                                (block) => block.id !== blockId,
                              ),
                            })),
                          ),
                      }}
                    />
                  ) : (
                    <div className="flex min-w-0 flex-col gap-4">
                      <div className="flex flex-col gap-1">
                        <h2 className="text-sm font-bold">Data map</h2>
                        <p className="text-muted-foreground text-sm">
                          API requests supply data. Transforms reshape it. Open
                          a widget and choose its data source to connect them.
                        </p>
                      </div>
                      {page.tabs.length > 1 ? (
                        <div className="w-56">
                          <Field.Select
                            label="Widgets of tab"
                            value={tab.id}
                            options={page.tabs.map((item) => ({
                              value: item.id,
                              label: item.title,
                            }))}
                            onChange={setTabId}
                          />
                        </div>
                      ) : null}
                      <div className="overflow-x-auto pb-2">
                        <div className="min-w-[48rem]">
                          <DataMap
                            tabId={tab.id}
                            selection={null}
                            onSelect={(next) => {
                              if (next) editPart(next);
                            }}
                            onAddRequest={(kind) => {
                              const request = newRequest(page, kind);
                              openDialog({
                                page: {
                                  ...page,
                                  requests: [...page.requests, request],
                                },
                                selection: { type: "node", id: request.id },
                                intent: "create",
                              });
                            }}
                            onAddTransform={(kind) => {
                              const transform = newTransform(page, kind);
                              openDialog({
                                page: {
                                  ...page,
                                  transforms: [...page.transforms, transform],
                                },
                                selection: { type: "node", id: transform.id },
                                intent: "create",
                              });
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>
                {pageSettingsOpen ? (
                  <PageSettingsSidebar
                    page={page}
                    canRemove={draft.pages.length > 1}
                    onChange={setPage}
                    onClose={() => setPageSettingsOpen(false)}
                    onRemove={() => {
                      const remaining = draft.pages.filter(
                        (item) => item.id !== page.id,
                      );
                      setDraft((current) => ({ ...current, pages: remaining }));
                      goToPage(remaining[0]!.id);
                      setPageSettingsOpen(false);
                    }}
                  />
                ) : null}
              </div>
            </ViewPageProvider>
          </div>
        );
      }}
    </DialogController>
  );
}
