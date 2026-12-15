import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/router";

/** Where the assistant sits on desktop: beside the page content, or in its place. */
export type InAppAgentLayoutMode = "full" | "dock-right";

const FULL_PAGE_QUERY_PARAM = "halo";
const FULL_PAGE_QUERY_VALUE = "full";

/**
 * Full page is a view of one page, not a stored preference. It needs both a
 * request made in this page session and the marker in the URL, or on its way
 * there: a fresh load never restores it, and any navigation to a URL without
 * the marker (nav item, link in an answer, browser Back) leaves it.
 */
export function useInAppAgentLayoutMode() {
  const router = useRouter();
  const [isFullPageRequested, setIsFullPageRequested] = useState(false);
  // True while the marker is on its way into the URL, so full page shows at
  // once instead of the docked window first.
  const [isMarkerPending, setIsMarkerPending] = useState(false);
  // The history entry that entering full page pushed, which leaving pops:
  // "pushing" until the router settles it ("leaving" when full page was left
  // before that), then "pushed". Null when entering reused a marker already
  // in the URL.
  const fullPageEntryRef = useRef<"pushing" | "leaving" | "pushed" | null>(
    null,
  );
  const hasFullPageMarker =
    router.query[FULL_PAGE_QUERY_PARAM] === FULL_PAGE_QUERY_VALUE;
  const hasFullPageEntry = isFullPageRequested && hasFullPageMarker;
  const isFullPage =
    hasFullPageEntry || (isFullPageRequested && isMarkerPending);
  const layoutMode: InAppAgentLayoutMode = isFullPage ? "full" : "dock-right";

  const leaveFullPage = useCallback(() => {
    setIsFullPageRequested(false);

    // The entry cannot be popped before the router has settled it.
    if (fullPageEntryRef.current === "pushing") {
      fullPageEntryRef.current = "leaving";
      return;
    }

    if (!hasFullPageEntry) {
      return;
    }

    if (fullPageEntryRef.current) {
      fullPageEntryRef.current = null;
      router.back();
      return;
    }

    const { [FULL_PAGE_QUERY_PARAM]: _marker, ...query } = router.query;
    router
      .replace({ pathname: router.pathname, query }, undefined, {
        shallow: true,
      })
      .catch(() => undefined);
  }, [hasFullPageEntry, router]);

  const setLayoutMode = useCallback(
    (nextLayoutMode: InAppAgentLayoutMode) => {
      if (nextLayoutMode === "dock-right") {
        leaveFullPage();
        return;
      }

      // The URL has not caught up with the first request yet. Pushing again
      // would stack a second entry that leaving does not pop.
      if (fullPageEntryRef.current === "pushing") {
        return;
      }

      setIsFullPageRequested(true);

      // Asked for again before the entry of the first request was popped.
      if (fullPageEntryRef.current === "leaving") {
        fullPageEntryRef.current = "pushing";
        return;
      }

      // A marker already in the URL (left by a reload) has no entry of its
      // own to pop.
      if (hasFullPageMarker) {
        fullPageEntryRef.current = null;
        return;
      }

      fullPageEntryRef.current = "pushing";
      setIsMarkerPending(true);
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
        .then(
          (landed) => {
            if (!landed) {
              // A later navigation cancelled the push: no entry to pop.
              fullPageEntryRef.current = null;
            } else if (fullPageEntryRef.current === "leaving") {
              fullPageEntryRef.current = null;
              router.back();
            } else if (fullPageEntryRef.current === "pushing") {
              fullPageEntryRef.current = "pushed";
            }
            setIsMarkerPending(false);
          },
          () => {
            fullPageEntryRef.current = null;
            setIsMarkerPending(false);
          },
        );
    },
    [hasFullPageMarker, leaveFullPage, router],
  );

  return { layoutMode, setLayoutMode, leaveFullPage };
}
