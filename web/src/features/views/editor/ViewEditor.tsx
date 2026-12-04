import { Field } from "@/src/features/views/editor/Field";
import { useState } from "react";
import { PlusIcon } from "@langfuse/icons";
import { api } from "@/src/utils/api";
import { Button } from "@/src/components/design-system/Button/Button";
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
import { useViewRuntime } from "@/src/features/views/runtime";
import { ViewPageProvider } from "@/src/features/views/page/ViewPageProvider";
import { PageBody } from "@/src/features/views/page/PageBody";
import {
  findBlock,
  newBlock,
  newPage,
  newRequest,
  newTransform,
  removeNode,
  updateBlock,
  updateNode,
  updatePage,
  updateTab,
} from "@/src/features/views/editor/editDefinition";
import {
  DataMap,
  type MapSelection,
} from "@/src/features/views/editor/DataMap";
import { Inspector } from "@/src/features/views/editor/Inspector";

type Surface = "layout" | "data";

function SelectionInspector({
  selection,
  canRemovePage,
  onPageChange,
  onRemovePage,
  onSelect,
}: {
  selection: MapSelection;
  canRemovePage: boolean;
  onPageChange: (page: ViewPage) => void;
  onRemovePage: () => void;
  onSelect: (selection: MapSelection) => void;
}) {
  const { page } = useViewRuntime();
  if (selection?.type === "block") {
    const found = findBlock(page, selection.id);
    if (found)
      return (
        <Inspector.Block
          key={found.block.id}
          block={found.block}
          onChange={(block) =>
            onPageChange(updateBlock(page, found.block.id, () => block))
          }
          onRemove={() => {
            onPageChange(
              updateTab(page, found.tab.id, (tab) => ({
                ...tab,
                blocks: tab.blocks.filter(
                  (block) => block.id !== found.block.id,
                ),
              })),
            );
            onSelect(null);
          }}
        />
      );
  }
  if (selection?.type === "node") {
    const request = page.requests.find((item) => item.id === selection.id);
    const remove = () => {
      onPageChange(removeNode(page, selection.id));
      onSelect(null);
    };
    if (request)
      return (
        <Inspector.Request
          key={request.id}
          request={request}
          onChange={(next) =>
            onPageChange(updateNode(page, request.id, { request: () => next }))
          }
          onRemove={remove}
        />
      );
    const transform = page.transforms.find((item) => item.id === selection.id);
    if (transform)
      return (
        <Inspector.Transform
          key={transform.id}
          transform={transform}
          onChange={(next) =>
            onPageChange(
              updateNode(page, transform.id, { transform: () => next }),
            )
          }
          onRemove={remove}
        />
      );
  }
  return (
    <Inspector
      key={page.id}
      page={page}
      canRemove={canRemovePage}
      onChange={onPageChange}
      onRemove={onRemovePage}
    />
  );
}

/**
 * Edits a view in place: the same renderer readers see, plus a data map that
 * separates requests, transforms, and widgets, and an inspector for each.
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
  const [selection, setSelection] = useState<MapSelection>(null);

  const page =
    draft.pages.find((item) => item.id === pageId) ?? draft.pages[0]!;
  const tab = page.tabs.find((item) => item.id === tabId) ?? page.tabs[0]!;
  const params = page.param ? { [page.param.name]: param } : {};
  const validation = parseViewDefinition(draft);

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
    setSelection(null);
  };
  const open = (link: ViewLink, row?: Record<string, Cell>) => {
    const value = link.param ? row?.[link.param] : undefined;
    goToPage(
      link.page,
      value === null || value === undefined ? "" : String(value),
    );
  };
  const addBlock = (kind: BlockKind) => {
    const block = newBlock(page, tab, kind);
    setPage(
      updateTab(page, tab.id, (current) => ({
        ...current,
        blocks: [...current.blocks, block],
      })),
    );
    setSelection({ type: "block", id: block.id });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="bg-background flex flex-wrap items-end gap-3 rounded-lg border p-3 shadow-xs">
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
        <div className="ml-auto flex items-center gap-2">
          <DropdownMenu
            items={(Object.keys(BLOCK_CATALOG) as BlockKind[]).map((kind) => ({
              id: kind,
              type: "item" as const,
              title: BLOCK_CATALOG[kind].label,
              description: BLOCK_CATALOG[kind].description,
              onClick: () => addBlock(kind),
            }))}
          >
            {({ getTriggerProps }) => (
              <Button
                text="Add block"
                icon={PlusIcon}
                variant="outline"
                {...getTriggerProps()}
              />
            )}
          </DropdownMenu>
          <Button text="Cancel" variant="ghost" onClick={onClose} />
          <Button
            text="Save"
            loading={save.isPending}
            disabled={!validation.ok}
            onClick={() =>
              save.mutate({ projectId, viewId, definition: draft })
            }
          />
        </div>
      </div>
      {!validation.ok ? (
        <Banner variant="warning" title="Fix this before saving">
          {validation.error}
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
        selectedBlockId={selection?.type === "block" ? selection.id : null}
      >
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
          <div className="min-w-0">
            {surface === "layout" ? (
              <PageBody
                tabId={tab.id}
                onTabChange={setTabId}
                editing={{
                  selectedBlockId:
                    selection?.type === "block" ? selection.id : null,
                  onSelectBlock: (id) => setSelection({ type: "block", id }),
                  onBlocksChange: (id, blocks) =>
                    setPage(
                      updateTab(page, id, (current) => ({
                        ...current,
                        blocks,
                      })),
                    ),
                  onRemoveBlock: (id, blockId) => {
                    setPage(
                      updateTab(page, id, (current) => ({
                        ...current,
                        blocks: current.blocks.filter(
                          (block) => block.id !== blockId,
                        ),
                      })),
                    );
                    if (selection?.id === blockId) setSelection(null);
                  },
                }}
              />
            ) : (
              <div className="bg-background flex flex-col gap-3 rounded-lg border p-4 shadow-xs">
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
                <DataMap
                  tabId={tab.id}
                  selection={selection}
                  onSelect={setSelection}
                  onAddRequest={(kind) => {
                    const request = newRequest(page, kind);
                    setPage({ ...page, requests: [...page.requests, request] });
                    setSelection({ type: "node", id: request.id });
                  }}
                  onAddTransform={(kind) => {
                    const transform = newTransform(page, kind);
                    setPage({
                      ...page,
                      transforms: [...page.transforms, transform],
                    });
                    setSelection({ type: "node", id: transform.id });
                  }}
                />
              </div>
            )}
          </div>
          <aside
            aria-label="Inspector"
            className="bg-background flex h-fit flex-col gap-4 rounded-lg border p-4 shadow-xs xl:sticky xl:top-4 xl:max-h-[calc(100vh-6rem)] xl:overflow-auto"
          >
            {selection ? (
              <Button
                text="Page settings"
                variant="text"
                size="sm"
                onClick={() => setSelection(null)}
              />
            ) : null}
            <SelectionInspector
              selection={selection}
              canRemovePage={draft.pages.length > 1}
              onPageChange={setPage}
              onRemovePage={() => {
                const remaining = draft.pages.filter(
                  (item) => item.id !== page.id,
                );
                setDraft((current) => ({ ...current, pages: remaining }));
                goToPage(remaining[0]!.id);
              }}
              onSelect={setSelection}
            />
          </aside>
        </div>
      </ViewPageProvider>
    </div>
  );
}
