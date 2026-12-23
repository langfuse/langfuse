import { Info, TriangleAlert } from "@langfuse/icons";

import { Callout } from "@/src/components/design-system/Callout/Callout";

/**
 * ClientTrustNotice says, above the consent form, why Langfuse cannot vouch
 * for the client and to continue only from a sign-in the user started. A
 * verified client gets ClientTrustNotice.Verified by the Authorize button.
 */
function ClientTrustNoticeRoot({
  trust,
  local,
  clientName,
  clientHost,
}: {
  trust: "langfuse" | "unverified";
  /** The code goes to a program on this device, which can claim any name. */
  local: boolean;
  clientName: string;
  /** The host that published the client's metadata document, if it has one. */
  clientHost: string | null;
}) {
  if (trust === "langfuse") {
    return (
      <Callout variant="info" align="top" icon={Info} actions={[]}>
        <p className="ph-no-capture">
          <span className="font-bold">{clientName}</span> is a Langfuse app
          running on this device. Continue only if you started this sign-in
          yourself.
        </p>
      </Callout>
    );
  }
  return (
    <Callout variant="warning" align="top" icon={TriangleAlert} actions={[]}>
      {local ? (
        <p className="ph-no-capture">
          This app identifies itself as{" "}
          <span className="font-bold">{clientName}</span>. Continue only if you
          started this sign-in from{" "}
          <span className="font-bold">{clientName}</span>.
        </p>
      ) : (
        <p className="ph-no-capture">
          Langfuse has not verified{" "}
          <span className="font-bold">{clientName}</span>
          {clientHost ? ` (published by ${clientHost})` : ""}. Continue only if
          you trust it and started this sign-in from it.
        </p>
      )}
    </Callout>
  );
}

function VerifiedClientNotice({ clientName }: { clientName: string }) {
  return (
    <p className="text-muted-foreground ph-no-capture text-xs">
      Continue only if you started this sign-in from{" "}
      <span className="text-foreground font-bold">{clientName}</span>.
    </p>
  );
}

export const ClientTrustNotice = Object.assign(ClientTrustNoticeRoot, {
  Verified: VerifiedClientNotice,
});
