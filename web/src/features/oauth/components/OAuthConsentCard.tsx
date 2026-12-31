import Link from "next/link";
import { type ReactNode } from "react";

import { Button } from "@/src/components/design-system/Button/Button";
import { Card } from "@/src/components/design-system/Card/Card";
import { LangfuseIcon } from "@/src/components/design-system/LangfuseIcon/LangfuseIcon";
import { type ClientTrust } from "@/src/features/oauth/server/consent";
import { accountSettingsPath } from "@/src/features/settings/accountSettingsPath";
import { cn } from "@/src/utils/tailwind";

/** OAuthConsentCard lays out the consent page and ends with where to revoke access later. */
function OAuthConsentCardRoot({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-4 wrap-anywhere">
      {children}
      <p className="text-muted-foreground text-center text-xs">
        Revoke access any time in{" "}
        <Link
          href={accountSettingsPath(undefined, "authorized-applications")}
          target="_blank"
          className="text-foreground underline"
        >
          Account settings → Authorized applications
        </Link>
        .
      </p>
    </div>
  );
}

function Logo() {
  return (
    <div
      className="bg-card mb-1 flex size-11 items-center justify-center rounded-xl border shadow-sm"
      aria-hidden
    >
      <LangfuseIcon size={32} alt="" />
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
      <Logo />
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

/** Panel is the card below the header. From the sm breakpoint it fits the window and its permission list scrolls; on phones it is as tall as its content and the page scrolls. */
function Panel({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col sm:max-h-[calc(100dvh-17rem)]">
      <Card layout="fill">{children}</Card>
    </div>
  );
}

function Body({ children }: { children: ReactNode }) {
  return <div className="flex shrink-0 flex-col gap-4 p-4">{children}</div>;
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
      <span className="text-foreground ph-no-capture font-bold wrap-anywhere">
        {redirectTarget}
      </span>
      .
    </p>
  );
}

/** Actions answers the request: full-width buttons, stacked on phones; both stay disabled while an answer is being sent. */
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
    <div className="ph-no-capture flex flex-col gap-2">
      {blockedReason ? (
        <span className="text-muted-foreground text-xs">{blockedReason}</span>
      ) : null}
      <div className="flex flex-col-reverse gap-2 sm:grid sm:grid-cols-2">
        <Button
          text="Cancel"
          variant="secondary"
          shouldFill
          onClick={onCancel}
          loading={pending === "deny"}
          disabled={busy}
        />
        <Button
          text={`Authorize ${clientName}`}
          shouldFill
          onClick={onAuthorize}
          loading={pending === "approve"}
          disabled={busy || blockedReason !== null}
        />
      </div>
    </div>
  );
}

export const OAuthConsentCard = Object.assign(OAuthConsentCardRoot, {
  Logo,
  Header,
  Panel,
  Body,
  Footer,
  RedirectNotice,
  Actions,
});
