import { ChartEditorDialog } from "@/src/features/dashboard-blocks/multi-query/ChartEditorDialog";
import { Button } from "@/src/components/design-system/Button/Button";
import { TrashIcon } from "@langfuse/icons";
import { ChartTypePicker } from "@/src/features/dashboard-blocks/multi-query/ChartTypePicker";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { formatDateRange } from "@/src/utils/date-range-utils";
import { useState } from "react";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import {
  BLOCK_CATALOG,
  REQUEST_CATALOG,
  TRANSFORM_CATALOG,
} from "@/src/features/views/catalog";
import {
  type ViewDefinition,
  type ViewBlock,
  type ViewPage,
  type ViewRequest,
  type ViewTransform,
} from "@/src/features/views/definition/schema";
import { type PageParams } from "@/src/features/views/data/template";
import { BlockView } from "@/src/features/views/blocks/BlockView";
import { ViewPageProvider } from "@/src/features/views/page/ViewPageProvider";
import { type MapSelection } from "@/src/features/views/editor/DataMap";
import { Inspector } from "@/src/features/views/editor/Inspector";
import {
  addRequestForBlock,
  findBlock,
  removeNode,
  updateBlock,
  updateNode,
  updatePage,
  updateTab,
} from "@/src/features/views/editor/editDefinition";

export type PartEditorState = {
  page: ViewPage;
  selection: NonNullable<MapSelection>;
  intent: "create" | "edit";
};

function partInfo(
  block: ViewBlock | undefined,
  request: ViewRequest | undefined,
  transform: ViewTransform | undefined,
) {
  if (block)
    return { entry: BLOCK_CATALOG[block.kind], removeLabel: "Remove widget" };
  if (request)
    return {
      entry: REQUEST_CATALOG[request.kind],
      removeLabel: "Remove request",
    };
  if (transform)
    return {
      entry: TRANSFORM_CATALOG[transform.kind],
      removeLabel: "Remove transform",
    };
  return { entry: undefined, removeLabel: "Remove widget" };
}

export function ViewPartEditorDialog({
  initial,
  definition,
  projectId,
  params,
  timeRange,
  onApply,
  onCancel,
}: {
  initial: PartEditorState;
  definition: ViewDefinition;
  projectId: string;
  params: PageParams;
  timeRange: { from: Date; to: Date };
  onApply: (page: ViewPage) => void;
  onCancel: () => void;
}) {
  const [page, setPage] = useState(initial.page);
  const [selection, setSelection] = useState(initial.selection);
  const [invalidFilters, setInvalidFilters] = useState(false);
  const [mobileArea, setMobileArea] = useState("configure");
  const selectPart = (next: typeof selection) => {
    setInvalidFilters(false);
    setSelection(next);
  };
  const block =
    selection.type === "block"
      ? findBlock(page, selection.id)?.block
      : undefined;
  const request =
    selection.type === "node"
      ? page.requests.find((item) => item.id === selection.id)
      : undefined;
  const transform =
    selection.type === "node"
      ? page.transforms.find((item) => item.id === selection.id)
      : undefined;
  const { entry, removeLabel } = partInfo(block, request, transform);
  const definitionDraft = updatePage(definition, initial.page.id, () => page);
  const editingSource =
    initial.selection.type === "block" && selection.type === "node";
  const previewBlock =
    block &&
    ("input" in block || block.kind === "markdown" || block.kind === "filter")
      ? block
      : undefined;
  const nodeId = request?.id ?? transform?.id;
  const name = block?.title ?? request?.label ?? transform?.label ?? "";
  const changeName = (value: string) => {
    if (block)
      setPage(
        updateBlock(page, block.id, (current) => ({
          ...current,
          title: value,
        })),
      );
    else if (request)
      setPage(
        updateNode(page, request.id, {
          request: (current) => ({ ...current, label: value }),
        }),
      );
    else if (transform)
      setPage(
        updateNode(page, transform.id, {
          transform: (current) => ({ ...current, label: value }),
        }),
      );
  };
  const sourceIds = new Set(
    [...page.requests, ...page.transforms].map((item) => item.id),
  );
  const missingSource =
    block &&
    "input" in block &&
    block.input !== undefined &&
    !sourceIds.has(block.input);

  const remove = () => {
    const original = initial.page;
    const found = findBlock(original, initial.selection.id);
    onApply(
      initial.selection.type === "block" && found
        ? updateTab(original, found.tab.id, (tab) => ({
            ...tab,
            blocks: tab.blocks.filter(
              (item) => item.id !== initial.selection.id,
            ),
          }))
        : removeNode(original, initial.selection.id),
    );
  };

  return (
    <ChartEditorDialog
      title={`${initial.intent === "create" && !editingSource ? "Add" : "Edit"} ${entry?.label.toLowerCase() ?? "widget"}`}
      name={name}
      nameField={{
        label: block ? "Title" : "Label",
        placeholder: block ? "Widget name" : "Name",
        maxLength: 80,
      }}
      onNameChange={changeName}
      description={entry?.description ?? ""}
      isSaving={false}
      back={
        editingSource
          ? {
              label: "Back to widget",
              onClick: () => selectPart(initial.selection),
            }
          : undefined
      }
    >
      <ViewPageProvider
        projectId={projectId}
        definition={definitionDraft}
        page={page}
        params={params}
        timeRange={timeRange}
        open={() => undefined}
      >
        <div className="flex min-h-0 flex-1 flex-col border-t">
          <div className="p-4 pb-0 md:hidden">
            <Tabs value={mobileArea} onValueChange={setMobileArea}>
              <Tabs.List variant="inset" size="sm">
                <Tabs.Trigger value="configure" label="Configure" />
                <Tabs.Trigger value="preview" label="Preview" />
              </Tabs.List>
            </Tabs>
          </div>
          <div className="grid min-h-0 flex-1 md:grid-cols-[minmax(24rem,3fr)_minmax(0,5fr)]">
            <div
              className={`${mobileArea === "configure" ? "flex" : "hidden"} bg-muted/50 min-h-0 min-w-0 flex-col gap-5 overflow-y-auto p-5 md:flex md:border-r`}
            >
              {block ? (
                <Inspector.Block
                  key={block.id}
                  block={block}
                  onInvalidFiltersChange={setInvalidFilters}
                  onChange={(next) =>
                    setPage(updateBlock(page, block.id, () => next))
                  }
                  onCreateRequest={(choice) => {
                    const created = addRequestForBlock(page, block.id, choice);
                    setPage(created.page);
                    selectPart({ type: "node", id: created.request.id });
                  }}
                  onEditSource={(id) => selectPart({ type: "node", id })}
                />
              ) : null}
              {request ? (
                <Inspector.Request
                  key={request.id}
                  request={request}
                  onInvalidFiltersChange={setInvalidFilters}
                  onChange={(next) =>
                    setPage(
                      updateNode(page, request.id, { request: () => next }),
                    )
                  }
                />
              ) : null}
              {transform ? (
                <Inspector.Transform
                  key={transform.id}
                  transform={transform}
                  onChange={(next) =>
                    setPage(
                      updateNode(page, transform.id, {
                        transform: () => next,
                      }),
                    )
                  }
                />
              ) : null}
              {missingSource ? (
                <Banner variant="warning" title="Connect data to preview">
                  Choose a data source or create an API request. You can also
                  apply this widget to the draft and connect it later.
                </Banner>
              ) : null}
            </div>
            <section
              aria-label="Preview"
              className={`${mobileArea === "preview" ? "flex" : "hidden"} min-h-0 min-w-0 flex-col gap-4 overflow-y-auto p-5 md:flex`}
            >
              <div className="flex shrink-0 flex-col gap-1">
                <h3 className="text-sm font-bold">
                  {nodeId ? "Result preview" : "Preview"}
                </h3>
                <p className="text-muted-foreground text-xs">
                  {formatDateRange(timeRange.from, timeRange.to)}
                </p>
              </div>
              {block?.kind === "chart" ? (
                <ChartTypePicker
                  field
                  value={block.chartType}
                  onValueChange={(chartType) =>
                    setPage(
                      updateBlock(page, block.id, (current) =>
                        current.kind === "chart"
                          ? { ...current, chartType }
                          : current,
                      ),
                    )
                  }
                />
              ) : null}
              {previewBlock ? (
                <div className="min-h-72 min-w-0 flex-1">
                  <BlockView block={previewBlock} />
                </div>
              ) : null}
              {nodeId ? <Inspector.Result nodeId={nodeId} /> : null}
              {!nodeId && !previewBlock && block ? (
                <div className="min-h-72 min-w-0 flex-1">
                  <BlockView block={block} />
                </div>
              ) : null}
            </section>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 border-t p-4">
          {!editingSource && initial.intent === "edit" ? (
            <Button
              text={removeLabel}
              icon={TrashIcon}
              variant="ghost"
              onClick={remove}
            />
          ) : null}
          <div className="ml-auto flex items-center gap-2">
            <Button text="Cancel" variant="secondary" onClick={onCancel} />
            <Button
              text={editingSource ? "Use data source" : "Apply changes"}
              disabled={invalidFilters}
              onClick={() =>
                editingSource ? selectPart(initial.selection) : onApply(page)
              }
            />
          </div>
        </div>
      </ViewPageProvider>
    </ChartEditorDialog>
  );
}
