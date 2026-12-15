import { LangfuseConflictError } from "@langfuse/shared";
import { logger, traceException } from "@langfuse/shared/src/server";

import {
  getSfdcService,
  type SetUserRoleInput,
  type SfdcService,
} from "@/src/ee/features/sfdc-sync/server/sfdcService";
import { EntitlementLimitExceededError } from "@/src/features/entitlements/server/hasEntitlementLimit";
import {
  authorizeMemberInvite,
  inviteMember,
  MemberInviteError,
} from "@/src/features/rbac/server/inviteOrganizationMember";

type MemberInviteFailureReason =
  | "already_member"
  | "pending_invite"
  | "seat_limit"
  | "other";

type InviteMemberParams = Parameters<typeof inviteMember>[0];
type InvitationEmail = Parameters<InviteMemberParams["sendInvitationEmail"]>[0];

/** Trims, lower-cases and dedupes addresses, as invitations store them. */
export function normalizeInviteEmails(emails: string[]) {
  const normalized = emails.map((email) => email.trim().toLowerCase());
  return [...new Set(normalized)].filter((email) => email.length > 0);
}

/**
 * Invites several emails with one set of roles. The request is authorized
 * once; each email then succeeds or fails on its own, in order, so earlier
 * invitations stay when a later one hits the seat limit.
 */
export async function inviteOrganizationMembers({
  ctx,
  input: { emails, ...roles },
  sendInvitationEmail,
}: {
  ctx: InviteMemberParams["ctx"];
  input: Omit<InviteMemberParams["input"], "email"> & { emails: string[] };
  sendInvitationEmail: InviteMemberParams["sendInvitationEmail"];
}) {
  const target = await authorizeMemberInvite({ ctx, input: roles });
  const sfdcUserRoles: SetUserRoleInput[] = [];
  const invitationEmails: InvitationEmail[] = [];
  const result = {
    invited: [] as string[],
    added: [] as string[],
    // Existing members who only gained a project role: no email goes to them.
    addedToProject: [] as string[],
    failed: [] as Array<{ email: string; reason: MemberInviteFailureReason }>,
  };
  // One at a time, so each address's result stands on its own.
  for (const email of emails) {
    try {
      const outcome = await inviteMember({
        ctx,
        target,
        input: { ...roles, email },
        source: "members",
        sendInvitationEmail: async (email) => {
          invitationEmails.push(email);
        },
        syncSfdcUserRole: async (input) => {
          sfdcUserRoles.push(input);
        },
      });
      result[outcome].push(email);
    } catch (error) {
      const reason = getFailureReason(error);
      // One address failing must not fail the others, so an unexpected error is
      // reported here instead of surfacing as the request's 5xx.
      if (reason === "other") {
        logger.error("Failed to invite an organization member", {
          orgId: roles.orgId,
          error,
        });
        traceException(error);
      }
      result.failed.push({ email, reason });
    }
  }
  // Not awaited: the response doesn't wait for SFDC; failures are logged inside.
  syncSfdcUserRolesInBackground(getSfdcService(), sfdcUserRoles);
  await sendInvitationEmails(
    invitationEmails,
    sendInvitationEmail,
    roles.orgId,
  );

  return result;
}

/**
 * Sends every email at once after the list is written, so one slow send doesn't hold the
 * others; a send that fails is logged, and its invitation stands.
 */
async function sendInvitationEmails(
  emails: InvitationEmail[],
  send: InviteMemberParams["sendInvitationEmail"],
  orgId: string,
) {
  const results = await Promise.allSettled(emails.map((email) => send(email)));
  const errors = results.flatMap((result) =>
    result.status === "rejected" ? [result.reason] : [],
  );
  if (errors.length === 0) return;
  logger.error(
    `Sent ${emails.length - errors.length}/${emails.length} invitation emails`,
    { orgId, errors },
  );
}

function getFailureReason(error: unknown): MemberInviteFailureReason {
  if (error instanceof MemberInviteError) return error.reason;
  if (error instanceof LangfuseConflictError) return "already_member";
  if (error instanceof EntitlementLimitExceededError) return "seat_limit";
  return "other";
}

/**
 * Each sync is a Mulesoft round trip of seconds, so a long list would hold
 * the response for minutes. They run in the background instead; each sync
 * logs its own delivery failure, and the batch logs how many weren't synced.
 */
export async function syncSfdcUserRolesInBackground(
  sfdc: SfdcService | null,
  inputs: SetUserRoleInput[],
) {
  if (!sfdc || inputs.length === 0) return;
  const results = await Promise.allSettled(
    inputs.map((input) => sfdc.setUserRole(input)),
  );
  // `setUserRole` resolves false on a skip or a failed delivery; it isn't meant to reject.
  const notSynced = results.filter(
    (result) => result.status === "rejected" || !result.value,
  );
  if (notSynced.length === 0) return;
  logger.error(
    `Synced ${inputs.length - notSynced.length}/${inputs.length} invited members to SFDC`,
    {
      orgId: inputs[0]?.orgId,
      errors: notSynced.flatMap((result) =>
        result.status === "rejected" ? [result.reason] : [],
      ),
    },
  );
}
