"use client";

import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { DismissController } from "@/src/components/DismissController";
import { GatewayFeedbackCard } from "@/src/features/ai-gateway/components/GatewayFeedbackCard/GatewayFeedbackCard";
import {
  GatewayFeedbackDialog,
  type GatewayFeedbackFormValues,
} from "@/src/features/ai-gateway/components/GatewayFeedbackDialog/GatewayFeedbackDialog";
import { GATEWAY_FEEDBACK_DISMISS_ID } from "@/src/features/ai-gateway/constants/gatewayFeedback";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { api, reportTrpcErrorWithoutToast } from "@/src/utils/api";

export type GatewayFeedbackSidebarCardProps = {
  organizationId: string;
  pageSlug: string;
  mode: "feedback-form" | "book-call";
};

export function GatewayFeedbackSidebarCard({
  organizationId,
  pageSlug,
  mode,
}: GatewayFeedbackSidebarCardProps) {
  const capture = usePostHogClientCapture();
  const submitFeedbackMutation = api.aiGateway.submitFeedback.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-feedback"),
  });

  const handleDismissCard = () => {
    capture("ai_gateway:feedback_card_dismissed", {
      orgId: organizationId,
      pageSlug,
    });
  };

  const handleBookCallClick = () => {
    capture("ai_gateway:feedback_book_call_clicked", {
      orgId: organizationId,
      pageSlug,
    });
  };

  if (mode === "book-call") {
    const renderBookCallCard = ({ onDismiss }: { onDismiss: () => void }) => (
      <div className="px-2">
        <GatewayFeedbackCard
          mode="book-call"
          onDismiss={onDismiss}
          onBookCallClick={handleBookCallClick}
        />
      </div>
    );

    return (
      <DismissController
        id={GATEWAY_FEEDBACK_DISMISS_ID}
        family="callouts"
        onDismiss={handleDismissCard}
      >
        {renderBookCallCard}
      </DismissController>
    );
  }

  const handleDialogDismiss = () => {
    submitFeedbackMutation.reset();
  };

  const renderTrigger = ({ openDialog }: { openDialog: () => void }) => {
    const handleShareFeedback = () => {
      submitFeedbackMutation.reset();
      capture("ai_gateway:feedback_dialog_opened", {
        orgId: organizationId,
        pageSlug,
      });
      openDialog();
    };

    const renderCard = ({ onDismiss }: { onDismiss: () => void }) => (
      <div className="px-2">
        <GatewayFeedbackCard
          mode="feedback-form"
          onDismiss={onDismiss}
          onShareFeedback={handleShareFeedback}
        />
      </div>
    );

    return (
      <DismissController
        id={GATEWAY_FEEDBACK_DISMISS_ID}
        family="callouts"
        onDismiss={handleDismissCard}
      >
        {renderCard}
      </DismissController>
    );
  };

  const renderDialog = ({ closeDialog }: { closeDialog: () => void }) => {
    const handleSubmitFeedback = async (values: GatewayFeedbackFormValues) => {
      const trimmedMessage = values.message.trim();
      try {
        await submitFeedbackMutation.mutateAsync({
          orgId: organizationId,
          topics: values.topics,
          message: trimmedMessage.length > 0 ? trimmedMessage : undefined,
          pageSlug,
        });
      } catch {
        // Error state is rendered inline via submitFeedbackMutation.error.
        return;
      }

      capture("ai_gateway:feedback_submitted", {
        orgId: organizationId,
        pageSlug,
        topics: values.topics,
        topicCount: values.topics.length,
        hasNote: trimmedMessage.length > 0,
      });
      closeDialog();
      // oxlint-disable-next-line typescript/no-deprecated -- Feedback submitted after dialog closes.
      showSuccessToast({
        title: "Feedback sent",
        description: "Thanks — Tobias got your note.",
        operation: "gateway_feedback.submit",
      });
    };

    return (
      <GatewayFeedbackDialog
        isSubmitting={submitFeedbackMutation.isPending}
        errorMessage={submitFeedbackMutation.error?.message ?? null}
        onBookCallClick={handleBookCallClick}
        onSubmit={handleSubmitFeedback}
      />
    );
  };

  return (
    <DialogController
      onDismiss={handleDialogDismiss}
      renderDialog={renderDialog}
    >
      {renderTrigger}
    </DialogController>
  );
}
