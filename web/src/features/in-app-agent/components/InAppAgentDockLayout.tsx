"use client";

import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
  type ReactNode,
  type RefCallback,
} from "react";
import { useRouter } from "next/router";

import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import {
  APP_SHELL_CHROME_ROW_CLASS,
  APP_SHELL_CHROME_ROW_TEST_ID,
} from "@/src/components/layouts/app-shell-chrome";
import BreadcrumbComponent from "@/src/components/layouts/breadcrumb";
import { useAppNavigation } from "@/src/components/nav/AppNavigationProvider";
import { Drawer, DrawerContent, DrawerTitle } from "@/src/components/ui/drawer";
import { PageAreaContext } from "@/src/context/PageAreaContext/PageAreaContext";
import { ControlledInAppAgentWindow } from "@/src/features/in-app-agent/components/ControlledInAppAgentWindow";
import { ConnectedHaloFullPageSecondaryNav } from "@/src/features/in-app-agent/components/HaloWorkspace/ConnectedHaloFullPageSecondaryNav";
import { InAppAgentWindowFrame } from "@/src/features/in-app-agent/components/InAppAgentWindowFrame";
import {
  useInAppAiAgent,
  useIsInAppAgentLauncherVisible,
} from "@/src/features/in-app-agent/components/InAppAiAgentProvider";
import { getHaloSectionRoute } from "@/src/features/in-app-agent/fns/getHaloSectionRoute";
import type { InAppAgentLayoutMode } from "@/src/features/in-app-agent/lib/useInAppAgentLayoutMode";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useIsHandheld } from "@/src/hooks/use-mobile";
import { useWatchedPromiseCallback } from "@/src/hooks/useWatchedPromiseCallback";
import { cn } from "@/src/utils/tailwind";

/**
 * Holds a top/bottom-anchored fixed element on the *visible* viewport while the
 * on-screen keyboard is up.
 *
 * A phone's keyboard shrinks the visual viewport but not the layout viewport
 * that `position: fixed` measures from, so `bottom: 0` lands behind the
 * keyboard. Recomputed from what the viewport reports on every event and never
 * accumulated: no number of open/close cycles can leave it out of phase, and
 * anything unexpected clamps back to the plain CSS anchoring. Written straight
 * onto the element because a keyboard transition streams events and the
 * assistant is an expensive tree to re-render.
 */
function useVisibleViewportAnchoring(
  element: HTMLElement | null,
  isEnabled: boolean,
) {
  useEffect(() => {
    // External system: the visual viewport. `resize` fires when the keyboard
    // opens or closes, `scroll` when Safari slides the visible band instead to
    // reveal a focused field. Absent on older browsers — CSS then owns it.
    const viewport = window.visualViewport;
    if (!isEnabled || !element || !viewport) {
      return;
    }

    const anchor = () => {
      const bandTop = Math.max(0, Math.round(viewport.offsetTop));
      const hiddenBelowBand = Math.max(
        0,
        Math.round(window.innerHeight - viewport.height - bandTop),
      );

      element.style.bottom = `${hiddenBelowBand}px`;
      // `max()` so the banner keeps the top edge whenever it is the lower of
      // the two; written at all only while the band is scrolled.
      element.style.top =
        bandTop > 0 ? `max(var(--banner-offset), ${bandTop}px)` : "";
    };

    anchor();
    viewport.addEventListener("resize", anchor);
    viewport.addEventListener("scroll", anchor);

    return () => {
      viewport.removeEventListener("resize", anchor);
      viewport.removeEventListener("scroll", anchor);
      element.style.bottom = "";
      element.style.top = "";
    };
  }, [element, isEnabled]);
}

/**
 * The assistant on a phone: the whole screen below the banner. A real (Vaul)
 * modal drawer — the same treatment as the support / migration drawers — so
 * the page behind is scroll-locked and there is exactly one scroller. Stays
 * mounted while closed so Vaul can animate itself out.
 */
function InAppAgentHandheldDrawer({
  children,
  onClose,
  open,
}: {
  children: ReactNode;
  onClose: () => void;
  open: boolean;
}) {
  // State, not a ref: the drawer portals into its layer container, which itself
  // resolves in an effect, so the node arrives a commit late and has to be the
  // dependency that arms the anchoring.
  const [drawerElement, setDrawerElement] = useState<HTMLDivElement | null>(
    null,
  );

  useVisibleViewportAnchoring(drawerElement, open);

  // `dismissible={false}`: this is a page, not a sheet, so it never follows a
  // drag and you cannot pull it down to close — the header's close button is
  // the way out. That also makes Vaul swallow every close routed through
  // `onOpenChange`, so Escape is re-armed explicitly below (it still matters in
  // a narrow desktop window, which is handheld too).
  return (
    <Drawer
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          onClose();
        }
      }}
      dismissible={false}
      forceDirection="bottom"
      // Vaul's own keyboard dodge is off: it TOGGLES a "keyboard is open" flag
      // on every large visual-viewport step instead of reading the direction,
      // so one extra step — iOS reports a closing keyboard in two — inverts it
      // and the next dismissal is skipped, stranding the drawer at keyboard
      // height. It also writes an inline `height`, over-constraining this box.
      repositionInputs={false}
    >
      <DrawerContent
        ref={setDrawerElement}
        id="in-app-agent-drawer"
        size="full"
        // `h-auto` at every breakpoint so top/bottom anchoring owns the
        // geometry. Bottom drawers default to content height; a leftover
        // `md:h-full` used to survive tailwind-merge on a landscape phone
        // (handheld and wider than `md`), so `top` + `bottom` + `height`
        // over-constrained the box, dropping `bottom` and pushing the
        // composer off-screen by the banner offset.
        className="top-banner-offset inset-x-0 bottom-0 h-auto rounded-none border-0 md:h-auto"
        onEscapeKeyDown={(event) => {
          event.preventDefault();
          onClose();
        }}
      >
        <DrawerTitle className="sr-only">Halo</DrawerTitle>
        {children}
      </DrawerContent>
    </Drawer>
  );
}

function HaloFullPageSidebarTopBar() {
  const appNavigation = useAppNavigation();
  const SidebarControl = appNavigation?.SidebarControl ?? null;

  return (
    <div
      data-testid={APP_SHELL_CHROME_ROW_TEST_ID}
      className={cn("bg-sidebar shrink-0", APP_SHELL_CHROME_ROW_CLASS)}
    >
      <div className="flex h-full w-full items-center gap-2 overflow-hidden px-3 leading-none">
        {SidebarControl ? (
          <div className="relative z-10 flex shrink-0 items-center">
            <SidebarControl />
          </div>
        ) : null}
        <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
          <BreadcrumbComponent />
        </div>
      </div>
    </div>
  );
}

/**
 * The window: inline beside or in place of the page, or the phone drawer.
 * Memoized so a drag of the docked edge, which moves the page area on every
 * frame, does not render the conversation again.
 */
const InAppAgentWindowHost = memo(function InAppAgentWindowHost({
  inlineLayoutMode,
  isHandheld,
  isOpen,
  frameRef,
}: {
  inlineLayoutMode: InAppAgentLayoutMode | null;
  isHandheld: boolean;
  isOpen: boolean;
  frameRef: RefCallback<HTMLElement>;
}) {
  const capture = usePostHogClientCapture();
  const { deleteConversation, setOpen, setLayoutMode } = useInAppAiAgent();
  const [deleteConversationWithLoading, isDeletingConversation] =
    useWatchedPromiseCallback(deleteConversation, [deleteConversation]);

  const handleExpandedChange = (nextIsExpanded: boolean) => {
    const nextLayoutMode = nextIsExpanded ? "full" : "dock-right";

    capture("in_app_agent:layout_changed", { layoutMode: nextLayoutMode });
    setLayoutMode(nextLayoutMode);
  };

  const handleClose = () => {
    setOpen(false);
  };

  return (
    <ConfirmationDialogController<{ id: string }>
      title="Delete conversation"
      text="This removes the conversation from your recent conversations. This action cannot be undone."
      confirmLabel="Delete conversation"
      variant="destructive"
      loading={isDeletingConversation}
      onConfirm={(conversation) =>
        deleteConversationWithLoading(conversation.id)
      }
    >
      {(deleteConversationDialog) => {
        const renderWindow = (isExpanded: boolean) => (
          <ControlledInAppAgentWindow
            isExpanded={isExpanded}
            showHeaderTitle={!isExpanded}
            showConversationHistory={!isExpanded}
            showNewConversationButton={!isExpanded}
            onDeleteConversation={(conversation) => {
              deleteConversationDialog.openDialog(conversation);
            }}
            onExpandedChange={handleExpandedChange}
            onClose={handleClose}
          />
        );

        if (isHandheld) {
          return (
            <InAppAgentHandheldDrawer open={isOpen} onClose={handleClose}>
              {renderWindow(false)}
            </InAppAgentHandheldDrawer>
          );
        }

        if (!inlineLayoutMode) {
          return null;
        }

        if (inlineLayoutMode === "full") {
          return (
            <InAppAgentWindowFrame ref={frameRef} layoutMode="full">
              <div className="flex h-full min-h-0 flex-1 overflow-hidden">
                <aside className="hidden w-60 shrink-0 border-r md:flex md:min-h-0 md:flex-col">
                  <HaloFullPageSidebarTopBar />
                  <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                    <ConnectedHaloFullPageSecondaryNav
                      onDeleteConversation={(conversation) => {
                        deleteConversationDialog.openDialog({
                          id: conversation.id,
                        });
                      }}
                    />
                  </div>
                </aside>
                <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                  {renderWindow(true)}
                </div>
              </div>
            </InAppAgentWindowFrame>
          );
        }

        return (
          <InAppAgentWindowFrame ref={frameRef} layoutMode={inlineLayoutMode}>
            {renderWindow(false)}
          </InAppAgentWindowFrame>
        );
      }}
    </ConfirmationDialogController>
  );
});

/**
 * Lays the page content out beside the assistant window and hosts the window.
 * Docked, the window is a sibling that takes its width from the content; full
 * page, it replaces the content, which stays mounted so the page keeps its
 * state for the way back. A phone shows the window as a drawer over the page.
 *
 * Rendered from the authenticated layout, not from per-page chrome, so the open
 * window survives route changes.
 */
export function InAppAgentDockLayout({ children }: PropsWithChildren) {
  const router = useRouter();
  const isInAppAgentLauncherVisible = useIsInAppAgentLauncherVisible();
  const isHaloSectionRoute =
    getHaloSectionRoute(router?.pathname ?? "") !== null;
  const isOverlayAllowed = isInAppAgentLauncherVisible && !isHaloSectionRoute;
  const { open, layoutMode } = useInAppAiAgent();
  const isHandheld = useIsHandheld();
  // Null while the window is closed, suppressed on Halo section routes, or shown as the phone drawer.
  const inlineLayoutMode =
    isOverlayAllowed && open && !isHandheld ? layoutMode : null;
  const isDocked = inlineLayoutMode === "dock-right";
  const isFullPage = inlineLayoutMode === "full";

  // The frame owns the docked width, so its px value is read off the element
  // and followed while the user drags its edge. A new callback per docked state
  // makes React attach it again, in the commit that docks the window.
  const [dockWidthPx, setDockWidthPx] = useState(0);
  const measureDock = useCallback(
    (frame: HTMLElement | null) => {
      if (!frame || !isDocked) {
        setDockWidthPx(0);
        return;
      }

      const measure = () => {
        setDockWidthPx(frame.offsetWidth);
      };
      measure();
      if (typeof ResizeObserver === "undefined") {
        return;
      }

      const observer = new ResizeObserver(measure);
      observer.observe(frame);

      return () => {
        observer.disconnect();
      };
    },
    [isDocked],
  );

  const pageArea = useMemo(
    () => ({ rightInsetPx: isDocked ? dockWidthPx : 0, isHidden: isFullPage }),
    [dockWidthPx, isDocked, isFullPage],
  );

  return (
    <PageAreaContext.Provider value={pageArea}>
      <div className="flex min-h-0 min-w-0 flex-1">
        <div
          className={cn(
            "flex min-h-0 min-w-0 flex-1 flex-col",
            isFullPage && "hidden",
          )}
        >
          {children}
        </div>
        {/* Mount only when launcher entry points show and the route isn't already in the Halo section. */}
        {isOverlayAllowed ? (
          <InAppAgentWindowHost
            inlineLayoutMode={inlineLayoutMode}
            isHandheld={isHandheld}
            isOpen={open}
            frameRef={measureDock}
          />
        ) : null}
      </div>
    </PageAreaContext.Provider>
  );
}
