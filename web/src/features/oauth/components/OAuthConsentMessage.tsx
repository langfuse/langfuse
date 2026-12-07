import { type ReactNode } from "react";

import { Spinner } from "@/src/components/design-system/Spinner/Spinner";

import { OAuthPageShell } from "./OAuthPageShell";

/** OAuthConsentMessage is the consent page's loading, finished and error state, with an optional action below. */
export function OAuthConsentMessage(props: {
  title: string;
  description: string;
  isLoading: boolean;
  action?: ReactNode;
}) {
  return (
    <OAuthPageShell>
      <div className="flex flex-col items-center gap-4 py-4 text-center">
        {props.isLoading ? <Spinner size="xl" variant="muted" /> : null}
        <div className="flex flex-col gap-2">
          <h1 className="text-xl font-bold">{props.title}</h1>
          <p className="text-muted-foreground text-sm">{props.description}</p>
        </div>
        {props.action}
      </div>
    </OAuthPageShell>
  );
}
