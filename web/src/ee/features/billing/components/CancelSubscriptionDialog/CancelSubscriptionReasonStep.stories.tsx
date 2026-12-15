import { useForm } from "react-hook-form";
import { expect, fn } from "storybook/test";
import preview from "../../../../../../.storybook/preview";
import {
  type CancellationReason,
  cancellationReasons,
} from "@/src/ee/features/billing/utils/cancellationReasons";
import {
  type CancelSubscriptionFormValues,
  CancelSubscriptionReasonStep,
} from "./CancelSubscriptionReasonStep";

function ReasonStepExample({
  onAfterReasonPick,
}: {
  onAfterReasonPick: (reason: CancellationReason) => void;
}) {
  const { control } = useForm<CancelSubscriptionFormValues>({
    defaultValues: { reason: null, note: "" },
  });
  return (
    <div className="flex w-[30rem] flex-col gap-4 text-sm">
      <CancelSubscriptionReasonStep
        control={control}
        reasons={cancellationReasons}
        onAfterReasonPick={onAfterReasonPick}
      />
    </div>
  );
}

const meta = preview.meta({
  component: ReasonStepExample,
  args: { onAfterReasonPick: fn() },
});

export const NothingPicked = meta.story({});

export const NoteAfterAPick = meta.story({
  name: "(Test) The note appears once a reason is picked",
  play: async ({ canvas, args, userEvent }) => {
    await expect(canvas.queryByLabelText(/Anything to add/)).toBeNull();
    await userEvent.click(
      canvas.getByRole("radio", { name: "It costs too much" }),
    );
    await expect(args.onAfterReasonPick).toHaveBeenCalledWith("too_expensive");
    await expect(canvas.getByLabelText(/Anything to add/)).toBeVisible();
  },
});
