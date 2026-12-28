import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/router";

/** Where the assistant sits on desktop: beside the page content, or in its place. */
export type InAppAgentLayoutMode = "full" | "dock-right";

/**
 * Full page is a view of one page, not a stored preference. A fresh load never
 * restores it, expanding or docking does not change the browser URL, and any
 * navigation away (nav item, link in an answer, browser Back) leaves it.
 */
export function useInAppAgentLayoutMode() {
  const router = useRouter();
  const [layoutMode, setLayoutMode] =
    useState<InAppAgentLayoutMode>("dock-right");

  useEffect(() => {
    if (layoutMode !== "full") {
      return;
    }

    const handleRouteChangeStart = () => {
      setLayoutMode("dock-right");
    };

    const routerEvents = router.events as typeof router.events | undefined;
    routerEvents?.on("routeChangeStart", handleRouteChangeStart);

    return () => {
      routerEvents?.off("routeChangeStart", handleRouteChangeStart);
    };
  }, [layoutMode, router.events]);

  const leaveFullPage = useCallback(() => {
    setLayoutMode("dock-right");
  }, []);

  return { layoutMode, setLayoutMode, leaveFullPage };
}
