import {
  useEffect,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import {
  FloatingFocusManager,
  FloatingOverlay,
  useDismiss,
  useFloating,
} from "@floating-ui/react";
import { Layer } from "@/src/components/design-system/Layer/Layer";
import { LayerContainerProvider } from "@/src/context/LayerContext/LayerContext";
import { PopoverLayerProvider } from "@/src/context/LayerContext/PopoverLayerProvider.pure";
import { SidebarBorderToggle } from "@/src/features/app-shell/components/SidebarBorderToggle";
import { APP_SIDEBAR_ID } from "@/src/features/app-shell/constants/sidebarDom";
import {
  useAppShellSidebar,
  useAppShellSidebarActions,
} from "@/src/features/app-shell/contexts/AppShellSidebarProvider";
import {
  SidebarSurfaceProvider,
  type SidebarSurface,
} from "@/src/features/app-shell/contexts/SidebarSurfaceProvider";
import { cn } from "@/src/utils/tailwind";
import motion from "./sidebarMotion.module.css";

/**
 * The scrollbar width the collapsed rail needs once its expanded-only sections
 * have folded away. While they fold they still take up height, and squeezed to
 * the rail's width they can briefly overflow; sizing for that would widen the
 * rail and the page for a moment, then narrow them again.
 */
function settledRailScrollbarInlineSize(scrollport: HTMLElement): number {
  let foldingBlockSize = 0;
  for (const section of scrollport.querySelectorAll(
    "[data-sidebar-expanded-only]",
  )) {
    foldingBlockSize += section.getBoundingClientRect().height;
  }
  const overflowsWhenSettled =
    scrollport.scrollHeight - foldingBlockSize > scrollport.clientHeight;
  return overflowsWhenSettled
    ? scrollport.offsetWidth - scrollport.clientWidth
    : 0;
}

/** One persistent navigation surface changes its layout and mobile modality. */
export function ShellSidebar({
  isMobile,
  mobileNavigationTriggerRef,
  children,
}: {
  isMobile: boolean;
  mobileNavigationTriggerRef: RefObject<HTMLButtonElement | null>;
  children: ReactNode;
}) {
  const isExpanded = useAppShellSidebar((state) => state.isExpanded);
  const isMobileOpen = useAppShellSidebar((state) => state.isMobileOpen);
  const { setMobileOpen } = useAppShellSidebarActions();
  const desktopMode: SidebarSurface = isExpanded ? "expanded" : "collapsed";
  const mode: SidebarSurface = isMobile ? "mobile" : desktopMode;
  const isModal = mode === "mobile" && isMobileOpen;
  const isHidden = mode === "mobile" && !isMobileOpen;
  const [modalContainer, setModalContainer] = useState<HTMLDivElement | null>(
    null,
  );
  const [popoverContainer, setPopoverContainer] =
    useState<HTMLDivElement | null>(null);
  const [scrollport, setScrollport] = useState<HTMLDivElement | null>(null);
  const [scrollbarInlineSize, setScrollbarInlineSize] = useState(0);
  const { refs, elements, context } = useFloating({
    open: isModal,
    onOpenChange: setMobileOpen,
  });

  useDismiss(context, { enabled: isModal, outsidePress: false });

  // Nested Radix surfaces own Escape in capture; keep their event from also
  // reaching the mobile menu's document-level dismissal listener.
  useEffect(() => {
    const panel = elements.floating;
    if (!isModal || !panel) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const path = event.composedPath();
      if (
        (modalContainer && path.includes(modalContainer)) ||
        (popoverContainer && path.includes(popoverContainer))
      ) {
        event.stopPropagation();
      }
    };
    panel.addEventListener("keydown", handleKeyDown);
    modalContainer?.addEventListener("keydown", handleKeyDown);
    return () => {
      panel.removeEventListener("keydown", handleKeyDown);
      modalContainer?.removeEventListener("keydown", handleKeyDown);
    };
  }, [elements.floating, isModal, modalContainer, popoverContainer]);

  // A space-taking scrollbar narrows the scrollport's content box when it
  // appears; the collapsed rail widens by it so the icons never scroll sideways.
  // A finished fold changes what overflows without resizing the scrollport.
  useEffect(() => {
    if (!scrollport || typeof ResizeObserver === "undefined") return;
    const measure = () =>
      setScrollbarInlineSize(settledRailScrollbarInlineSize(scrollport));
    const handleTransitionEnd = (event: TransitionEvent) => {
      if (event.propertyName === "grid-template-rows") measure();
    };
    const observer = new ResizeObserver(measure);
    observer.observe(scrollport);
    scrollport.addEventListener("transitionend", handleTransitionEnd);
    return () => {
      observer.disconnect();
      scrollport.removeEventListener("transitionend", handleTransitionEnd);
    };
  }, [scrollport]);

  const railStyle = {
    "--sidebar-scrollbar-inline-size": `${scrollbarInlineSize}px`,
  } as CSSProperties;

  return (
    <SidebarSurfaceProvider surface={mode} scrollportRef={setScrollport}>
      <div
        aria-hidden="true"
        data-sidebar="sidebar"
        data-sidebar-mode={mode}
        className={motion.gutter}
        style={railStyle}
      />
      <Layer name="panel">
        {isModal && <FloatingOverlay lockScroll aria-hidden="true" />}
        <FloatingFocusManager
          context={context}
          disabled={!isModal}
          modal
          outsideElementsInert
          returnFocus={mobileNavigationTriggerRef}
          initialFocus={0}
          getInsideElements={() => (modalContainer ? [modalContainer] : [])}
        >
          <aside
            ref={refs.setFloating}
            id={APP_SIDEBAR_ID}
            role={mode === "mobile" ? "dialog" : "complementary"}
            aria-label={mode === "mobile" ? "Navigation" : "Sidebar"}
            aria-modal={isModal || undefined}
            aria-hidden={isHidden || undefined}
            inert={isHidden}
            tabIndex={-1}
            data-sidebar-mode={mode}
            data-mobile-open={isMobileOpen}
            style={railStyle}
            className={cn(
              "bg-sidebar text-sidebar-foreground border-sidebar-border top-banner-offset border-section fixed bottom-0 left-0 flex flex-col border-r",
              motion.surface,
            )}
          >
            {mode !== "mobile" && <SidebarBorderToggle />}
            <LayerContainerProvider name="modal" container={modalContainer}>
              <PopoverLayerProvider container={popoverContainer}>
                {children}
              </PopoverLayerProvider>
            </LayerContainerProvider>
            <div
              className="absolute isolate"
              data-layer="popover"
              ref={setPopoverContainer}
            />
          </aside>
        </FloatingFocusManager>
      </Layer>
      <Layer name="modal">
        <div
          className="absolute isolate"
          data-layer="modal"
          ref={setModalContainer}
        />
      </Layer>
    </SidebarSurfaceProvider>
  );
}
