import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useSession } from "next-auth/react";
import { z } from "zod";

import { useIsInAppAgentLauncherVisible } from "@/src/features/in-app-agent/components/InAppAiAgentProvider";

const RecentViewSchema = z.object({
  kind: z.literal("dashboard"),
  id: z.string(),
  /** Name it had when it was opened. */
  title: z.string(),
  /** App path that opens it again. */
  href: z.string().regex(/^\/(?!\/)/),
  /** Milliseconds since the epoch, within what a Date can hold. */
  viewedAt: z.number().int().min(0).max(8.64e15),
});

export type RecentView = z.infer<typeof RecentViewSchema>;

const MAX_VIEWS = 8;
const NO_VIEWS: RecentView[] = [];

/** Puts the view first, replacing an earlier visit of the same thing. */
function addRecentView(views: RecentView[], view: RecentView) {
  return [
    view,
    ...views.filter(
      (other) => other.kind !== view.kind || other.id !== view.id,
    ),
  ].slice(0, MAX_VIEWS);
}

function parseViews(stored: string | null) {
  if (!stored) return NO_VIEWS;

  try {
    const views = z.array(z.unknown()).safeParse(JSON.parse(stored));
    if (!views.success) return NO_VIEWS;
    // Entries of a shape this version does not know are left out, not fatal.
    return views.data.flatMap((view) => {
      const known = RecentViewSchema.safeParse(view);
      return known.success ? [known.data] : [];
    });
  } catch {
    return NO_VIEWS;
  }
}

function readStored(key: string | null) {
  if (!key) return null;

  try {
    return window.localStorage.getItem(key);
  } catch {
    // Storage can be unavailable in private or hardened browsers.
    return null;
  }
}

function subscribeToStorage(onChange: () => void) {
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener("storage", onChange);
  };
}

/** Per project and per user, so people sharing a browser keep separate lists. */
function useStorageKey(projectId: string | undefined) {
  const userId = useSession().data?.user?.id;
  return projectId && userId ? `recentViews:${projectId}:${userId}` : null;
}

/** The dashboards this user opened in the project in this browser, most recent first. */
export function useRecentViews(projectId: string) {
  const key = useStorageKey(projectId);
  const stored = useSyncExternalStore(
    subscribeToStorage,
    () => readStored(key),
    () => null,
  );

  return useMemo(() => parseViews(stored), [stored]);
}

function writeViews(
  key: string,
  change: (views: RecentView[]) => RecentView[],
) {
  try {
    window.localStorage.setItem(
      key,
      JSON.stringify(change(parseViews(window.localStorage.getItem(key)))),
    );
  } catch {
    // Storage can be unavailable in private or hardened browsers.
  }
}

/** Remembers that something was opened. Pass null until it has loaded. */
export function useRecordRecentView(
  projectId: string | undefined,
  view: Omit<RecentView, "viewedAt"> | null,
) {
  const key = useStorageKey(projectId);
  // Only Halo's Home lists these, so nothing is stored for anyone else.
  const isListedOnHome = useIsInAppAgentLauncherVisible();
  const kind = view?.kind;
  const id = view?.id;
  const title = view?.title;
  const href = view?.href;

  // localStorage is the external system: one write per item shown.
  useEffect(() => {
    if (!isListedOnHome || !key || !kind || !id || !title || !href) {
      return;
    }

    writeViews(key, (views) =>
      addRecentView(views, { kind, id, title, href, viewedAt: Date.now() }),
    );
  }, [isListedOnHome, key, kind, id, title, href]);
}

/** Drops something from the list once it is known to be gone. */
export function useForgetRecentView(
  projectId: string | undefined,
  kind: RecentView["kind"],
  id: string,
  isGone: boolean,
) {
  const key = useStorageKey(projectId);

  // localStorage is the external system: one write when the thing is gone.
  useEffect(() => {
    if (!isGone || !key) {
      return;
    }

    writeViews(key, (views) =>
      views.filter((view) => view.kind !== kind || view.id !== id),
    );
  }, [isGone, key, kind, id]);
}
