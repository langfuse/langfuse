import { type Session } from "next-auth";
import { hasEntitlement } from "@/src/features/entitlements/server/hasEntitlement";

/** Only the organization's plan grants Microsoft Entra ID auth for Azure; Langfuse admins get no bypass. */
export function canUseAzureEntraId(
  target: { sessionUser: NonNullable<Session["user"]> } & (
    | { projectId: string }
    | { orgId: string }
  ),
): boolean {
  return Boolean(
    hasEntitlement({ ...target, entitlement: "azure-entra-id-auth" }),
  );
}
