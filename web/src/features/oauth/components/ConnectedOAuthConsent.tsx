import { useQuery } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import { useRouter } from "next/router";
import { useState } from "react";

import { Button } from "@/src/components/design-system/Button/Button";
import { Card } from "@/src/components/design-system/Card/Card";
import { Form } from "@/src/components/design-system/Form/Form";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { Spinner } from "@/src/components/design-system/Spinner/Spinner";
import { env } from "@/src/env.mjs";
import { OAuthConsentCard } from "@/src/features/oauth/components/OAuthConsentCard";
import { type InteractionView } from "@/src/features/oauth/server/interaction";
import { type InteractionErrorCode } from "@/src/features/oauth/server/interactionRoute";

const ERROR_MESSAGES: Record<InteractionErrorCode, string> = {
  expired:
    "This authorization request has expired or was opened in another browser. Return to the application and connect again.",
  forbidden: "Pick a project you have access to.",
  invalid: "The request was invalid. Try again.",
  failed: "Something went wrong. Try again.",
};

function errorMessage(code: unknown): string | null {
  if (typeof code !== "string") return null;
  return Object.hasOwn(ERROR_MESSAGES, code)
    ? ERROR_MESSAGES[code as InteractionErrorCode]
    : ERROR_MESSAGES.failed;
}

function interactionUrl(uid: string, step?: "details" | "decision"): string {
  const base = `${env.NEXT_PUBLIC_BASE_PATH ?? ""}/api/oauth/interaction/${encodeURIComponent(uid)}`;
  return step ? `${base}/${step}` : base;
}

async function fetchInteraction(uid: string): Promise<InteractionView> {
  const response = await fetch(interactionUrl(uid, "details"), {
    credentials: "same-origin",
  });
  const body = (await response.json().catch(() => null)) as
    | InteractionView
    | { error?: string }
    | null;
  if (!response.ok || !body || !("kind" in body)) {
    throw new Error(
      errorMessage(body && "error" in body ? body.error : "failed") ??
        ERROR_MESSAGES.failed,
    );
  }
  return body;
}

type Decision = { approve: true; projectId?: string } | { approve: false };

/** postDecision records the user's answer and returns where the browser goes next. */
async function postDecision(uid: string, decision: Decision): Promise<string> {
  const response = await fetch(interactionUrl(uid, "decision"), {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(decision),
  });
  const body = (await response.json().catch(() => null)) as {
    redirectTo?: string;
    error?: string;
  } | null;
  if (!response.ok || typeof body?.redirectTo !== "string") {
    throw new Error(errorMessage(body?.error) ?? ERROR_MESSAGES.failed);
  }
  return body.redirectTo;
}

export function ConnectedOAuthConsent({
  uid,
  errorCode,
}: {
  uid: string;
  /** Set when picking this request up again after sign-in failed. */
  errorCode: string | undefined;
}) {
  const interaction = useQuery({
    queryKey: ["oauth-interaction", uid],
    queryFn: () => fetchInteraction(uid),
    retry: false,
    refetchOnWindowFocus: false,
  });

  if (interaction.isError) {
    return (
      <p role="alert" className="text-destructive text-center text-sm">
        {interaction.error.message}
      </p>
    );
  }
  if (!interaction.data) {
    return (
      <div className="flex justify-center">
        <Spinner size="lg" variant="muted" />
      </div>
    );
  }
  if (interaction.data.kind === "login") {
    return (
      <ContinueAuthorization
        uid={uid}
        clientName={interaction.data.clientName}
      />
    );
  }
  return (
    <ConsentDecision
      uid={uid}
      view={interaction.data}
      error={errorMessage(errorCode)}
    />
  );
}

/** ContinueAuthorization picks the request up again after the user signed in to Langfuse. */
function ContinueAuthorization({
  uid,
  clientName,
}: {
  uid: string;
  clientName: string;
}) {
  const session = useSession();
  const router = useRouter();
  const [submitted, setSubmitted] = useState(false);
  return (
    <Card>
      <div className="flex flex-col gap-6 p-6">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold">Continue to {clientName}</h1>
          <p className="text-muted-foreground text-sm">
            You are signed in as {session.data?.user?.email ?? "your account"}.
          </p>
        </div>
        <div className="flex justify-end">
          <Button
            text="Continue"
            loading={submitted}
            onClick={async () => {
              setSubmitted(true);
              await router.push(interactionUrl(uid));
            }}
          />
        </div>
      </div>
    </Card>
  );
}

function ConsentDecision({
  uid,
  view,
  error,
}: {
  uid: string;
  view: Extract<InteractionView, { kind: "consent" }>;
  error: string | null;
}) {
  const session = useSession();
  const router = useRouter();
  const [projectId, setProjectId] = useState("");
  const [pending, setPending] = useState<"approve" | "deny" | null>(null);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const needsProject = view.apiScopes.length > 0;

  // Navigating, rather than following a redirect from a form post, keeps the
  // page's CSP form-action from blocking the way back to the application.
  // The router loads URLs that are not pages, like this one, in full.
  const decide = async (approve: boolean) => {
    setPending(approve ? "approve" : "deny");
    setDecisionError(null);
    let redirectTo: string;
    try {
      redirectTo = await postDecision(
        uid,
        approve
          ? { approve, projectId: needsProject ? projectId : undefined }
          : { approve },
      );
    } catch (decisionFailure) {
      setDecisionError(
        decisionFailure instanceof Error
          ? decisionFailure.message
          : ERROR_MESSAGES.failed,
      );
      setPending(null);
      return;
    }
    await router.push(redirectTo);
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
      clientName={view.clientName}
      redirectTarget={view.redirectTarget}
      scopes={[...view.oidcScopes, ...view.apiScopes]}
      onDecide={decide}
      pending={pending}
      canApprove={!needsProject || projectId !== ""}
      error={decisionError ?? error}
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
