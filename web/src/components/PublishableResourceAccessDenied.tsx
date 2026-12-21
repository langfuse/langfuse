import { useEffect } from "react";
import { useSession } from "next-auth/react";
import { useRouter } from "next/router";
import { ErrorPage } from "@/src/components/ErrorPage";
import { LoadingLayout } from "@/src/components/layouts/app-layout/variants/LoadingLayout";
import { buildSignInRedirectUrl } from "@/src/utils/redirect";

/**
 * Access check for a publishable detail page (shared traces and sessions).
 * Signed-out visitors go to sign-in. Signed-in visitors who still cannot
 * read the resource see the access-denied page.
 */
export function PublishableResourceAccessDenied({
  message,
}: {
  message: string;
}) {
  const session = useSession();
  const router = useRouter();
  const { isReady, asPath, pathname, replace } = router;
  const shouldRedirect = session.status === "unauthenticated" && isReady;

  useEffect(() => {
    if (!shouldRedirect) return;
    // replace keeps this page out of history so Back does not return here
    // and redirect again.
    replace(buildSignInRedirectUrl({ asPath, pathname }));
  }, [shouldRedirect, asPath, pathname, replace]);

  if (session.status === "loading" || session.status === "unauthenticated") {
    return (
      <LoadingLayout
        message={session.status === "loading" ? "Loading" : "Redirecting"}
      />
    );
  }

  return (
    <ErrorPage
      title="Access denied"
      message={message}
      showSwitchAccount
      additionalButton={{ label: "Go to Home", href: "/" }}
    />
  );
}
