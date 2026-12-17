import { useEffect, useRef, useState } from "react";
import { useSession } from "next-auth/react";

import { formatActionError } from "@/src/features/rbac/fns/formatActionError";
import {
  api,
  getTrpcErrorCode,
  reportNonTrpcError,
  reportTrpcError,
} from "@/src/utils/api";

const GENERIC_FORBIDDEN_MESSAGES = new Set([
  "Forbidden, user does not have access to this resource or action",
  "User does not have access to this resource or action",
  "You do not have access to delete organization members",
]);

function formatDeleteMembershipError(
  error: unknown,
  isCurrentUser: boolean,
): string {
  const fallback = isCurrentUser
    ? "Couldn't leave organization. Try again."
    : "Couldn't remove member. Try again.";

  if (
    getTrpcErrorCode(error) === "FORBIDDEN" &&
    error instanceof Error &&
    GENERIC_FORBIDDEN_MESSAGES.has(error.message.trim())
  ) {
    return isCurrentUser
      ? "You don't have permission to leave this organization."
      : "You don't have permission to remove this member.";
  }

  return formatActionError(error, fallback);
}

export function useDeleteOrgMembership({ orgId }: { orgId: string }) {
  const session = useSession();
  const utils = api.useUtils();
  const dialogSessionRef = useRef(0);
  const pendingSessionRef = useRef(0);
  const pendingIsCurrentUserRef = useRef(false);

  const [errorState, setErrorState] = useState<{
    orgId: string;
    message: string;
  } | null>(null);

  useEffect(() => {
    return () => {
      dialogSessionRef.current += 1;
    };
  }, []);

  const deleteMember = api.members.deleteMembership.useMutation({
    onSuccess: (data) => {
      if (data.userId === session.data?.user?.id) {
        session.update();
      }
      utils.members.invalidate();
    },
    onError: (error) => {
      const isInlineVisible =
        pendingSessionRef.current === dialogSessionRef.current;
      if (isInlineVisible) {
        setErrorState({
          orgId,
          message: formatDeleteMembershipError(
            error,
            pendingIsCurrentUserRef.current,
          ),
        });
      }
      reportTrpcError(error, "members", { showToast: !isInlineVisible });
    },
  });

  const handleDialogDismiss = () => {
    dialogSessionRef.current += 1;
    setErrorState(null);
    deleteMember.reset();
  };

  const deleteMembership = async ({
    orgMembershipId,
    isCurrentUser,
    onSuccess,
  }: {
    orgMembershipId: string;
    isCurrentUser: boolean;
    onSuccess: () => void;
  }) => {
    const requestSession = dialogSessionRef.current;
    pendingSessionRef.current = requestSession;
    pendingIsCurrentUserRef.current = isCurrentUser;
    setErrorState(null);

    try {
      await deleteMember.mutateAsync({
        orgId,
        orgMembershipId,
      });

      if (dialogSessionRef.current === requestSession) {
        dialogSessionRef.current += 1;
        onSuccess();
      }
    } catch (error) {
      reportNonTrpcError(error, "members");
    }
  };

  const error = errorState?.orgId === orgId ? errorState.message : null;

  return {
    deleteMembership,
    isPending: deleteMember.isPending,
    error,
    handleDialogDismiss,
  };
}
