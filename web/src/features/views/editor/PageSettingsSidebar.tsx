import { XIcon } from "@langfuse/icons";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import {
  SidePanel,
  SidePanelContent,
  SidePanelHeader,
} from "@/src/components/ui/side-panel";
import { type ViewPage } from "@/src/features/views/definition/schema";
import { Inspector } from "@/src/features/views/editor/Inspector";

export function PageSettingsSidebar({
  page,
  canRemove,
  onChange,
  onRemove,
  onClose,
}: {
  page: ViewPage;
  canRemove: boolean;
  onChange: (page: ViewPage) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  return (
    <aside
      aria-label="Page settings"
      className="ph-no-capture md:top-banner-offset min-w-0 md:sticky md:h-[calc(100dvh-10rem)]"
    >
      <SidePanel
        id="view-page-settings"
        variant="sidebar"
        mobileTitle="Page settings"
        scrollable={false}
        className="bg-muted/30 w-full md:w-80"
        openState={{
          open: true,
          onOpenChange: (open) => {
            if (!open) onClose();
          },
        }}
      >
        <SidePanelHeader>
          <div className="flex w-full items-start justify-between gap-2 p-3">
            <div className="flex min-w-0 flex-col gap-1">
              <h2 className="text-sm font-bold">Page settings</h2>
              <p
                className="text-muted-foreground truncate font-mono text-xs"
                title={`/${page.slug}`}
              >
                /{page.slug}
              </p>
            </div>
            <IconButton
              label="Close page settings"
              icon={XIcon}
              size="sm"
              variant="ghost"
              onClick={onClose}
            />
          </div>
        </SidePanelHeader>
        <SidePanelContent className="min-h-0 w-full flex-1 overflow-y-auto p-4">
          <div className="ph-no-capture w-full">
            <Inspector
              page={page}
              canRemove={canRemove}
              onChange={onChange}
              onRemove={onRemove}
            />
          </div>
        </SidePanelContent>
      </SidePanel>
    </aside>
  );
}
