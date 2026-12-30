import { useMutation, useQuery } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import { useRouter } from "next/router";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";

import { Form } from "@/src/components/design-system/Form/Form";
import { Spinner } from "@/src/components/design-system/Spinner/Spinner";
import { env } from "@/src/env.mjs";
import { AccessPicker } from "@/src/features/oauth/components/AccessPicker";
import { ClientTrustNotice } from "@/src/features/oauth/components/ClientTrustNotice";
import { OAuthConsentCard } from "@/src/features/oauth/components/OAuthConsentCard";
import { OAuthConsentError } from "@/src/features/oauth/components/OAuthConsentError";
import { OrganizationPicker } from "@/src/features/oauth/components/OrganizationPicker";
import { PermissionList } from "@/src/features/oauth/components/PermissionList";
import {
  GATEWAY_SCOPE,
  grantedScopes,
  groupSections,
  levelOf,
  type Levels,
} from "@/src/features/oauth/scopes";
import {
  type ConsentDecision,
  type ConsentRequest,
} from "@/src/features/oauth/server/consent";
import { type InteractionErrorCode } from "@/src/features/oauth/server/http";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";

const ERROR_MESSAGES: Record<InteractionErrorCode, string> = {
  expired:
    "This authorization request has expired or was opened in another browser. Return to the application and connect again.",
  forbidden: "You do not have access to that. Pick another organization.",
  invalid: "The request was invalid. Try again.",
  failed: "Something went wrong. Try again.",
};

const InteractionErrorSchema = z.object({
  error: z.enum([
    "expired",
    "forbidden",
    "invalid",
    "failed",
  ]) satisfies z.ZodType<InteractionErrorCode>,
});

const ConsentRequestSchema = z.object({
  clientName: z.string(),
  trust: z.enum(["verified", "langfuse", "unverified"]),
  local: z.boolean(),
  clientHost: z.string().nullable(),
  redirectTarget: z.string(),
  scopes: z.array(z.string()),
}) satisfies z.ZodType<ConsentRequest>;

const DecisionAnswerSchema = z.object({ redirectTo: z.string() });

class InteractionError extends Error {
  readonly code: InteractionErrorCode;

  constructor(code: InteractionErrorCode) {
    super(`The consent interaction failed: ${code}`);
    this.code = code;
  }
}

function errorCode(error: Error): InteractionErrorCode {
  return error instanceof InteractionError ? error.code : "failed";
}

function interactionUrl(uid: string, step: "details" | "decision") {
  return `${env.NEXT_PUBLIC_BASE_PATH ?? ""}/api/oauth/interaction/${encodeURIComponent(uid)}/${step}`;
}

async function readAnswer<T>(
  response: Response,
  schema: z.ZodType<T>,
): Promise<T> {
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new InteractionError(
      InteractionErrorSchema.safeParse(body).data?.error ?? "failed",
    );
  }
  const answer = schema.safeParse(body);
  if (!answer.success) throw new InteractionError("failed");
  return answer.data;
}

async function fetchConsentRequest(uid: string) {
  const response = await fetch(interactionUrl(uid, "details"), {
    credentials: "same-origin",
  });
  return readAnswer(response, ConsentRequestSchema);
}

async function sendDecision(uid: string, decision: ConsentDecision) {
  const response = await fetch(interactionUrl(uid, "decision"), {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(decision),
  });
  const { redirectTo } = await readAnswer(response, DecisionAnswerSchema);
  return redirectTo;
}

function answerOf(decision: ConsentDecision | null) {
  if (decision === null) return null;
  return decision.approve ? "approve" : "deny";
}

/** whyBlocked says what the user still has to do before authorizing, or null. */
function whyBlocked(
  organizationCount: number,
  organizationId: string,
  scopes: string[],
): string | null {
  if (organizationCount === 0) {
    return "Create or join an organization to continue";
  }
  if (organizationId === "") return "Select an organization to continue";
  if (scopes.length === 0) return "Grant at least one permission";
  return null;
}

export function ConnectedOAuthConsent({ uid }: { uid: string }) {
  const request = useQuery({
    queryKey: ["oauth-consent", uid],
    queryFn: () => fetchConsentRequest(uid),
    retry: false,
    refetchOnWindowFocus: false,
  });

  if (request.isError) {
    const code = errorCode(request.error);
    return (
      <OAuthConsentError
        title={code === "expired" ? "Request expired" : "Cannot continue"}
        message={ERROR_MESSAGES[code]}
      />
    );
  }
  if (!request.data) {
    return (
      <div className="flex justify-center">
        <Spinner size="lg" variant="muted" />
      </div>
    );
  }
  return <ConsentForm uid={uid} request={request.data} />;
}

function ConsentForm({
  uid,
  request,
}: {
  uid: string;
  request: ConsentRequest;
}) {
  const session = useSession();
  const router = useRouter();
  const [pickedOrganizationId, setOrganizationId] = useState("");
  const [levels, setLevels] = useState<Levels>({});
  // Set in the click handler, so a double click finds the buttons disabled.
  const [answer, setAnswer] = useState<ConsentDecision | null>(null);
  const decide = useMutation({
    mutationFn: (decision: ConsentDecision) => sendDecision(uid, decision),
    onSuccess: (redirectTo) => router.push(redirectTo),
    onError: () => setAnswer(null),
  });
  const send = (decision: ConsentDecision) => {
    setAnswer(decision);
    decide.mutate(decision);
  };

  const sections = groupSections(request.scopes);
  const scopes = sections.flatMap((section) =>
    grantedScopes(section, levelOf(levels, section)),
  );
  const organizations = (session.data?.user?.organizations ?? []).map(
    (organization) => ({ value: organization.id, label: organization.name }),
  );
  const capture = usePostHogClientCapture();
  const funnel = {
    clientTrust: request.trust,
    requestedScopeCount: request.scopes.length,
    organizationCount: organizations.length,
  };
  const hasCapturedViewRef = useRef(false);
  useEffect(() => {
    if (hasCapturedViewRef.current) return;
    hasCapturedViewRef.current = true;
    capture("oauth_consent:view", funnel);
  });
  // With a single organization there is nothing to pick.
  const organizationId =
    pickedOrganizationId ||
    (organizations.length === 1 ? organizations[0].value : "");
  // The answer stays pending while the browser follows the redirect.
  const pending = answerOf(answer);

  return (
    <OAuthConsentCard>
      <OAuthConsentCard.Header
        clientName={request.clientName}
        clientHost={request.clientHost}
        trust={request.trust}
        userEmail={session.data?.user?.email ?? null}
      />
      <OAuthConsentCard.Panel>
        <OAuthConsentCard.Body>
          {request.trust === "verified" ? null : (
            <ClientTrustNotice
              trust={request.trust}
              local={request.local}
              clientName={request.clientName}
              clientHost={request.clientHost}
            />
          )}
          <OrganizationPicker
            organizations={organizations}
            value={organizationId}
            onValueChange={setOrganizationId}
            canCreateOrganizations={
              session.data?.user?.canCreateOrganizations ?? false
            }
            description={
              request.scopes.includes(GATEWAY_SCOPE)
                ? "Gateway requests use this organization's models and count towards your budget there."
                : undefined
            }
          />
          {sections.some((section) => section.scopes.write.length > 0) ? (
            <AccessPicker
              sections={sections}
              levels={levels}
              onLevelsChange={setLevels}
              disabled={pending !== null}
            />
          ) : null}
        </OAuthConsentCard.Body>
        <PermissionList
          sections={sections}
          levels={levels}
          onLevelsChange={setLevels}
          disabled={pending !== null}
        />
        <OAuthConsentCard.Footer>
          <Form.Error
            message={
              decide.isError ? ERROR_MESSAGES[errorCode(decide.error)] : null
            }
            announce
          />
          <OAuthConsentCard.RedirectNotice
            redirectTarget={request.redirectTarget}
          />
          <OAuthConsentCard.Actions
            clientName={request.clientName}
            pending={pending}
            blockedReason={whyBlocked(
              organizations.length,
              organizationId,
              scopes,
            )}
            onAuthorize={() => {
              capture("oauth_consent:approve", {
                ...funnel,
                grantedScopeCount: scopes.length,
              });
              send({ approve: true, organizationId, scopes });
            }}
            onCancel={() => {
              capture("oauth_consent:deny", funnel);
              send({ approve: false });
            }}
          />
        </OAuthConsentCard.Footer>
      </OAuthConsentCard.Panel>
    </OAuthConsentCard>
  );
}
