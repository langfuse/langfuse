import { useQuery } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import { useRouter } from "next/router";
import { useState } from "react";

import { Form } from "@/src/components/design-system/Form/Form";
import { Spinner } from "@/src/components/design-system/Spinner/Spinner";
import { env } from "@/src/env.mjs";
import { AccessPicker } from "@/src/features/oauth/components/AccessPicker";
import { ClientTrustNotice } from "@/src/features/oauth/components/ClientTrustNotice";
import { OAuthConsentCard } from "@/src/features/oauth/components/OAuthConsentCard";
import { OAuthConsentError } from "@/src/features/oauth/components/OAuthConsentError";
import { OrganizationPicker } from "@/src/features/oauth/components/OrganizationPicker";
import { PermissionList } from "@/src/features/oauth/components/PermissionList";
import { offersAccessChoice } from "@/src/features/oauth/components/permissionLevels";
import {
  describeScope,
  GATEWAY_SCOPE,
  groupScopes,
  presetLevel,
  scopesForLevels,
} from "@/src/features/oauth/scopes";
import {
  type ConsentDecision,
  type ConsentRequest,
} from "@/src/features/oauth/server/consent";
import { type InteractionErrorCode } from "@/src/features/oauth/server/http";

const ERROR_MESSAGES: Record<InteractionErrorCode, string> = {
  expired:
    "This authorization request has expired or was opened in another browser. Return to the application and connect again.",
  forbidden: "You do not have access to that. Pick another organization.",
  invalid: "The request was invalid. Try again.",
  failed: "Something went wrong. Try again.",
};

/** whyBlocked says what the user still has to do before authorizing, or null. */
function whyBlocked(organizationId: string, scopes: string[]): string | null {
  if (organizationId === "") return "Select an organization to continue";
  if (scopes.length === 0) return "Grant at least one permission";
  return null;
}

function errorMessage(code: unknown): string {
  return typeof code === "string" && Object.hasOwn(ERROR_MESSAGES, code)
    ? ERROR_MESSAGES[code as InteractionErrorCode]
    : ERROR_MESSAGES.failed;
}

async function callInteraction<T>(
  uid: string,
  step: "details" | "decision",
  body?: ConsentDecision,
): Promise<T> {
  const response = await fetch(
    `${env.NEXT_PUBLIC_BASE_PATH ?? ""}/api/oauth/interaction/${encodeURIComponent(uid)}/${step}`,
    body === undefined
      ? { credentials: "same-origin" }
      : {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  const json = (await response.json().catch(() => null)) as {
    error?: string;
  } | null;
  if (!response.ok || !json) throw new Error(errorMessage(json?.error));
  return json as T;
}

export function ConnectedOAuthConsent({ uid }: { uid: string }) {
  const request = useQuery({
    queryKey: ["oauth-consent", uid],
    queryFn: () => callInteraction<ConsentRequest>(uid, "details"),
    retry: false,
    refetchOnWindowFocus: false,
  });

  if (request.isError) {
    return (
      <OAuthConsentError
        title={
          request.error.message === ERROR_MESSAGES.expired
            ? "Request expired"
            : "Cannot continue"
        }
        message={request.error.message}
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
  const groups = groupScopes(request.scopes);
  // The gateway's scope is never requested together with others.
  const forGateway = request.scopes.includes(GATEWAY_SCOPE);
  // Read access by default: the user opts in to writes.
  const [levels, setLevels] = useState(() =>
    Object.fromEntries(groups.map((g) => [g.key, presetLevel(g, "read")])),
  );
  const [pending, setPending] = useState<"approve" | "deny" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const scopes = scopesForLevels(groups, levels);

  const organizations = (session.data?.user?.organizations ?? []).map(
    (organization) => ({ value: organization.id, label: organization.name }),
  );
  // With a single organization there is nothing to pick.
  const organizationId =
    pickedOrganizationId ||
    (organizations.length === 1 ? organizations[0]!.value : "");
  const blockedReason = whyBlocked(organizationId, scopes);

  const answer = async (decision: ConsentDecision) => {
    setPending(decision.approve ? "approve" : "deny");
    setError(null);
    try {
      const { redirectTo } = await callInteraction<{ redirectTo: string }>(
        uid,
        "decision",
        decision,
      );
      await router.push(redirectTo);
    } catch (decisionError) {
      setError(
        decisionError instanceof Error
          ? decisionError.message
          : ERROR_MESSAGES.failed,
      );
      setPending(null);
    }
  };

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
            description={
              forGateway
                ? "Gateway requests use this organization's models and count towards your budget there."
                : undefined
            }
          />
          {offersAccessChoice(groups) ? (
            <AccessPicker
              groups={groups}
              levels={levels}
              onLevelsChange={setLevels}
            />
          ) : null}
        </OAuthConsentCard.Body>
        {forGateway ? (
          <OAuthConsentCard.SinglePermission
            description={describeScope(GATEWAY_SCOPE)}
          />
        ) : (
          <PermissionList
            groups={groups}
            levels={levels}
            onLevelsChange={setLevels}
            disabled={pending !== null}
          />
        )}
        <OAuthConsentCard.Footer>
          <Form.Error message={error} announce />
          {request.trust === "verified" ? (
            <ClientTrustNotice.Verified clientName={request.clientName} />
          ) : null}
          <OAuthConsentCard.RedirectNotice
            redirectTarget={request.redirectTarget}
          />
          <OAuthConsentCard.Actions
            clientName={request.clientName}
            pending={pending}
            blockedReason={blockedReason}
            onAuthorize={() =>
              answer({ approve: true, organizationId, scopes })
            }
            onCancel={() => answer({ approve: false })}
          />
        </OAuthConsentCard.Footer>
      </OAuthConsentCard.Panel>
    </OAuthConsentCard>
  );
}
