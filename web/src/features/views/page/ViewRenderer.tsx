import { useState } from "react";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import {
  type ViewDefinition,
  type ViewLink,
} from "@/src/features/views/definition/schema";
import { type Cell } from "@/src/features/views/data/table";
import { resolveTemplate } from "@/src/features/views/data/template";
import { useViewRuntime } from "@/src/features/views/runtime";
import {
  followLink,
  resolvePage,
  type ViewLocation,
  type ViewNavigation,
} from "@/src/features/views/page/location";
import { ViewPageProvider } from "@/src/features/views/page/ViewPageProvider";
import { PageBody } from "@/src/features/views/page/PageBody";

/** A popup keeps its tab locally: closing it should leave no trace in the URL. */
function PopupPageBody() {
  const { page } = useViewRuntime();
  const [tab, setTab] = useState(page.tabs[0]!.id);
  return <PageBody tabId={tab} onTabChange={setTab} />;
}

type Popup = NonNullable<ViewLocation["popup"]>;

/**
 * Reads a view at a location: the routed page, and a popup page on top. The
 * popup opens from a link or from the URL on load; closing it clears the URL.
 */
export function ViewRenderer({
  projectId,
  definition,
  navigation,
  timeRange,
}: {
  projectId: string;
  definition: ViewDefinition;
  navigation: ViewNavigation;
  timeRange: { from: Date; to: Date };
}) {
  const { location, navigate } = navigation;
  const { page, params } = resolvePage(
    definition,
    location.slug,
    location.param,
  );
  const base = { ...location, popup: undefined };

  return (
    <DialogController<Popup>
      initialState={() => location.popup}
      onDismiss={() => navigate(base)}
      renderDialog={({ state, closeDialog }) => {
        const popup = resolvePage(definition, state.slug, state.param);
        return (
          <Dialog
            noCapture
            size="xxl"
            title={resolveTemplate(popup.page.title, popup.params)}
            closeLabel="Close"
          >
            <Dialog.Body>
              <ViewPageProvider
                projectId={projectId}
                definition={definition}
                page={popup.page}
                params={popup.params}
                timeRange={timeRange}
                open={(link, row) => {
                  const next = followLink(definition, base, link, row);
                  if (!next) return;
                  closeDialog();
                  navigate(next.popup ?? next);
                }}
              >
                <PopupPageBody />
              </ViewPageProvider>
            </Dialog.Body>
          </Dialog>
        );
      }}
    >
      {({ openDialog }) => (
        <div className="flex flex-col gap-3">
          <ViewPageProvider
            key={`${page.id}:${location.param ?? ""}`}
            projectId={projectId}
            definition={definition}
            page={page}
            params={params}
            timeRange={timeRange}
            open={(link: ViewLink, row?: Record<string, Cell>) => {
              const next = followLink(definition, base, link, row);
              if (!next) return;
              if (next.popup) openDialog(next.popup);
              navigate(next);
            }}
          >
            <PageBody
              tabId={location.tab ?? page.tabs[0]!.id}
              onTabChange={(tab) => navigate({ ...location, tab })}
            />
          </ViewPageProvider>
        </div>
      )}
    </DialogController>
  );
}
