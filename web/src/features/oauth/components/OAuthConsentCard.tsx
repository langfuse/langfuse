import { type ReactNode } from "react";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { Card } from "@/src/components/design-system/Card/Card";
import { describeScope } from "@/src/features/oauth/scopes";

type OAuthConsentCardProps = {
  clientName: string;
  /** Marks one of Langfuse's own applications as verified. */
  firstParty: boolean;
  /** The host that published the client's metadata document, if it has one. */
  clientHost: string | null;
  redirectTarget: string;
  scopes: string[];
  onDecide: (approve: boolean) => void;
  /** The answer being sent, or null while the user has not answered. */
  pending: "approve" | "deny" | null;
  /** False while the user still has to pick something, like a project. */
  canApprove: boolean;
  /** Where the user picks the organization that API scopes apply to. */
  children?: ReactNode;
  error: string | null;
};

export function OAuthConsentCard({
  clientName,
  firstParty,
  clientHost,
  redirectTarget,
  scopes,
  onDecide,
  pending,
  canApprove,
  children,
  error,
}: OAuthConsentCardProps) {
  return (
    <Card>
      <div className="flex flex-col gap-6 p-6">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold">
            Allow {clientName} to access Langfuse?
          </h1>
          {firstParty ? (
            <Badge color="success" text="Verified Langfuse application" />
          ) : null}
          {clientHost ? (
            <p className="text-muted-foreground text-sm">
              This application is described by {clientHost}.
            </p>
          ) : null}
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

        <div className="flex justify-end gap-2">
          <Button
            text="Deny"
            variant="outline"
            onClick={() => onDecide(false)}
            loading={pending === "deny"}
            disabled={pending !== null}
          />
          <Button
            text="Allow"
            onClick={() => onDecide(true)}
            loading={pending === "approve"}
            disabled={pending !== null || !canApprove}
          />
        </div>
      </div>
    </Card>
  );
}
