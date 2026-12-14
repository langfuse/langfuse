import { useRouter } from "next/router";

import { CreateLLMApiKeyDialogController } from "@/src/features/public-api/components/CreateLLMApiKeyDialogController";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { api } from "@/src/utils/api";
import { selectVisit, useSetupVisitStore } from "../../store/setupVisitStore";
import type { NextStepLanding } from "../../tracingSetupAnalytics";
import { FirstTraceNextStep } from "../FirstTraceNextStep/FirstTraceNextStep";

/** The table's next step, where `useFirstTraceReceived` offers it: to the evaluator gallery, through a model connection when the project has none. */
export function ConnectedFirstTraceNextStep({
  projectId,
}: {
  projectId: string;
}) {
  const router = useRouter();
  const utils = api.useUtils();
  const capture = usePostHogClientCapture();
  const isDismissed = useSetupVisitStore(
    (store) => selectVisit(projectId)(store).isNextStepDismissed,
  );
  const setupPath = useSetupVisitStore((store) => {
    const { setup } = selectVisit(projectId)(store);
    return setup.step === "setup" ? setup.path : null;
  });
  const dismissNextStep = useSetupVisitStore(
    (store) => store.actions.dismissNextStep,
  );
  const openGallery = () =>
    router.push(`/project/${projectId}/evals?gallery=open`);

  // One read, on the click. A failed read goes to the gallery: its model picker handles a missing connection.
  const landingOnClick = (): Promise<NextStepLanding> =>
    utils.llmApiKey.effective.fetch({ projectId }).then(
      ({ data }) => (data.length > 0 ? "evaluatorGallery" : "modelConnection"),
      () => "evaluatorGallery",
    );

  const trackQuality = async (openConnectionDialog: () => void) => {
    dismissNextStep(projectId);
    const landing = await landingOnClick();
    capture("onboarding:tracing_next_step_clicked", { setupPath, landing });
    if (landing === "modelConnection") openConnectionDialog();
    else openGallery();
  };
  const dismiss = () => {
    dismissNextStep(projectId);
    capture("onboarding:tracing_next_step_dismissed", { setupPath });
  };

  return (
    // The controller outlives the pill: the click hides it, and the dialog it opens stays.
    <CreateLLMApiKeyDialogController
      owner={{ scope: "project", projectId }}
      onAfterSave={openGallery}
    >
      {({ openDialog }) =>
        isDismissed ? null : (
          <FirstTraceNextStep
            onTrackQuality={() => trackQuality(openDialog)}
            onDismiss={dismiss}
            onAfterLearnMoreClick={() =>
              capture("onboarding:tracing_next_step_learn_more_clicked", {
                setupPath,
              })
            }
          />
        )
      }
    </CreateLLMApiKeyDialogController>
  );
}
