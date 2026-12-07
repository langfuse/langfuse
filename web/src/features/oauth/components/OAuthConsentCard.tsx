import { useId, useState, type ReactNode } from "react";

import { Button } from "@/src/components/design-system/Button/Button";
import { Card } from "@/src/components/design-system/Card/Card";
import { describeScope } from "@/src/features/oauth/scopes";

type OAuthConsentCardProps = {
  clientName: string;
  redirectTarget: string;
  scopes: string[];
  /** The decision endpoint; each answer is posted to it as a form. */
  decisionUrl: string;
  /** The project API scopes apply to, or null when none is needed. */
  projectId: string | null;
  /** Where the user picks the project that API scopes apply to. */
  children?: ReactNode;
  error: string | null;
};

export function OAuthConsentCard({
  clientName,
  redirectTarget,
  scopes,
  decisionUrl,
  projectId,
  children,
  error,
}: OAuthConsentCardProps) {
  const approveFormId = useId();
  const denyFormId = useId();
  const [submitted, setSubmitted] = useState<"approve" | "deny" | null>(null);

  return (
    <Card>
      <div className="flex flex-col gap-6 p-6">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold">
            Allow {clientName} to access Langfuse?
          </h1>
          <p className="text-muted-foreground text-sm">
            After you allow it, you are sent back to {redirectTarget}.
          </p>
        </div>

        {scopes.length > 0 ? (
          <div className="flex flex-col gap-2">
            <h2 className="text-sm font-bold">It will be able to</h2>
            <ul className="flex flex-col gap-1.5 text-sm">
              {scopes.map((scope) => (
                <li key={scope} className="flex items-baseline gap-2">
                  <span aria-hidden>•</span>
                  <span>
                    {describeScope(scope)}{" "}
                    <code className="text-muted-foreground text-xs">
                      {scope}
                    </code>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {children}

        {error ? (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        ) : null}

        <form
          id={approveFormId}
          method="post"
          action={decisionUrl}
          onSubmit={() => setSubmitted("approve")}
        >
          <input type="hidden" name="approve" value="true" />
          {projectId ? (
            <input type="hidden" name="projectId" value={projectId} />
          ) : null}
        </form>
        <form
          id={denyFormId}
          method="post"
          action={decisionUrl}
          onSubmit={() => setSubmitted("deny")}
        >
          <input type="hidden" name="approve" value="false" />
        </form>
        <div className="flex justify-end gap-2">
          <Button
            text="Deny"
            variant="outline"
            type="submit"
            form={denyFormId}
            loading={submitted === "deny"}
            disabled={submitted !== null}
          />
          <Button
            text="Allow"
            type="submit"
            form={approveFormId}
            loading={submitted === "approve"}
            disabled={submitted !== null || projectId === ""}
          />
        </div>
      </div>
    </Card>
  );
}
