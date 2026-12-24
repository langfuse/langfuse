import { Link } from "@langfuse/icons";
import { type ReactNode } from "react";

import { Button } from "@/src/components/design-system/Button/Button";
import { LangfuseIcon } from "@/src/components/design-system/LangfuseIcon/LangfuseIcon";
import { type ClientTrust } from "@/src/features/oauth/server/consent";
import { cn } from "@/src/utils/tailwind";

/** OAuthConsentCard lays out the consent page and ends with where to disconnect later. */
function OAuthConsentCardRoot({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-4 wrap-anywhere">
      {children}
      <p className="text-muted-foreground text-center text-xs">
        Disconnect any time in Account settings → Connected applications.
      </p>
    </div>
  );
}

const TRUST_BADGES: Record<
  ClientTrust,
  { label: string; title: string; className: string }
> = {
  verified: {
    label: "Verified",
    title: "Langfuse knows who runs this application.",
    className: "bg-light-green text-dark-green",
  },
  langfuse: {
    label: "Langfuse app",
    title: "One of Langfuse's own apps, running on this device.",
    className: "bg-light-blue text-dark-blue",
  },
  unverified: {
    label: "Unverified",
    title: "Langfuse cannot confirm who runs this application.",
    className: "bg-light-yellow text-dark-yellow",
  },
};

/** Header names the client asking, the signed-in user, the client's publisher and what Langfuse knows of it. */
function Header({
  clientName,
  clientHost,
  trust,
  userEmail,
}: {
  clientName: string;
  /** The host that published the client's metadata document, if it has one. */
  clientHost: string | null;
  trust: ClientTrust;
  userEmail: string | null;
}) {
  const badge = TRUST_BADGES[trust];
  return (
    <div className="flex flex-col items-center gap-1.5 text-center">
      <div className="mb-1 flex items-center gap-2" aria-hidden>
        <div className="bg-card flex size-11 items-center justify-center rounded-xl border shadow-sm">
          <LangfuseIcon size={32} alt="" />
        </div>
        {trust === "langfuse" ? null : (
          <>
            <span className="text-muted-foreground flex">
              <Link size="sm" color="inherit" />
            </span>
            <div className="bg-muted text-foreground ph-no-capture flex size-11 items-center justify-center rounded-xl border text-base font-bold shadow-sm">
              {clientName.charAt(0).toUpperCase()}
            </div>
          </>
        )}
      </div>
      <h1 className="text-primary ph-no-capture text-xl font-bold tracking-tight">
        Authorize {clientName}
      </h1>
      <p className="text-muted-foreground ph-no-capture text-sm">
        {clientName} is requesting access to your Langfuse data.
      </p>
      <p className="text-muted-foreground ph-no-capture flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1 text-xs">
        {userEmail ? (
          <span className="text-foreground font-bold">{userEmail}</span>
        ) : null}
        {clientHost ? (
          <>
            <span aria-hidden>·</span>
            <span title="Publisher of the client">{clientHost}</span>
          </>
        ) : null}
        <span title={badge.title}>
          <span
            className={cn("rounded-sm px-1.5 py-0.5 text-xs", badge.className)}
          >
            {badge.label}
          </span>
        </span>
      </p>
    </div>
  );
}

/** Panel is the card below the header; its permission list scrolls when the window is short. */
function Panel({ children }: { children: ReactNode }) {
  return (
    <div className="bg-card flex max-h-[calc(100vh-17rem)] flex-col overflow-hidden rounded-lg border shadow-sm">
      {children}
    </div>
  );
}

function Body({ children }: { children: ReactNode }) {
  return <div className="flex shrink-0 flex-col gap-4 p-4">{children}</div>;
}

/** SinglePermission states the one thing a client asks for, when there are no levels to pick. */
function SinglePermission({ description }: { description: string }) {
  return (
    <div className="flex shrink-0 flex-col gap-1 border-t px-4 py-3">
      <h2 className="text-sm font-bold">Permission</h2>
      <p className="text-muted-foreground text-sm">{description}</p>
    </div>
  );
}

function Footer({ children }: { children: ReactNode }) {
  return (
    <div className="flex shrink-0 flex-col gap-3 border-t px-4 py-3">
      {children}
    </div>
  );
}

function RedirectNotice({ redirectTarget }: { redirectTarget: string }) {
  return (
    <p className="text-muted-foreground text-xs">
      Once you authorize, you will be redirected to{" "}
      <span className="text-foreground ph-no-capture font-bold break-all">
        {redirectTarget}
      </span>
      .
    </p>
  );
}

/** Actions answers the request; both buttons stay disabled while an answer is being sent. */
function Actions({
  clientName,
  pending,
  blockedReason,
  onAuthorize,
  onCancel,
}: {
  clientName: string;
  /** The answer being sent, or null while the user has not answered. */
  pending: "approve" | "deny" | null;
  /** Why the user cannot authorize yet, or null when they can. */
  blockedReason: string | null;
  onAuthorize: () => void;
  onCancel: () => void;
}) {
  const busy = pending !== null;
  return (
    // The Authorize button names the client.
    <div className="ph-no-capture flex items-center justify-end gap-2">
      {blockedReason ? (
        <span className="text-muted-foreground mr-auto text-xs">
          {blockedReason}
        </span>
      ) : null}
      <Button
        text="Cancel"
        variant="secondary"
        size="sm"
        onClick={onCancel}
        loading={pending === "deny"}
        disabled={busy}
      />
      <Button
        text={`Authorize ${clientName}`}
        size="sm"
        onClick={onAuthorize}
        loading={pending === "approve"}
        disabled={busy || blockedReason !== null}
      />
    </div>
  );
}

export const OAuthConsentCard = Object.assign(OAuthConsentCardRoot, {
  Header,
  Panel,
  Body,
  SinglePermission,
  Footer,
  RedirectNotice,
  Actions,
});
