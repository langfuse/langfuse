import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { showToast } from "@/src/features/notifications/showToast";
import type { RouterOutputs } from "@/src/utils/api";

/** The server silently skips the caller's own address, and members it cannot email. */
export function showInviteOutcome({
  invitedCount,
  notifiedCount,
}: RouterOutputs["aiGateway"]["inviteTeam"]) {
  if (invitedCount + notifiedCount === 0) {
    showToast({
      type: "INFO",
      analytics: { operation: "aiGateway.inviteTeam" },
      title: "Nobody was notified: the addresses you entered get no email.",
    });
    return;
  }
  // oxlint-disable-next-line typescript/no-deprecated -- Team invite emails sent after dialog closes.
  showSuccessToast({
    operation: "aiGateway.inviteTeam",
    title: "Team notified",
    description:
      invitedCount > 0
        ? "New people can create gateway keys once they join the organization."
        : "Members can now create their own gateway keys.",
  });
}
