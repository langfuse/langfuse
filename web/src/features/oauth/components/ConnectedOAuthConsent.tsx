import { useQuery } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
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

export function ConnectedOAuthConsent({
  uid,
  errorCode,
}: {
  uid: string;
  /** Set when a previous answer to this request failed. */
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
  const [submitted, setSubmitted] = useState(false);
  return (
    <Card>
      <form
        method="get"
        action={interactionUrl(uid)}
        onSubmit={() => setSubmitted(true)}
        className="flex flex-col gap-6 p-6"
      >
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold">Continue to {clientName}</h1>
          <p className="text-muted-foreground text-sm">
            You are signed in as {session.data?.user?.email ?? "your account"}.
          </p>
        </div>
        <div className="flex justify-end">
          <Button
            text="Continue"
            type="submit"
            loading={submitted}
            disabled={submitted}
          />
        </div>
      </form>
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
  const [projectId, setProjectId] = useState("");
  const needsProject = view.apiScopes.length > 0;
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
      decisionUrl={interactionUrl(uid, "decision")}
      projectId={needsProject ? projectId : null}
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
