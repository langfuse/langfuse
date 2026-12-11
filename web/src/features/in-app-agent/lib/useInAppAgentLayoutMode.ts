import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/router";

/** Where the assistant sits on desktop: beside the page content, or in its place. */
export type InAppAgentLayoutMode = "full" | "dock-right";

const FULL_PAGE_QUERY_PARAM = "halo";
const FULL_PAGE_QUERY_VALUE = "full";

/**
 * Full page is a view of one page, not a stored preference. It needs both a
 * request made in this page session and the marker in the URL: a fresh load
 * never restores it, and any navigation to a URL without the marker (nav
 * item, link in an answer, browser Back) leaves it.
 */
export function useInAppAgentLayoutMode() {
  const router = useRouter();
  const [isFullPageRequested, setIsFullPageRequested] = useState(false);
  // Whether leaving full page should pop the history entry entering it pushed.
  const didPushFullPageEntryRef = useRef(false);
  const hasFullPageMarker =
    router.query[FULL_PAGE_QUERY_PARAM] === FULL_PAGE_QUERY_VALUE;
  const isFullPage = isFullPageRequested && hasFullPageMarker;
  const layoutMode: InAppAgentLayoutMode = isFullPage ? "full" : "dock-right";

  const leaveFullPage = useCallback(() => {
    setIsFullPageRequested(false);

    if (!isFullPage) {
      return;
    }

    if (didPushFullPageEntryRef.current) {
      didPushFullPageEntryRef.current = false;
      router.back();
      return;
    }

    const { [FULL_PAGE_QUERY_PARAM]: _marker, ...query } = router.query;
    router
      .replace({ pathname: router.pathname, query }, undefined, {
        shallow: true,
      })
      .catch(() => undefined);
  }, [isFullPage, router]);

  const setLayoutMode = useCallback(
    (nextLayoutMode: InAppAgentLayoutMode) => {
      if (nextLayoutMode === "dock-right") {
        leaveFullPage();
        return;
      }

      setIsFullPageRequested(true);
      // A marker already in the URL (left by a reload) has no entry of its
      // own to pop.
      didPushFullPageEntryRef.current = !hasFullPageMarker;

      if (!hasFullPageMarker) {
        router
          .push(
            {
              pathname: router.pathname,
              query: {
                ...router.query,
                [FULL_PAGE_QUERY_PARAM]: FULL_PAGE_QUERY_VALUE,
              },
            },
            undefined,
            { shallow: true },
          )
          .catch(() => undefined);
      }
    },
    [hasFullPageMarker, leaveFullPage, router],
  );

  return { layoutMode, setLayoutMode, leaveFullPage };
}
