/**
 * Authentication guard hook
 * Determines if user should be redirected, signed out, or allowed to proceed
 */

import { useRouter } from "next/router";
import * as z from "zod";
import { PATH_CONSTANTS, classifyPath } from "../utils/pathClassification";
import {
  buildSignInRedirectUrl,
  getSafeRedirectPath,
  stripBasePath,
} from "@/src/utils/redirect";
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

  // Loading state
  if (session.status === "loading") {
    return { action: "loading", message: "Loading" };
  }

  const isUnauthPath = PATH_CONSTANTS.unauthenticated.some((p) =>
    pathname.startsWith(p),
  );
  const isPublicPath = pathname.startsWith("/public/");
  // Shared traces and sessions stay reachable without a session; private ones
  // redirect from the detail page once access is denied.
  const { isPublishable } = classifyPath(pathname, asPath);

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

    return {
      action: "redirect",
      url: buildSignInRedirectUrl({ asPath, pathname }),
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
