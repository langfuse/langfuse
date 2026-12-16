import { createContext, useContext } from "react";

/**
 * The part of the viewport the page content takes. Overlays that belong to the
 * page but portal out of it (side sheets, the table peek, the selection bar)
 * read it to stay inside that area. Whatever takes space from the page
 * provides it; without a provider the page has the whole viewport.
 */
export const PageAreaContext = createContext({
  /** Px between the page area's right edge and the viewport's. */
  rightInsetPx: 0,
  /** The page content is hidden, so its overlays hide with it. */
  isHidden: false,
});

export function usePageArea() {
  return useContext(PageAreaContext);
}
