import { useState } from "react";
import { useRouter } from "next/router";
import { useSession } from "next-auth/react";

import { Button } from "@/src/components/design-system/Button/Button";
import { api, type RouterInputs } from "@/src/utils/api";

import { OAuthConsentCard, type OAuthConsentAccess } from "./OAuthConsentCard";
import { OAuthConsentMessage } from "./OAuthConsentMessage";

type AuthorizationRequest = RouterInputs["oauth"]["getAuthorizationRequest"];

const REQUEST_PARAMS = [
  "response_type",
  "client_id",
  "redirect_uri",
  "code_challenge",
  "code_challenge_method",
  "state",
  "scope",
  "resource",
] as const satisfies readonly (keyof AuthorizationRequest)[];

function readAuthorizationRequest(
  query: Record<string, string | string[] | undefined>,
): AuthorizationRequest {
  const request: AuthorizationRequest = {};
  for (const param of REQUEST_PARAMS) {
    const value = query[param];
    request[param] = Array.isArray(value) ? value[0] : value;
  }
  return request;
}

function decisionKind(decision: { approve: boolean }): "approve" | "deny" {
  return decision.approve ? "approve" : "deny";
}

/** ConnectedOAuthConsent runs the consent step of the OAuth authorize flow for the signed-in user. */
export function ConnectedOAuthConsent() {
  const router = useRouter();
  const { data: session } = useSession();
  const request = readAuthorizationRequest(router.query);
  const authorizationRequest = api.oauth.getAuthorizationRequest.useQuery(
    request,
    { enabled: router.isReady, retry: false },
  );
  const decide = api.oauth.decide.useMutation({
    // Redirect URIs are loopback or app-scheme URLs, which the router opens with a full navigation.
    onSuccess: ({ redirectUrl }) => router.push(redirectUrl),
  });
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(
    null,
  );
  const [selectedAccess, setSelectedAccess] =
    useState<OAuthConsentAccess | null>(null);

  const organizations = (session?.user?.organizations ?? []).map(
    (organization) => ({
      id: organization.id,
      name: organization.name,
      projects: organization.projects.map((project) => ({
        id: project.id,
        name: project.name,
      })),
    }),
  );
  const allProjects = organizations.flatMap(
    (organization) => organization.projects,
  );
  const projectId =
    selectedProjectId ?? (allProjects.length === 1 ? allProjects[0].id : null);

  if (!router.isReady || authorizationRequest.isPending) {
    return (
      <OAuthConsentMessage
        title="Checking the request"
        description="One moment..."
        isLoading
      />
    );
  }

  if (authorizationRequest.isError) {
    return (
      <OAuthConsentMessage
        title="Something went wrong"
        description={authorizationRequest.error.message}
        isLoading={false}
      />
    );
  }

  const data = authorizationRequest.data;
  if (data.kind === "invalid") {
    return (
      <OAuthConsentMessage
        title="Authorization error"
        description={`${data.message}. Return to the application and try connecting again.`}
        isLoading={false}
      />
    );
  }

  if (data.kind === "redirect") {
    return (
      <OAuthConsentMessage
        title="This request is no longer valid"
        description="Return to the application and try connecting again."
        isLoading={false}
        action={
          <Button
            text="Return to the application"
            variant="outline"
            href={data.redirectUrl}
          />
        }
      />
    );
  }

  if (decide.isSuccess) {
    return (
      <OAuthConsentMessage
        title={
          decisionKind(decide.variables.decision) === "approve"
            ? "Access granted"
            : "Access denied"
        }
        description={`You can close this tab and return to ${data.clientName}.`}
        isLoading={false}
      />
    );
  }

  const maxAccess = data.requestedAccess ?? "write";
  const access =
    maxAccess === "read"
      ? "read"
      : (selectedAccess ?? data.requestedAccess ?? "read");

  return (
    <OAuthConsentCard
      clientName={data.clientName}
      redirectTarget={data.redirectTarget}
      organizations={organizations}
      projectId={projectId}
      onProjectChange={setSelectedProjectId}
      maxAccess={maxAccess}
      access={access}
      onAccessChange={setSelectedAccess}
      pendingDecision={
        decide.isPending ? decisionKind(decide.variables.decision) : null
      }
      onApprove={() => {
        if (projectId === null) return;
        decide.mutate({
          request,
          decision: { approve: true, projectId, access },
        });
      }}
      onDeny={() => decide.mutate({ request, decision: { approve: false } })}
    />
  );
}
