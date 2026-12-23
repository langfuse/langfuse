import { useQuery } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import { useRouter } from "next/router";
import { useMemo, useState } from "react";

import { Form } from "@/src/components/design-system/Form/Form";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { Spinner } from "@/src/components/design-system/Spinner/Spinner";
import { env } from "@/src/env.mjs";
import { OAuthConsentCard } from "@/src/features/oauth/components/OAuthConsentCard";
import { OAuthConsentError } from "@/src/features/oauth/components/OAuthConsentError";
import {
  GATEWAY_SCOPE,
  groupScopes,
  presetLevel,
  scopesForLevels,
} from "@/src/features/oauth/scopes";
import {
  type ConsentDecision,
  type ConsentRequest,
} from "@/src/features/oauth/server/interaction";
import { type InteractionErrorCode } from "@/src/features/oauth/server/interactionRoute";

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
  const groups = useMemo(() => groupScopes(request.scopes), [request.scopes]);
  // Read access by default: the user opts in to writes.
  const [levels, setLevels] = useState(() =>
    Object.fromEntries(groups.map((g) => [g.key, presetLevel(g, "read")])),
  );
  const [pending, setPending] = useState<"approve" | "deny" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const forGateway = request.scopes.includes(GATEWAY_SCOPE);
  const scopes = scopesForLevels(groups, levels);

  const organizationOptions = (session.data?.user?.organizations ?? []).map(
    (organization) => ({ value: organization.id, label: organization.name }),
  );
  // With a single organization there is nothing to pick.
  const organizationId =
    pickedOrganizationId ||
    (organizationOptions.length === 1 ? organizationOptions[0]!.value : "");
  const blockedReason = whyBlocked(organizationId, scopes);

  const decide = async (approve: boolean) => {
    setPending(approve ? "approve" : "deny");
    setError(null);
    try {
      const { redirectTo } = await callInteraction<{ redirectTo: string }>(
        uid,
        "decision",
        approve ? { approve, organizationId, scopes } : { approve: false },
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
    <OAuthConsentCard
      clientName={request.clientName}
      trust={request.trust}
      local={request.local}
      clientHost={request.clientHost}
      redirectTarget={request.redirectTarget}
      userEmail={session.data?.user?.email ?? null}
      groups={groups}
      levels={levels}
      onLevelsChange={setLevels}
      onDecide={decide}
      pending={pending}
      blockedReason={blockedReason}
      error={error}
    >
      <Form.Field
        label="Organization"
        description={
          forGateway
            ? "Gateway requests use this organization's models and count towards your budget there."
            : undefined
        }
      >
        {(field) => (
          // The closed select shows the picked organization's name.
          <div className="ph-no-capture">
            <SelectInput
              id={field.id}
              aria-describedby={field.inputDescribedById}
              value={organizationId}
              onValueChange={setOrganizationId}
              options={organizationOptions}
              noCapture
              placeholder="Select an organization"
              search={{ placeholder: "Search organizations" }}
              emptyMessage="You have no organizations"
            />
          </div>
        )}
      </Form.Field>
    </OAuthConsentCard>
  );
}
