import { useId, type ChangeEvent } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Calendar } from "@langfuse/icons";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { Textarea } from "@/src/components/design-system/fields/Textarea/Textarea";
import {
  GATEWAY_FEEDBACK_AVATAR_PATH,
  GATEWAY_FEEDBACK_BOOKING_URL,
  GATEWAY_FEEDBACK_MAX_MESSAGE_LENGTH,
  GATEWAY_FEEDBACK_TOPIC_IDS,
  GATEWAY_FEEDBACK_TOPICS,
  type GatewayFeedbackTopicId,
} from "@/src/features/ai-gateway/constants/gatewayFeedback";
import { cn } from "@/src/utils/tailwind";

// Swap to ArrowUpRight if external-link convention takes precedence over the mockup's calendar icon.
const BookCallIcon = Calendar;

const GatewayFeedbackFormSchema = z
  .object({
    topics: z
      .array(z.enum(GATEWAY_FEEDBACK_TOPIC_IDS))
      .max(GATEWAY_FEEDBACK_TOPIC_IDS.length),
    message: z
      .string()
      .max(
        GATEWAY_FEEDBACK_MAX_MESSAGE_LENGTH,
        `Keep your note under ${GATEWAY_FEEDBACK_MAX_MESSAGE_LENGTH} characters.`,
      ),
  })
  .refine(
    (values) => values.topics.length > 0 || values.message.trim().length > 0,
    {
      message: "Pick a topic or write a quick note before sending.",
      path: ["message"],
    },
  );

export type GatewayFeedbackFormValues = z.infer<
  typeof GatewayFeedbackFormSchema
>;

export type GatewayFeedbackDialogProps = {
  bookingUrl?: string;
  initialValues?: Partial<GatewayFeedbackFormValues>;
  isSubmitting: boolean;
  errorMessage: string | null;
  onBookCallClick?: () => void;
  onSubmit: (values: GatewayFeedbackFormValues) => void | Promise<void>;
};

export function GatewayFeedbackDialog({
  bookingUrl = GATEWAY_FEEDBACK_BOOKING_URL,
  initialValues,
  isSubmitting,
  errorMessage,
  onBookCallClick,
  onSubmit,
}: GatewayFeedbackDialogProps) {
  const formId = useId();
  const {
    watch,
    setValue,
    handleSubmit,
    formState: { errors },
  } = useForm<GatewayFeedbackFormValues>({
    resolver: zodResolver(GatewayFeedbackFormSchema),
    defaultValues: {
      topics: initialValues?.topics ?? [],
      message: initialValues?.message ?? "",
    },
  });

  const selectedTopics = watch("topics");
  const message = watch("message");
  const canSubmit = selectedTopics.length > 0 || message.trim().length > 0;

  const handleToggleTopic = (topicId: GatewayFeedbackTopicId) => {
    const nextTopics = selectedTopics.includes(topicId)
      ? selectedTopics.filter((id) => id !== topicId)
      : [...selectedTopics, topicId];
    setValue("topics", nextTopics, { shouldDirty: true, shouldValidate: true });
  };

  const handleMessageChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    setValue("message", event.target.value, {
      shouldDirty: true,
      shouldValidate: errors.message !== undefined,
    });
  };

  const handleFormSubmit = handleSubmit(onSubmit);

  return (
    <Dialog
      title="Share feedback"
      closeLabel="Cancel"
      closeOnInteractionOutside
      size="default"
      actions={[
        {
          id: "gateway-feedback-submit",
          type: "submit",
          form: formId,
          label: "Send feedback",
          loading: isSubmitting,
          disabled: !canSubmit,
        },
      ]}
    >
      <Dialog.Body>
        <div className="bg-muted flex items-center gap-3.5 rounded-lg px-4 py-3.5">
          <img
            src={GATEWAY_FEEDBACK_AVATAR_PATH}
            alt="Tobias"
            width={44}
            height={44}
            className="border-border ring-background size-11 shrink-0 rounded-full border object-cover ring-2"
          />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="text-foreground text-sm leading-snug font-bold">
              Rather talk it through?
            </span>
            <span className="text-muted-foreground text-xs leading-snug">
              15 minutes with Tobias, Gateway engineer
            </span>
          </div>
          <a
            href={bookingUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onBookCallClick}
            className="bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:ring-foreground/20 inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md px-3 text-sm whitespace-nowrap transition-colors focus-visible:ring-3 focus-visible:outline-hidden"
          >
            <BookCallIcon size="base" color="inherit" aria-hidden />
            Book a call
          </a>
        </div>

        <div className="flex items-center gap-3" role="separator">
          <div className="bg-border h-px flex-1" />
          <span className="text-muted-foreground text-xs">
            or leave a quick note
          </span>
          <div className="bg-border h-px flex-1" />
        </div>

        {errorMessage ? <Banner variant="error">{errorMessage}</Banner> : null}

        <form
          id={formId}
          onSubmit={handleFormSubmit}
          className="flex flex-col gap-4"
        >
          <div className="flex flex-col gap-2.5">
            <div className="flex items-baseline gap-1.5">
              <span className="text-foreground text-sm font-bold">
                What&apos;s missing?
              </span>
              <span className="text-muted-foreground text-sm">Pick any</span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {GATEWAY_FEEDBACK_TOPICS.map((topic) => (
                <TopicChip
                  key={topic.id}
                  topic={topic}
                  isSelected={selectedTopics.includes(topic.id)}
                  disabled={isSubmitting}
                  onToggle={handleToggleTopic}
                />
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex items-baseline gap-1.5">
              <span className="text-foreground text-sm font-bold">
                Anything else?
              </span>
              <span className="text-muted-foreground text-sm">Optional</span>
            </div>
            <Textarea
              aria-label="Anything else?"
              placeholder="E.g. which provider, auth method or workflow you need"
              value={message}
              disabled={isSubmitting}
              onChange={handleMessageChange}
            />
            {errors.message?.message ? (
              <p className="text-destructive text-xs">
                {errors.message.message}
              </p>
            ) : null}
          </div>
        </form>
      </Dialog.Body>
    </Dialog>
  );
}

function TopicChip({ topic, isSelected, disabled, onToggle }: TopicChipProps) {
  const handleClick = () => {
    onToggle(topic.id);
  };

  return (
    <button
      type="button"
      aria-pressed={isSelected}
      disabled={disabled}
      onClick={handleClick}
      className={cn(
        "focus-visible:ring-foreground/20 w-full rounded-full border px-4 py-2 text-left text-sm transition-colors focus-visible:ring-3 focus-visible:outline-hidden disabled:cursor-not-allowed disabled:opacity-50",
        isSelected
          ? "border-primary bg-primary text-primary-foreground hover:bg-primary/90"
          : "border-border bg-background text-foreground hover:bg-accent",
      )}
    >
      {topic.label}
    </button>
  );
}

type TopicChipProps = {
  topic: (typeof GATEWAY_FEEDBACK_TOPICS)[number];
  isSelected: boolean;
  disabled: boolean;
  onToggle: (topicId: GatewayFeedbackTopicId) => void;
};
