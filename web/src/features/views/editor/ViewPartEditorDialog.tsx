import { useState } from "react";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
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
}: {
  initial: PartEditorState;
  definition: ViewDefinition;
  projectId: string;
  params: PageParams;
  timeRange: { from: Date; to: Date };
  onApply: (page: ViewPage) => void;
}) {
  const [page, setPage] = useState(initial.page);
  const [selection, setSelection] = useState(initial.selection);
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
  const showPreview = block && ("input" in block || block.kind === "markdown");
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
    <Dialog
      title={`${initial.intent === "create" && !editingSource ? "Add" : "Edit"} ${entry?.label.toLowerCase() ?? "widget"}`}
      description={entry?.description}
      size={showPreview ? "xl" : "lg"}
      noCapture
      closeLabel="Cancel"
      footerHint="Apply changes to the draft, then save the view."
      back={
        editingSource
          ? {
              label: "Back to widget",
              onClick: () => setSelection(initial.selection),
            }
          : undefined
      }
      actions={[
        ...(!editingSource && initial.intent === "edit"
          ? [
              {
                label: removeLabel,
                variant: "destructive" as const,
                onClick: remove,
              },
            ]
          : []),
        {
          label: editingSource ? "Use data source" : "Apply changes",
          onClick: () =>
            editingSource ? setSelection(initial.selection) : onApply(page),
        },
      ]}
    >
      <Dialog.Body separators="both">
        <ViewPageProvider
          projectId={projectId}
          definition={definitionDraft}
          page={page}
          params={params}
          timeRange={timeRange}
          open={() => undefined}
        >
          <div
            className={
              showPreview
                ? "grid grid-cols-1 gap-6 lg:grid-cols-2"
                : "flex flex-col gap-4"
            }
          >
            <div className="flex min-w-0 flex-col gap-4">
              {block ? (
                <Inspector.Block
                  key={block.id}
                  block={block}
                  onChange={(next) =>
                    setPage(updateBlock(page, block.id, () => next))
                  }
                  onCreateRequest={(kind) => {
                    const created = addRequestForBlock(page, block.id, kind);
                    setPage(created.page);
                    setSelection({ type: "node", id: created.request.id });
                  }}
                  onEditSource={(id) => setSelection({ type: "node", id })}
                />
              ) : null}
              {request ? (
                <Inspector.Request
                  key={request.id}
                  request={request}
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
                      updateNode(page, transform.id, { transform: () => next }),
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
            {showPreview ? (
              <section
                aria-label="Widget preview"
                className="flex min-w-0 flex-col gap-2"
              >
                <h3 className="text-sm font-bold">Preview</h3>
                <div className="h-80 min-w-0">
                  <BlockView block={block} />
                </div>
              </section>
            ) : null}
          </div>
        </ViewPageProvider>
      </Dialog.Body>
    </Dialog>
  );
}
