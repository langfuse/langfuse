import { useQuery } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import { useRouter } from "next/router";
import { useState } from "react";

import { Form } from "@/src/components/design-system/Form/Form";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { Spinner } from "@/src/components/design-system/Spinner/Spinner";
import { env } from "@/src/env.mjs";
import { OAuthConsentCard } from "@/src/features/oauth/components/OAuthConsentCard";
import { type ConsentRequest } from "@/src/features/oauth/server/interaction";
import { type InteractionErrorCode } from "@/src/features/oauth/server/interactionRoute";

const ERROR_MESSAGES: Record<InteractionErrorCode, string> = {
  expired:
    "This authorization request has expired or was opened in another browser. Return to the application and connect again.",
  forbidden: "Pick a project you have access to.",
  invalid: "The request was invalid. Try again.",
  failed: "Something went wrong. Try again.",
};

function errorMessage(code: unknown): string {
  return typeof code === "string" && Object.hasOwn(ERROR_MESSAGES, code)
    ? ERROR_MESSAGES[code as InteractionErrorCode]
    : ERROR_MESSAGES.failed;
}

async function callInteraction<T>(
  uid: string,
  step: "details" | "decision",
  body?: unknown,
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
  const json = (await response.json().catch(() => null)) as
    | (T & { error?: undefined })
    | { error?: string }
    | null;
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
      <p role="alert" className="text-destructive text-center text-sm">
        {request.error.message}
      </p>
    );
  }
  if (!request.data) {
    return (
      <div className="flex justify-center">
        <Spinner size="lg" variant="muted" />
      </div>
    );
  }
  return <ConsentDecision uid={uid} request={request.data} />;
}

function ConsentDecision({
  uid,
  request,
}: {
  uid: string;
  request: ConsentRequest;
}) {
  const session = useSession();
  const router = useRouter();
  const [projectId, setProjectId] = useState("");
  const [pending, setPending] = useState<"approve" | "deny" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const needsProject = request.apiScopes.length > 0;

  const decide = async (approve: boolean) => {
    setPending(approve ? "approve" : "deny");
    setError(null);
    try {
      const { redirectTo } = await callInteraction<{ redirectTo: string }>(
        uid,
        "decision",
        approve && needsProject ? { approve, projectId } : { approve },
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

  const projectOptions = (session.data?.user?.organizations ?? [])
    .map((organization) => ({
      type: "group" as const,
      id: organization.id,
      label: organization.name,
      options: organization.projects
        .filter((project) => !project.deletedAt)
        .map((project) => ({ value: project.id, label: project.name })),
    }))
    .filter((group) => group.options.length > 0);

  return (
    <OAuthConsentCard
      clientName={request.clientName}
      firstParty={request.firstParty}
      clientHost={request.clientHost}
      redirectTarget={request.redirectTarget}
      scopes={[...request.oidcScopes, ...request.apiScopes]}
      onDecide={decide}
      pending={pending}
      canApprove={!needsProject || projectId !== ""}
      error={error}
    >
      {needsProject ? (
        <Form.Field
          label="Project"
          description="API access applies to this project only."
        >
          {(field) => (
            <SelectInput
              id={field.id}
              aria-describedby={field.inputDescribedById}
              value={projectId}
              onValueChange={setProjectId}
              options={projectOptions}
              placeholder="Select a project"
              search={{ placeholder: "Search projects" }}
              emptyMessage="You have no projects"
            />
          )}
        </Form.Field>
      ) : null}
    </OAuthConsentCard>
  );
}
