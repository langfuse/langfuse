/**
 * Authentication guard hook
 * Determines if user should be redirected, signed out, or allowed to proceed
 */

import { useState } from "react";
import { useRouter } from "next/router";
import * as z from "zod";
import { PATH_CONSTANTS } from "../utils/pathClassification";
import { getSafeRedirectPath, stripBasePath } from "@/src/utils/redirect";
import type { SessionContextValue } from "next-auth/react";

/** Result of auth guard evaluation */
export type AuthGuardResult =
  | { action: "allow" }
  | { action: "loading"; message: string }
  | { action: "redirect"; url: string; message: string }
  | { action: "sign-out"; message: string }
  | {
      action: "switch-account";
      currentEmail: string;
      requestedEmail: string;
    };

/**
 * Evaluates authentication state and determines appropriate action
 * Handles:
 * - Loading states
 * - Invalid users (session exists but user is null)
 * - Unauthenticated users on protected routes
 * - Authenticated users on auth pages (with redirect)
 *
 * @param session - Session object from useSession hook
 * @returns Guard state indicating what action to take
 */
export function useAuthGuard(
  session: SessionContextValue,
  _hideNavigation: boolean,
): AuthGuardResult {
  const router = useRouter();
  const { pathname, query, asPath, isReady } = router;
  const isUnauthPath = PATH_CONSTANTS.unauthenticated.some((p) =>
    pathname.startsWith(p),
  );
  // Track when this auth page was already rendered unauthenticated: if the
  // user then signs in on the page (`signIn(..., { redirect: false })`), the
  // new session is intentional even when its email differs from `?email=`.
  const [wasSignedOutOnAuthPage, setWasSignedOutOnAuthPage] = useState(false);
  if (
    isUnauthPath &&
    session.status === "unauthenticated" &&
    !wasSignedOutOnAuthPage
  ) {
    setWasSignedOutOnAuthPage(true);
  }
  if (!isUnauthPath && wasSignedOutOnAuthPage) {
    setWasSignedOutOnAuthPage(false);
  }

  // Loading state
  if (session.status === "loading") {
    return { action: "loading", message: "Loading" };
  }

  const isPublicPath = pathname.startsWith("/public/");

  // Check if path is publishable (can be accessed without authentication)
  const isPublishable = PATH_CONSTANTS.publishable.some((path) => {
    // Case 1: Exact match (e.g., pathname === "/auth/reset-password")
    if (pathname === path) return true;

    // Case 2: Prefix match for dynamic routes
    // Example: path = "/project/[projectId]/traces/[traceId]"
    //   -> pathPrefix = "/project/[^/]+/traces" (last segment removed, params converted to regex)
    //   -> matches pathname like "/project/abc123/traces/xyz789"
    // This allows shared trace/session links to be accessed without authentication
    const pathPrefix = path
      .split("/")
      .slice(0, -1)
      .join("/")
      .replace(/\[([^\]]+)\]/g, "[^/]+");
    const prefixRegex = new RegExp(`^${pathPrefix}/`);
    return prefixRegex.test(pathname);
  });

  // Invalid user - has session but no DB user
  // This can happen if user was deleted from DB but still has valid JWT
  if (
    session.data &&
    session.data.user === null &&
    !isUnauthPath &&
    !isPublishable &&
    !isPublicPath
  ) {
    return { action: "sign-out", message: "Redirecting" };
  }

  // Unauthenticated user trying to access protected route
  if (
    session.status === "unauthenticated" &&
    !isUnauthPath &&
    !isPublishable &&
    !isPublicPath
  ) {
    // Before hydration, asPath is still the route pattern
    // (`/project/[projectId]/...`). Storing that as targetPath makes the
    // post-login router.replace throw href-interpolation-failed.
    if (!isReady) {
      return { action: "loading", message: "Loading" };
    }

    // asPath already includes the base path when accessed via browser.
    // Sanitize first (rejects open redirects and leftover route
    // patterns), then strip the base path so router.replace does not
    // double-prepend it.
    const rawPath = asPath || pathname || "/";
    const pathToStore = stripBasePath(getSafeRedirectPath(rawPath));

    // Only include targetPath if it's not the root
    const targetPathQuery =
      pathToStore !== "/"
        ? `?targetPath=${encodeURIComponent(pathToStore)}`
        : "";

    return {
      action: "redirect",
      url: `/auth/sign-in${targetPathQuery}`,
      message: "Redirecting",
    };
  }

  // Authenticated user on authentication page - redirect to target or home
  if (session.status === "authenticated" && isUnauthPath) {
    if (!isReady) {
      return { action: "loading", message: "Loading" };
    }

    const rawQueryEmail = query.email;
    const requestedEmail =
      typeof rawQueryEmail === "string" ? rawQueryEmail.trim() : undefined;
    const sessionEmail = session.data?.user?.email?.trim();
    if (
      !wasSignedOutOnAuthPage &&
      (pathname === "/auth/sign-in" || pathname === "/auth/sign-up") &&
      requestedEmail &&
      sessionEmail &&
      z.email().safeParse(requestedEmail).success &&
      requestedEmail.toLowerCase() !== sessionEmail.toLowerCase()
    ) {
      return {
        action: "switch-account",
        currentEmail: sessionEmail,
        requestedEmail,
      };
    }

    const queryTargetPath = query.targetPath as string | undefined;
    const redirectUrl = getSafeRedirectPath(queryTargetPath);
    const routerRedirectUrl = stripBasePath(redirectUrl);
    return {
      action: "redirect",
      url: routerRedirectUrl,
      message: "Redirecting",
    };
  }

  // All checks passed - allow access
  return { action: "allow" };
}
