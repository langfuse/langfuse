import { Settings2Icon, TrashIcon } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { type DataCardActions } from "@/src/components/design-system/DataCard/DataCard";
import { TableSearchBar } from "@/src/features/search-bar/components/TableSearchBar";
import { EVENTS_FIELD_REGISTRY } from "@/src/features/search-bar/lib/fields";
import {
  type ViewBlock,
  type ViewTab,
} from "@/src/features/views/definition/schema";
import { useViewRuntime } from "@/src/features/views/runtime";
import { BlockView } from "@/src/features/views/blocks/BlockView";
import { ViewGrid } from "@/src/features/views/page/ViewGrid";
import { BLOCK_CATALOG } from "@/src/features/views/catalog";

export type PageEditing = {
  selectedBlockId: string | null;
  onSelectBlock: (blockId: string) => void;
  onBlocksChange: (tabId: string, blocks: ViewBlock[]) => void;
  onRemoveBlock: (tabId: string, blockId: string) => void;
};

function PageFilterBar() {
  const { projectId, page, pageFilters, setPageFilters } = useViewRuntime();
  return (
    <TableSearchBar
      projectId={projectId}
      tableName={`view-${page.id}`}
      registry={EVENTS_FIELD_REGISTRY}
      filterState={pageFilters}
      setFilterState={setPageFilters}
      observed={undefined}
      isV4
    />
  );
}

function TabGrid({ tab, editing }: { tab: ViewTab; editing?: PageEditing }) {
  const actionsFor = (block: ViewBlock): DataCardActions | undefined =>
    editing
      ? {
          draggable: true,
          menu: [
            {
              type: "item",
              id: "remove",
              title: "Remove widget",
              icon: TrashIcon,
              variant: "destructive",
              onClick: () => editing.onRemoveBlock(tab.id, block.id),
            },
          ],
        }
      : undefined;

  if (tab.blocks.length === 0)
    return (
      <div className="text-muted-foreground flex min-h-40 items-center justify-center rounded-lg border border-dashed text-sm">
        {editing ? "Add a widget to this tab." : "This tab is empty."}
      </div>
    );

  return (
    <ViewGrid
      blocks={tab.blocks}
      editable={Boolean(editing)}
      selectedId={editing?.selectedBlockId}
      onLayoutChange={(blocks) => editing?.onBlocksChange(tab.id, blocks)}
      renderBlock={(block) =>
        editing ? (
          <div
            role="group"
            aria-label={`Widget: ${block.title || BLOCK_CATALOG[block.kind].label}`}
            className="flex h-full min-h-0 flex-col gap-2"
          >
            <div className="flex shrink-0 items-center justify-between gap-2">
              <span className="text-muted-foreground text-xs">
                {BLOCK_CATALOG[block.kind].label} widget
              </span>
              <Button
                text="Edit widget"
                icon={Settings2Icon}
                size="sm"
                variant="outline"
                onClick={() => editing.onSelectBlock(block.id)}
              />
            </div>
            <div className="min-h-0 flex-1">
              <BlockView block={block} actions={actionsFor(block)} />
            </div>
          </div>
        ) : (
          <BlockView block={block} />
        )
      }
    />
  );
}

/** A page: its filter bar, then one grid per tab. */
export function PageBody({
  tabId,
  onTabChange,
  editing,
}: {
  tabId: string;
  onTabChange: (tabId: string) => void;
  editing?: PageEditing;
}) {
  const { page } = useViewRuntime();
  const activeTab = page.tabs.find((tab) => tab.id === tabId) ?? page.tabs[0]!;

  return (
    <div className="flex flex-col gap-3">
      {page.filterBar ? <PageFilterBar /> : null}
      {page.tabs.length > 1 ? (
        <Tabs value={activeTab.id} onValueChange={onTabChange}>
          <Tabs.List variant="underline">
            {page.tabs.map((tab) => (
              <Tabs.Trigger key={tab.id} value={tab.id} label={tab.title} />
            ))}
          </Tabs.List>
          {page.tabs.map((tab) => (
            <Tabs.Content key={tab.id} value={tab.id}>
              <div className="pt-3">
                <TabGrid tab={tab} editing={editing} />
              </div>
            </Tabs.Content>
          ))}
        </Tabs>
      ) : (
        <TabGrid tab={activeTab} editing={editing} />
      )}
    </div>
  );
}
