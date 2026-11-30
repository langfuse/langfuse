/* eslint-disable @typescript-eslint/no-use-before-define */
import {
  type GetServerSideProps,
  type GetServerSidePropsContext,
  type GetServerSidePropsResult,
} from "next";
import { type Session } from "next-auth";

import { getServerAuthSession } from "@/src/server/auth";
import {
  getRequestOrigin,
  readProjectCookie,
  type ProjectCookie,
} from "@/src/server/utils/cookies";

/**
 * sentinelGetServerSideProps resolves a `{basePath}/~/...` sentinel URL: cross-region bounce, sign-in gate,
 * then a redirect that swaps `~` for the id `resolveId` picks, or home when it picks none.
 */
export const sentinelGetServerSideProps =
  (
    basePath: SentinelBasePath,
    resolveId: ResolveSentinelId,
  ): GetServerSideProps =>
  async (ctx) => {
    const sCtx = parseSentinelRequest(ctx);

    const crossRegion = crossRegionRedirect(sCtx);
    if (crossRegion) return crossRegion;

    const signIn = await signInRedirect(sCtx);
    if (signIn) return signIn;

    return idRedirect(basePath, resolveId, sCtx);
  };

/** ResolveSentinelId picks the id that replaces `~`, given the project the user last visited on this origin. */
type ResolveSentinelId = (
  session: Session,
  lastProjectId: string | null,
) => string | null | undefined;

/** SentinelBasePath is a route whose `[id]` segment accepts the `~` sentinel. */
type SentinelBasePath = "/project" | "/organization";

/** parseSentinelRequest reads the cookie, origin, and resolved URL the sentinel needs, deferring the session to a memoized fetch. */
const parseSentinelRequest = (
  ctx: GetServerSidePropsContext,
): SentinelContext => {
  let session: Promise<Session | null> | undefined;
  return {
    cookie: readProjectCookie(ctx.req.cookies ?? {}),
    origin: getRequestOrigin(ctx.req),
    resolvedUrl: ctx.resolvedUrl,
    getSession: () => {
      if (session === undefined) {
        session = getServerAuthSession({ req: ctx.req, res: ctx.res });
      }
      return session;
    },
  };
};

/** crossRegionRedirect bounces to the cookie's origin when it is a sibling region the session lives on. */
const crossRegionRedirect = (req: SentinelContext) => {
  const { cookie, origin, resolvedUrl } = req;
  if (
    cookie &&
    origin &&
    cookie.origin !== origin &&
    sameRegistrableDomain(cookie.origin, origin)
  ) {
    return redirect(`${cookie.origin}${resolvedUrl}`);
  }
};

/** signInRedirect sends the user to sign-in, returning to the sentinel URL afterward. */
const signInRedirect = async ({ getSession, resolvedUrl }: SentinelContext) => {
  const session = await getSession();
  if (!session?.user)
    return redirect(
      `/auth/sign-in?callbackUrl=${encodeURIComponent(resolvedUrl)}`,
    );
};

/** idRedirect swaps `~` for the resolved id, keeping the trailing path and query, or sends the user home without one. */
const idRedirect = async (
  basePath: SentinelBasePath,
  resolveId: ResolveSentinelId,
  { cookie, origin, resolvedUrl, getSession }: SentinelContext,
) => {
  const session = await getSession();
  const lastProjectId =
    cookie && origin && cookie.origin === origin ? cookie.projectId : null;
  const id = session ? resolveId(session, lastProjectId) : null;
  if (!id) return redirect("/");

  const rest = resolvedUrl.slice(`${basePath}/~`.length);
  return redirect(`${basePath}/${encodeURIComponent(id)}${rest}`);
};

/** redirect wraps a destination in a non-permanent getServerSideProps redirect result. */
const redirect = (destination: string): GetServerSidePropsResult<never> => ({
  redirect: { destination, permanent: false },
});

/** sameRegistrableDomain returns true when two origins share the last-two-label registrable domain. */
const sameRegistrableDomain = (originA: string, originB: string): boolean => {
  const registrableDomain = (origin: string): string | null => {
    try {
      return new URL(origin).hostname.split(".").slice(-2).join(".");
    } catch {
      return null;
    }
  };
  const domainA = registrableDomain(originA);
  const domainB = registrableDomain(originB);
  return domainA !== null && domainA === domainB;
};

/** SentinelContext holds the request-derived inputs every redirect step reads. */
type SentinelContext = {
  cookie: ProjectCookie | null;
  origin: string | null;
  resolvedUrl: string;
  getSession: () => Promise<Session | null>;
};
