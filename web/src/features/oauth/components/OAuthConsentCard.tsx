import { Check, X } from "@langfuse/icons";
import { type ReactNode } from "react";

import { Accordion } from "@/src/components/design-system/Accordion/Accordion";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { describeScope } from "@/src/features/oauth/scopes";

/** Permissions shown before the rest fold away. */
const VISIBLE_PERMISSIONS = 4;

const NEVER = [
  "Do more than your own role allows",
  "Manage members, API keys, SSO or billing",
];

type OAuthConsentCardProps = {
  clientName: string;
  verified: boolean;
  /** The host that published the client's metadata document, if it has one. */
  clientHost: string | null;
  redirectTarget: string;
  userEmail: string | null;
  /** What the client will be able to do at the picked access level. */
  scopes: string[];
  onDecide: (approve: boolean) => void;
  /** The answer being sent, or null while the user has not answered. */
  pending: "approve" | "deny" | null;
  /** False while the user still has to pick an organization. */
  canApprove: boolean;
  /** The organization and access pickers. */
  children: ReactNode;
  error: string | null;
};

function Permission({ allowed, text }: { allowed: boolean; text: string }) {
  const Icon = allowed ? Check : X;
  return (
    <li className="flex items-start gap-2">
      <span className="flex h-lh shrink-0 items-center">
        <Icon
          size="base"
          color={allowed ? "foreground" : "muted"}
          aria-hidden
        />
      </span>
      <span className={allowed ? undefined : "text-muted-foreground"}>
        {text}
      </span>
    </li>
  );
}

export function OAuthConsentCard({
  clientName,
  verified,
  clientHost,
  redirectTarget,
  userEmail,
  scopes,
  onDecide,
  pending,
  canApprove,
  children,
  error,
}: OAuthConsentCardProps) {
  const permissions = scopes.map(describeScope);
  const visible = permissions.slice(0, VISIBLE_PERMISSIONS);
  const folded = permissions.slice(VISIBLE_PERMISSIONS);
  const origin = `${clientHost ? `${clientHost} · ` : ""}returns to ${redirectTarget}`;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col items-center gap-2 text-center">
        <h1 className="text-primary ph-no-capture text-2xl leading-9 font-bold tracking-tight">
          Connect {clientName} to Langfuse
        </h1>
        {userEmail ? (
          <p className="text-muted-foreground ph-no-capture text-sm">
            Signed in as {userEmail}
          </p>
        ) : null}
      </div>

      <div className="bg-card flex flex-col gap-6 rounded-lg px-6 py-8 shadow-sm sm:px-10">
        <div className="ph-no-capture flex items-center gap-3">
          <div
            aria-hidden
            className="bg-muted text-foreground flex size-10 shrink-0 items-center justify-center rounded-md text-lg font-bold"
          >
            {clientName.charAt(0).toUpperCase()}
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold">{clientName}</span>
              {verified ? (
                <Badge color="success" text="Verified" />
              ) : (
                <Badge color="warning" text="Unverified" />
              )}
            </div>
            <span
              className="text-muted-foreground truncate text-sm"
              title={origin}
            >
              {origin}
            </span>
          </div>
        </div>

        {children}

        <div className="flex flex-col gap-2 text-sm">
          <h2 className="font-bold">It will be able to</h2>
          <ul className="flex flex-col gap-1.5">
            {visible.map((text) => (
              <Permission key={text} allowed text={text} />
            ))}
          </ul>
          {folded.length > 0 ? (
            <Accordion type="single" collapsible>
              <Accordion.Item value="more">
                <Accordion.Trigger size="sm">
                  {`and ${folded.length} more`}
                </Accordion.Trigger>
                <Accordion.Content>
                  <ul className="flex flex-col gap-1.5 pb-2">
                    {folded.map((text) => (
                      <Permission key={text} allowed text={text} />
                    ))}
                  </ul>
                </Accordion.Content>
              </Accordion.Item>
            </Accordion>
          ) : null}
          <h2 className="mt-2 font-bold">It will never</h2>
          <ul className="flex flex-col gap-1.5">
            {NEVER.map((text) => (
              <Permission key={text} allowed={false} text={text} />
            ))}
          </ul>
        </div>

        {error ? (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        ) : null}

        <div className="grid grid-cols-2 gap-3">
          <Button
            text="Cancel"
            variant="outline"
            shouldFill
            onClick={() => onDecide(false)}
            loading={pending === "deny"}
            disabled={pending !== null}
          />
          <Button
            text="Allow"
            shouldFill
            onClick={() => onDecide(true)}
            loading={pending === "approve"}
            disabled={pending !== null || !canApprove}
          />
        </div>
      </div>

      <p className="text-muted-foreground text-center text-xs">
        You can disconnect it at any time in the organization settings, under
        Connected applications.
      </p>
    </div>
  );
}
