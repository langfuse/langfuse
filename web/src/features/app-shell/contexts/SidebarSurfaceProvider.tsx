import { createContext, useContext, type ReactNode, type Ref } from "react";

/**
 * The layout of the one persistent sidebar surface. Its content stays mounted
 * when desktop expansion or the viewport changes.
 */
export type SidebarSurface = "collapsed" | "expanded" | "mobile";

const SidebarSurfaceContext = createContext<SidebarSurface>("collapsed");

const SidebarScrollportContext = createContext<Ref<HTMLDivElement> | undefined>(
  undefined,
);

export function SidebarSurfaceProvider({
  surface,
  scrollportRef,
  children,
}: {
  surface: SidebarSurface;
  scrollportRef: Ref<HTMLDivElement>;
  children: ReactNode;
}) {
  return (
    <SidebarSurfaceContext.Provider value={surface}>
      <SidebarScrollportContext.Provider value={scrollportRef}>
        {children}
      </SidebarScrollportContext.Provider>
    </SidebarSurfaceContext.Provider>
  );
}

export function useSidebarSurface(): SidebarSurface {
  return useContext(SidebarSurfaceContext);
}

/** The surface measures this scrolling region to fit its scrollbar beside the icon rail. */
export function useSidebarScrollportRef() {
  return useContext(SidebarScrollportContext);
}
