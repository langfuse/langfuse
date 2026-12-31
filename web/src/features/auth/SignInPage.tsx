/* eslint-disable no-nested-ternary, @repo/component-file-structure */
import { LangfuseWordmark } from "@/src/components/design-system/LangfuseWordmark/LangfuseWordmark";
import { Button } from "@/src/components/ui/button";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/src/components/ui/form";
import { Input } from "@/src/components/ui/input";
import { env } from "@/src/env.mjs";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  SiOkta,
  SiAuthentik,
  SiAuth0,
  SiClickhouse,
  SiAmazoncognito,
  SiKeycloak,
  SiGoogle,
  SiGitlab,
  SiGithub,
  SiWordpress,
} from "@langfuse/icons/si";
import { TbBrandAzure, TbBrandOauth } from "@langfuse/icons/tb";
import { signIn, useSession } from "next-auth/react";
import Link from "next/link";
import { useState, useEffect, useRef } from "react";
import { useForm } from "react-hook-form";
import * as z from "zod";
import { CloudPrivacyNotice } from "@/src/features/auth/components/CloudPrivacyNotice";
import { CloudRegionSwitch } from "@/src/features/auth/components/CloudRegionSwitch";
import { PasswordInput } from "@/src/components/design-system/fields/PasswordInput/PasswordInput";
import { Code, Key } from "@langfuse/icons";
import { useRouter } from "next/router";
import { reportError } from "@/src/utils/reportError";
import {
  isExpectedSignInError,
  isNextAuthMissingSignInUrlError,
  isJsonParseSyntaxError,
} from "@/src/features/auth/lib/expectedAuthErrors";
import { captureUnknownError } from "@/src/utils/captureUnknownError";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import useLocalStorage from "@/src/components/useLocalStorage";
import { AuthProviderButton } from "@/src/features/auth/components/AuthProviderButton";
import { cn } from "@/src/utils/tailwind";
import { useLangfuseCloudRegion } from "@/src/features/organizations/hooks";
import { getSafeRedirectPath, stripBasePath } from "@/src/utils/redirect";
import { Spinner } from "@/src/components/layouts/Spinner";
import {
  TurnstileWidget,
  type TurnstileWidgetHandle,
} from "@/src/features/auth/components/TurnstileWidget";
import { TURNSTILE_ACTIONS } from "@/src/features/auth/constants";

// The shared, intentionally-public demo identity created by the seed script
// (packages/shared/scripts/seeder/seed-postgres.ts) and posted in every
// preview PR comment (.github/workflows/preview-build.yml). Only used when
// NEXT_PUBLIC_PREVIEW_DEMO_AUTO_SIGN_IN is baked into the build.
const PREVIEW_DEMO_USER_EMAIL = "demo@langfuse.com";
const PREVIEW_DEMO_USER_PASSWORD = "password";

const credentialAuthForm = z.object({
  email: z.email(),
  password: z.string().min(8, {
    message: "Password must be at least 8 characters long",
  }),
});

// Also used in src/pages/auth/sign-up.tsx
export type PageProps = {
  authProviders: {
    credentials: boolean;
    google: boolean;
    github: boolean;
    githubEnterprise: boolean;
    gitlab: boolean;
    okta: boolean;
    authentik: boolean;
    onelogin: boolean;
    azureAd: boolean;
    auth0: boolean;
    clickhouseCloud: boolean;
    cognito: boolean;
    jumpcloud: boolean;
    keycloak:
      | {
          name: string;
        }
      | boolean;
    workos:
      | {
          organizationId: string;
        }
      | {
          connectionId: string;
        }
      | boolean;
    wordpress: boolean;
    custom:
      | {
          name: string;
        }
      | false;
    sso: boolean;
  };
  runningOnHuggingFaceSpaces: boolean;
  signUpDisabled: boolean;
  emailVerificationRequired: boolean;
};

// A client-side navigation whose props fetch fails (e.g. deploy skew) can
// mount the page with empty props despite the PageProps contract — fall back
// to "no providers" instead of crashing on `authProviders.sso`.
// Also used in src/pages/auth/sign-up.tsx
export const FALLBACK_AUTH_PROVIDERS: PageProps["authProviders"] = {
  credentials: false,
  google: false,
  github: false,
  githubEnterprise: false,
  gitlab: false,
  okta: false,
  authentik: false,
  onelogin: false,
  azureAd: false,
  auth0: false,
  clickhouseCloud: false,
  cognito: false,
  jumpcloud: false,
  keycloak: false,
  workos: false,
  wordpress: false,
  custom: false,
  sso: false,
};

type NextAuthProvider = NonNullable<Parameters<typeof signIn>[0]>;

// Also used in src/pages/auth/sign-up.tsx
export function SSOButtons({
  authProviders,
  action = "sign in",
  callbackUrl,
  lastUsedMethod,
  onProviderSelect,
}: {
  authProviders: PageProps["authProviders"];
  action?: "sign in" | "sign up";
  callbackUrl?: string;
  lastUsedMethod?: NextAuthProvider | null;
  onProviderSelect?: (provider: NextAuthProvider) => void;
}) {
  const capture = usePostHogClientCapture();
  const clickEvent =
    action === "sign up" ? "sign_up:button_click" : "sign_in:button_click";
  const [providerSigningIn, setProviderSigningIn] =
    useState<NextAuthProvider | null>(null);

  // Count available auth methods (including credentials if available)
  const availableProviders = Object.entries(authProviders).filter(
    ([name, enabled]) => enabled && name !== "sso", // sso is just a flag, not an actual provider
  );
  const hasMultipleAuthMethods = availableProviders.length > 1;
  const signInOptions = callbackUrl ? { callbackUrl } : undefined;

  const handleSignIn = (provider: NextAuthProvider) => {
    setProviderSigningIn(provider);
    capture(clickEvent, { provider });

    // Notify parent component about provider selection
    onProviderSelect?.(provider);

    (signInOptions ? signIn(provider, signInOptions) : signIn(provider))
      .then(() => {
        // do not reset loadingProvider here, as the page will reload
      })
      .catch((error) => {
        captureUnknownError("auth.signIn.provider", error, { provider });
        setProviderSigningIn(null);
      });
  };

  // Only show separator if credentials are enabled (for sign-in) or if action is sign-up (which always has the form)
  const showSeparator = authProviders.credentials || action !== "sign in";

  return (
    <>
      {/* any authprovider from props is enabled */}
      {Object.entries(authProviders).some(
        ([name, enabled]) => enabled && name !== "credentials",
      ) ? (
        <div>
          {showSeparator ? (
            action === "sign in" ? (
              <div className="border-border my-6 border-t"></div>
            ) : (
              <div className="text-muted-foreground my-6 text-center text-xs">
                or {action} with
              </div>
            )
          ) : null}
          <div className="flex flex-row flex-wrap items-center justify-center gap-2">
            {authProviders.google && (
              <AuthProviderButton
                icon={<SiGoogle size="base" __rawClassName="mr-3" />}
                label="Google"
                onClick={() => handleSignIn("google")}
                loading={providerSigningIn === "google"}
                showLastUsedBadge={
                  hasMultipleAuthMethods && lastUsedMethod === "google"
                }
              />
            )}
            {authProviders.github && (
              <AuthProviderButton
                icon={<SiGithub size="base" __rawClassName="mr-3" />}
                label="GitHub"
                onClick={() => handleSignIn("github")}
                loading={providerSigningIn === "github"}
                showLastUsedBadge={
                  hasMultipleAuthMethods && lastUsedMethod === "github"
                }
              />
            )}
            {authProviders.githubEnterprise && (
              <AuthProviderButton
                icon={<SiGithub size="base" __rawClassName="mr-3" />}
                label="GitHub Enterprise"
                onClick={() => handleSignIn("github-enterprise")}
                loading={providerSigningIn === "github-enterprise"}
                showLastUsedBadge={
                  hasMultipleAuthMethods &&
                  lastUsedMethod === "github-enterprise"
                }
              />
            )}
            {authProviders.gitlab && (
              <AuthProviderButton
                icon={<SiGitlab size="base" __rawClassName="mr-3" />}
                label="Gitlab"
                onClick={() => handleSignIn("gitlab")}
                loading={providerSigningIn === "gitlab"}
                showLastUsedBadge={
                  hasMultipleAuthMethods && lastUsedMethod === "gitlab"
                }
              />
            )}
            {authProviders.azureAd && (
              <AuthProviderButton
                icon={<TbBrandAzure size="base" __rawClassName="mr-3" />}
                label="Azure AD"
                onClick={() => handleSignIn("azure-ad")}
                loading={providerSigningIn === "azure-ad"}
                showLastUsedBadge={
                  hasMultipleAuthMethods && lastUsedMethod === "azure-ad"
                }
              />
            )}
            {authProviders.okta && (
              <AuthProviderButton
                icon={<SiOkta size="base" __rawClassName="mr-3" />}
                label="Okta"
                onClick={() => handleSignIn("okta")}
                loading={providerSigningIn === "okta"}
                showLastUsedBadge={
                  hasMultipleAuthMethods && lastUsedMethod === "okta"
                }
              />
            )}
            {authProviders.authentik && (
              <AuthProviderButton
                icon={<SiAuthentik size="base" __rawClassName="mr-3" />}
                label="Authentik"
                onClick={() => handleSignIn("authentik")}
                loading={providerSigningIn === "authentik"}
                showLastUsedBadge={
                  hasMultipleAuthMethods && lastUsedMethod === "authentik"
                }
              />
            )}
            {authProviders.onelogin && (
              <AuthProviderButton
                icon={<Key size="base" __rawClassName="mr-3" />}
                label="OneLogin"
                onClick={() => handleSignIn("onelogin")}
                loading={providerSigningIn === "onelogin"}
                showLastUsedBadge={
                  hasMultipleAuthMethods && lastUsedMethod === "onelogin"
                }
              />
            )}
            {authProviders.auth0 && (
              <AuthProviderButton
                icon={<SiAuth0 size="base" __rawClassName="mr-3" />}
                label="Auth0"
                onClick={() => handleSignIn("auth0")}
                loading={providerSigningIn === "auth0"}
                showLastUsedBadge={
                  hasMultipleAuthMethods && lastUsedMethod === "auth0"
                }
              />
            )}
            {authProviders.clickhouseCloud && (
              <AuthProviderButton
                icon={<SiClickhouse size="base" __rawClassName="mr-3" />}
                label="ClickHouse Cloud"
                onClick={() => handleSignIn("clickhouse-cloud")}
                loading={providerSigningIn === "clickhouse-cloud"}
                showLastUsedBadge={
                  hasMultipleAuthMethods &&
                  lastUsedMethod === "clickhouse-cloud"
                }
              />
            )}
            {authProviders.cognito && (
              <AuthProviderButton
                icon={<SiAmazoncognito size="base" __rawClassName="mr-3" />}
                label="Cognito"
                onClick={() => handleSignIn("cognito")}
                loading={providerSigningIn === "cognito"}
                showLastUsedBadge={
                  hasMultipleAuthMethods && lastUsedMethod === "cognito"
                }
              />
            )}
            {authProviders.jumpcloud && (
              <AuthProviderButton
                icon={<TbBrandOauth size="base" __rawClassName="mr-3" />}
                label="JumpCloud"
                onClick={() => handleSignIn("jumpcloud")}
                loading={providerSigningIn === "jumpcloud"}
                showLastUsedBadge={
                  hasMultipleAuthMethods && lastUsedMethod === "jumpcloud"
                }
              />
            )}
            {authProviders.keycloak && (
              <AuthProviderButton
                icon={<SiKeycloak size="base" __rawClassName="mr-3" />}
                label={
                  typeof authProviders.keycloak === "object"
                    ? authProviders.keycloak.name
                    : "Keycloak"
                }
                onClick={() => {
                  capture(clickEvent, { provider: "keycloak" });
                  onProviderSelect?.("keycloak");
                  signIn("keycloak", signInOptions);
                }}
                loading={providerSigningIn === "keycloak"}
                showLastUsedBadge={
                  hasMultipleAuthMethods && lastUsedMethod === "keycloak"
                }
              />
            )}
            {typeof authProviders.workos === "object" &&
              "connectionId" in authProviders.workos && (
                <AuthProviderButton
                  icon={<Code size="base" __rawClassName="mr-3" />}
                  label="WorkOS"
                  onClick={() => {
                    capture(clickEvent, { provider: "workos" });
                    onProviderSelect?.("workos");
                    signIn("workos", signInOptions, {
                      connection: (
                        authProviders.workos as { connectionId: string }
                      ).connectionId,
                    });
                  }}
                  loading={providerSigningIn === "workos"}
                  showLastUsedBadge={
                    hasMultipleAuthMethods && lastUsedMethod === "workos"
                  }
                />
              )}
            {typeof authProviders.workos === "object" &&
              "organizationId" in authProviders.workos && (
                <AuthProviderButton
                  icon={<Code size="base" __rawClassName="mr-3" />}
                  label="WorkOS"
                  onClick={() => {
                    capture(clickEvent, { provider: "workos" });
                    onProviderSelect?.("workos");
                    signIn("workos", signInOptions, {
                      organization: (
                        authProviders.workos as { organizationId: string }
                      ).organizationId,
                    });
                  }}
                  loading={providerSigningIn === "workos"}
                  showLastUsedBadge={
                    hasMultipleAuthMethods && lastUsedMethod === "workos"
                  }
                />
              )}
            {authProviders.workos === true && (
              <>
                <AuthProviderButton
                  icon={<Code size="base" __rawClassName="mr-3" />}
                  label="WorkOS (organization)"
                  onClick={() => {
                    const organization = window.prompt(
                      "Please enter your organization ID",
                    );
                    if (organization) {
                      capture(clickEvent, { provider: "workos" });
                      onProviderSelect?.("workos");
                      signIn("workos", signInOptions, {
                        organization,
                      });
                    }
                  }}
                  loading={providerSigningIn === "workos"}
                  showLastUsedBadge={
                    hasMultipleAuthMethods && lastUsedMethod === "workos"
                  }
                />
                <AuthProviderButton
                  icon={<Code size="base" __rawClassName="mr-3" />}
                  label="WorkOS (connection)"
                  onClick={() => {
                    const connection = window.prompt(
                      "Please enter your connection ID",
                    );
                    if (connection) {
                      capture(clickEvent, { provider: "workos" });
                      onProviderSelect?.("workos");
                      signIn("workos", signInOptions, {
                        connection,
                      });
                    }
                  }}
                  loading={providerSigningIn === "workos"}
                  showLastUsedBadge={
                    hasMultipleAuthMethods && lastUsedMethod === "workos"
                  }
                />
              </>
            )}
            {authProviders.wordpress && (
              <AuthProviderButton
                icon={<SiWordpress size="base" __rawClassName="mr-3" />}
                label="WordPress"
                onClick={() => handleSignIn("wordpress")}
                loading={providerSigningIn === "wordpress"}
                showLastUsedBadge={
                  hasMultipleAuthMethods && lastUsedMethod === "wordpress"
                }
              />
            )}
            {authProviders.custom && (
              <AuthProviderButton
                icon={<TbBrandOauth size="base" __rawClassName="mr-3" />}
                label={authProviders.custom.name}
                onClick={() => handleSignIn("custom")}
                loading={providerSigningIn === "custom"}
                showLastUsedBadge={
                  hasMultipleAuthMethods && lastUsedMethod === "custom"
                }
              />
            )}
          </div>
        </div>
      ) : null}
    </>
  );
}

/**
 * Redirect to HuggingFace Spaces auth page (/auth/hf-spaces) if running in an iframe on a HuggingFace host.
 * The iframe detection needs to happen client-side since window/document objects are not available during SSR.
 * @param runningOnHuggingFaceSpaces - whether the app is running on a HuggingFace spaces, needs to be checked server-side
 */
export function useHuggingFaceRedirect(runningOnHuggingFaceSpaces: boolean) {
  const router = useRouter();

  useEffect(() => {
    const isInIframe = () => {
      try {
        return window.self !== window.top;
      } catch {
        return true;
      }
    };

    if (
      runningOnHuggingFaceSpaces &&
      typeof window !== "undefined" &&
      isInIframe()
    ) {
      router.push("/auth/hf-spaces");
    }
  }, [router, runningOnHuggingFaceSpaces]);
}

const signInErrors = [
  {
    code: "OAuthAccountNotLinked",
    description:
      "Please sign in with the same provider (e.g. Google, GitHub, Azure AD, etc.) that you used to create this account.",
  },
];

async function clearMismatchedQueryEmail(
  router: ReturnType<typeof useRouter>,
  submittedEmail: string,
) {
  const queryEmail = router.query.email;
  const normalizedSubmitted = submittedEmail.trim().toLowerCase();
  const hasMismatch = Array.isArray(queryEmail)
    ? queryEmail.some(
        (value) => value.trim().toLowerCase() !== normalizedSubmitted,
      )
    : typeof queryEmail === "string" &&
      queryEmail.trim().toLowerCase() !== normalizedSubmitted;
  if (!hasMismatch) return;
  const { email: _ignored, ...restQuery } = router.query;
  await router.replace(
    { pathname: router.pathname || "/auth/sign-in", query: restQuery },
    undefined,
    { shallow: true },
  );
}

export default function SignInPage({
  authProviders = FALLBACK_AUTH_PROVIDERS,
  signUpDisabled,
  runningOnHuggingFaceSpaces,
}: PageProps) {
  const router = useRouter();
  useHuggingFaceRedirect(runningOnHuggingFaceSpaces);

  // handle NextAuth error codes: https://next-auth.js.org/configuration/pages#sign-in-page
  // Note: Next.js already URL-decodes router.query values, so do not decode
  // again here: a literal "%" in the message (e.g. "100% complete") makes
  // decodeURIComponent throw URIError and blanks the error page.
  const nextAuthError =
    typeof router.query.error === "string" ? router.query.error : null;
  const nextAuthErrorDescription =
    typeof router.query.error_description === "string"
      ? router.query.error_description
      : null;

  // Use error_description from IdP if available, otherwise use mapped error or error code
  const errorMessage = nextAuthErrorDescription
    ? nextAuthErrorDescription
    : (signInErrors.find((e) => e.code === nextAuthError)?.description ??
      nextAuthError);

  useEffect(() => {
    if (!nextAuthError) return;
    // Expected = user-caused or provider-transient outcomes the form already
    // renders: mapped codes, allowlisted codes (expectedAuthErrors.ts), and
    // IdP-described errors. They breadcrumb instead of capturing; anything
    // else (unknown codes, misconfig codes) is a real Sentry error.
    const expected =
      Boolean(nextAuthErrorDescription) ||
      signInErrors.some((e) => e.code === nextAuthError) ||
      isExpectedSignInError(nextAuthError);
    reportError(new Error(`Sign in error: ${nextAuthError}`), {
      area: "auth.signIn",
      expected,
      extra: { code: nextAuthError },
    });
  }, [nextAuthError, nextAuthErrorDescription]);

  const [credentialsFormError, setCredentialsFormError] = useState<
    string | null
  >(errorMessage);
  // Two-step login flow: ask for email first, detect SSO, then either redirect to SSO or reveal password field.
  // Skip this flow when no SSO is configured - show password field immediately
  const [showPasswordStep, setShowPasswordStep] = useState<boolean>(
    !authProviders.sso,
  );
  const [continueLoading, setContinueLoading] = useState<boolean>(false);
  const turnstileSiteKey = env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  const [turnstileToken, setTurnstileToken] = useState<string>();
  const turnstileRef = useRef<TurnstileWidgetHandle>(null);
  const [lastUsedAuthMethod, setLastUsedAuthMethod] =
    useLocalStorage<NextAuthProvider | null>(
      "langfuse_last_used_auth_method",
      null,
    );
  // The enterprise SSO step redirects before a password field is ever shown,
  // so the browser password manager has no credential to offer and the address
  // has to be retyped on every sign-in. Holds the last address that resolved to
  // an enterprise SSO provider; empty for every other outcome.
  const [lastUsedSsoEmail, setLastUsedSsoEmail] = useLocalStorage<string>(
    "langfuse_last_used_sso_email",
    "",
  );

  const capture = usePostHogClientCapture();
  const { isLangfuseCloud } = useLangfuseCloudRegion();

  // Count available auth methods to determine if we should show "Last used" badge
  const availableProviders = Object.entries(authProviders).filter(
    ([name, enabled]) => enabled && name !== "sso", // sso is just a flag, not an actual provider
  );
  const hasMultipleAuthMethods = availableProviders.length > 1;

  // Read query params for targetPath and email pre-population. A repeated
  // `?email=` arrives as an array; dropping it keeps the form default a string.
  const queryTargetPath = router.query.targetPath as string | undefined;
  const queryEmail = router.query.email;
  const emailParam = typeof queryEmail === "string" ? queryEmail : undefined;

  // Validate targetPath to prevent open redirect attacks
  const targetPath = queryTargetPath
    ? getSafeRedirectPath(queryTargetPath)
    : undefined;
  // Pass an explicit callbackUrl so OAuth/SSO never defaults back to
  // `/auth/sign-in?email=...` (which would look like an already-signed-in
  // mismatch when the provider authenticates a different address).
  const ssoCallbackUrl = targetPath ?? getSafeRedirectPath("/");

  // Credentials
  const credentialsForm = useForm({
    resolver: zodResolver(credentialAuthForm),
    defaultValues: {
      email: emailParam ?? "",
      password: "",
    },
  });

  // Restoring the remembered address is a browser-storage sync, not a render
  // derivation: the server render cannot see localStorage, and React skips
  // assigning `input.value` while hydrating, so a value folded into
  // `defaultValues` would leave the field looking empty. Only an untouched,
  // empty field is filled, which keeps `?email=` and anything already typed.
  useEffect(() => {
    if (!lastUsedSsoEmail) return;
    // An instance can drop its last SSO config after an address was
    // remembered. The resulting one-step form never runs the lookup that
    // would clear it, so discard it here instead of prefilling a sign-in
    // method the instance no longer offers.
    if (!authProviders.sso) {
      setLastUsedSsoEmail("");
      return;
    }
    if (credentialsForm.getValues("email")) return;
    credentialsForm.setValue("email", lastUsedSsoEmail);
  }, [
    authProviders.sso,
    credentialsForm,
    lastUsedSsoEmail,
    setLastUsedSsoEmail,
  ]);

  /** Reset-password link carrying the typed address for that page to prefill. */
  const typedEmail = credentialsForm.watch("email").trim();
  const resetPasswordHref = typedEmail
    ? `/auth/reset-password?email=${encodeURIComponent(typedEmail)}`
    : "/auth/reset-password";

  async function onCredentialsSubmit(
    values: z.infer<typeof credentialAuthForm>,
  ) {
    setCredentialsFormError(null);
    try {
      capture("sign_in:button_click", { provider: "email/password" });

      // Store credentials as the last used auth method before signing in
      setLastUsedAuthMethod("credentials");

      // Drop a mismatched `?email=` before signing in so the session refresh
      // triggered by `signIn` cannot race with `router.replace` below and make
      // `useAuthGuard` show the wrong-account prompt.
      await clearMismatchedQueryEmail(router, values.email);
      const result = await signIn("credentials", {
        email: values.email,
        password: values.password,
        callbackUrl: ssoCallbackUrl,
        redirect: false,
        turnstileToken,
      });
      if (result === undefined) {
        // next-auth's signIn() returns undefined when its providers fetch
        // failed (network drop, or the auth API unreachable/5xx — a transport
        // or server state the server owns, not an app failure here). It then
        // navigates to the error page itself; when the server is up, that
        // lands on /auth/error?error=undefined, which still captures.
        setCredentialsFormError("An unexpected error occurred.");
        reportError(new Error("Sign in result is undefined"), {
          area: "auth.signIn.credentials",
          expected: true,
        });
      } else if (!result.ok) {
        if (!result.error) {
          reportError(
            new Error(
              `Sign in result error is falsy, result: ${JSON.stringify(result)}`,
            ),
            { area: "auth.signIn.credentials" },
          );
        }
        setCredentialsFormError(
          result?.error ?? "An unexpected error occurred.",
        );
      } else {
        await router.replace(stripBasePath(ssoCallbackUrl));
      }
    } catch (error) {
      if (isNextAuthMissingSignInUrlError(error)) {
        // next-auth threw on a JSON body with no `url` (see
        // isNextAuthMissingSignInUrlError). Same class of failure as
        // signIn() returning undefined — show the form error, don't capture.
        reportError(error, {
          area: "auth.signIn.credentials",
          expected: true,
        });
      } else {
        captureUnknownError("auth.signIn.credentials", error);
      }
      setCredentialsFormError("An unexpected error occurred.");
    } finally {
      // The token was redeemed (or rejected) by this attempt either way.
      turnstileRef.current?.reset();
    }
  }

  // Auto sign-in for disposable preview deployments: the flag is baked only
  // into preview images (.github/workflows/preview-build.yml) whose seeded
  // demo login is shared and public anyway. `?autoSignIn=false` opts out,
  // e.g. to exercise the regular auth flows on a preview. NextAuth error
  // redirects land on this page, so an error in the query keeps the form
  // visible instead of silently signing in over it.
  const autoSignInParam = router.query.autoSignIn;
  const autoSignInOptedOut = Array.isArray(autoSignInParam)
    ? autoSignInParam.includes("false")
    : autoSignInParam === "false";
  const previewAutoSignInEnabled =
    env.NEXT_PUBLIC_PREVIEW_DEMO_AUTO_SIGN_IN === "true" &&
    authProviders.credentials &&
    !autoSignInOptedOut &&
    !nextAuthError &&
    // Auto sign-in has no captcha. When the site key is baked in, the form
    // below collects a login token instead of failing this request.
    !env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  const [previewAutoSignInPending, setPreviewAutoSignInPending] = useState(
    previewAutoSignInEnabled,
  );
  const previewAutoSignInAttempted = useRef(false);
  const sessionStatus = useSession().status;
  useEffect(() => {
    if (
      !previewAutoSignInEnabled ||
      previewAutoSignInAttempted.current ||
      sessionStatus === "loading"
    )
      return;
    previewAutoSignInAttempted.current = true;
    if (sessionStatus === "authenticated") {
      // already signed in — useAuthGuard navigates away from this page
      return;
    }
    // re-arm in case the flag flipped enabled after mount (query-only nav)
    setPreviewAutoSignInPending(true);
    clearMismatchedQueryEmail(router, PREVIEW_DEMO_USER_EMAIL)
      .then(() =>
        signIn("credentials", {
          email: PREVIEW_DEMO_USER_EMAIL,
          password: PREVIEW_DEMO_USER_PASSWORD,
          callbackUrl: ssoCallbackUrl,
          redirect: false,
        }),
      )
      .then((result) => {
        if (result?.ok) {
          router.replace(stripBasePath(ssoCallbackUrl)).catch(() => {});
          return;
        }
        setPreviewAutoSignInPending(false);
        setCredentialsFormError(
          result?.error ?? "Automatic preview sign-in failed.",
        );
      })
      .catch((error) => {
        if (isNextAuthMissingSignInUrlError(error)) {
          reportError(error, {
            area: "auth.signIn.previewAutoSignIn",
            expected: true,
          });
        } else {
          captureUnknownError("auth.signIn.previewAutoSignIn", error);
        }
        setPreviewAutoSignInPending(false);
        setCredentialsFormError("Automatic preview sign-in failed.");
      });
  }, [previewAutoSignInEnabled, router, sessionStatus, ssoCallbackUrl]);

  /**
   * First-step handler ("Continue" button).
   * 1. Validates email.
   * 2. Queries backend to see if a tenant-specific SSO provider is configured.
   *    ‑ If found: redirects to that provider immediately.
   *    ‑ Otherwise: reveals password input so the user can finish with credentials.
   * 3. Gracefully handles network errors and edge cases.
   */
  async function handleContinue() {
    setContinueLoading(true);
    setCredentialsFormError(null);
    credentialsForm.clearErrors();

    // Ensure email is valid before hitting the API
    const emailSchema = z.email();
    const email = emailSchema.safeParse(credentialsForm.getValues("email"));
    if (!email.success) {
      credentialsForm.setError("email", {
        message: "Invalid email address",
      });
      setContinueLoading(false);
      return;
    }

    // Extract domain and check whether SSO is configured for it
    const domain = email.data.split("@")[1]?.toLowerCase();

    try {
      const res = await fetch(
        `${env.NEXT_PUBLIC_BASE_PATH ?? ""}/api/auth/check-sso`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ domain }),
        },
      );

      if (res.ok) {
        // Enterprise SSO found – redirect straight away
        const { providerId } = await res.json();
        capture("sign_in:button_click", { provider: "sso_auto" });

        // Store the SSO provider as the last used auth method
        setLastUsedAuthMethod(providerId as NextAuthProvider);
        setLastUsedSsoEmail(email.data);

        signIn(providerId, { callbackUrl: ssoCallbackUrl });
        return; // stop further execution – page redirect expected
      }

      // No SSO – fall back to password step. 404 is the only answer that means
      // "this domain has no SSO provider"; any other failure status says
      // nothing about the domain, so it must not discard a remembered address.
      if (res.status === 404) {
        setLastUsedSsoEmail("");
      }
      setShowPasswordStep(true);
    } catch (error) {
      // JSON.parse of a non-JSON 200 (proxy/WAF HTML) is transport, not an
      // app bug — breadcrumb it. Unknown failures still capture.
      reportError(error, {
        area: "auth.signIn.checkSso",
        expected: isJsonParseSyntaxError(error),
        extra: { context: "auth.signIn.checkSso" },
      });
      setCredentialsFormError(
        "Unable to check SSO configuration. Please try again.",
      );
    } finally {
      setContinueLoading(false);
    }
  }

  if (previewAutoSignInEnabled && previewAutoSignInPending) {
    return <Spinner message={`Signing in as ${PREVIEW_DEMO_USER_EMAIL}`} />;
  }

  return (
    <div className="flex flex-1 flex-col py-6 sm:min-h-full sm:justify-center sm:px-6 sm:py-12 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md">
        <div className="mx-auto w-fit">
          <LangfuseWordmark />
        </div>
        <h2 className="text-primary mt-4 text-center text-2xl leading-9 font-bold tracking-tight">
          Sign in to your account
        </h2>
      </div>

      {isLangfuseCloud && <CloudRegionSwitch />}

      <div className="bg-card mt-14 rounded-lg px-6 py-10 shadow-sm sm:mx-auto sm:w-full sm:max-w-[480px] sm:px-10">
        <div className="space-y-6">
          {/* Email / (optional) password form – only when credentials auth is enabled */}
          {authProviders.credentials && (
            <div>
              <Form {...credentialsForm}>
                <form
                  className="space-y-6"
                  onSubmit={
                    showPasswordStep
                      ? credentialsForm.handleSubmit(onCredentialsSubmit)
                      : (e) => {
                          e.preventDefault();
                          handleContinue();
                        }
                  }
                >
                  {/* Email input – always visible */}
                  <FormField
                    control={credentialsForm.control}
                    name="email"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Email</FormLabel>
                        <FormControl>
                          <Input
                            placeholder="jsdoe@example.com"
                            allowPasswordManager
                            autoComplete="email"
                            {...field}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  {/* Password only shown once we know SSO is not configured */}
                  {showPasswordStep && (
                    <FormField
                      control={credentialsForm.control}
                      name="password"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>
                            Password{" "}
                            <Link
                              href={resetPasswordHref}
                              className="text-link hover:text-link-hover ml-1 text-xs"
                              tabIndex={-1}
                              title="What is this?"
                            >
                              (forgot password?)
                            </Link>
                          </FormLabel>
                          <FormControl>
                            <PasswordInput
                              allowPasswordManager
                              autoComplete="current-password"
                              autoFocus={authProviders.sso}
                              {...field}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  )}

                  {showPasswordStep && turnstileSiteKey && (
                    <TurnstileWidget
                      ref={turnstileRef}
                      siteKey={turnstileSiteKey}
                      action={TURNSTILE_ACTIONS.login}
                      onTokenChange={setTurnstileToken}
                    />
                  )}

                  {/* Primary action button */}
                  <Button
                    type="submit"
                    className="w-full"
                    loading={
                      showPasswordStep
                        ? credentialsForm.formState.isSubmitting
                        : continueLoading
                    }
                    disabled={
                      (showPasswordStep &&
                        Boolean(turnstileSiteKey) &&
                        !turnstileToken) ||
                      credentialsForm.watch("email") === "" ||
                      (showPasswordStep &&
                        credentialsForm.watch("password") === "")
                    }
                    data-testid="submit-email-password-sign-in-form"
                  >
                    {showPasswordStep ? "Sign in" : "Continue"}
                  </Button>
                </form>
              </Form>
              <div
                className={cn(
                  "text-muted-foreground mt-1 text-center text-xs",
                  hasMultipleAuthMethods && lastUsedAuthMethod === "credentials"
                    ? "block"
                    : "hidden",
                )}
              >
                Last used
              </div>
            </div>
          )}
          {credentialsFormError ? (
            <div className="text-destructive text-center text-sm font-bold">
              {credentialsFormError}
              <br />
              Contact support if this error is unexpected.{" "}
              {isLangfuseCloud &&
                "Make sure you are using the correct cloud data region."}
            </div>
          ) : null}
          <SSOButtons
            authProviders={authProviders}
            callbackUrl={ssoCallbackUrl}
            lastUsedMethod={lastUsedAuthMethod}
            onProviderSelect={setLastUsedAuthMethod}
          />
        </div>

        {!signUpDisabled &&
        env.NEXT_PUBLIC_SIGN_UP_DISABLED !== "true" &&
        authProviders.credentials ? (
          <p className="text-muted-foreground mt-10 text-center text-sm">
            No account yet?{" "}
            <Link
              href={`/auth/sign-up${router.asPath.includes("?") ? router.asPath.substring(router.asPath.indexOf("?")) : ""}`}
              className="text-link hover:text-link-hover font-bold"
            >
              Sign up
            </Link>
          </p>
        ) : null}
      </div>
      {isLangfuseCloud && (
        <p className="text-muted-foreground mt-6 text-center text-xs">
          Trouble signing into your account?{" "}
          <Link
            className="text-link hover:text-link-hover inline-block max-w-full truncate align-middle text-xs leading-normal font-bold"
            href="mailto:support@langfuse.com"
            title="Contact us"
            prefetch={false}
          >
            Contact us
          </Link>
        </p>
      )}
      {env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION !== undefined && (
        <CloudPrivacyNotice action="signing in" />
      )}
    </div>
  );
}
