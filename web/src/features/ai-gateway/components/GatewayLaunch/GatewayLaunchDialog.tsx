import { ArrowUpRight, Check } from "@langfuse/icons";
import Link from "next/link";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { Dialog, DialogContent, DialogTitle } from "@/src/components/ui/dialog";
import { GatewayFanOutDiagram } from "@/src/features/ai-gateway/components/GatewayFanOutDiagram/GatewayFanOutDiagram";
import diagramStyles from "@/src/features/ai-gateway/components/GatewayFanOutDiagram/gatewayFanOutDiagram.module.css";
import { GATEWAY_OVERVIEW_DOCS_URL } from "@/src/features/ai-gateway/constants/gatewayDocsUrls";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";
import { type GatewayLaunchState } from "@/src/features/ai-gateway/hooks/useGatewayLaunchEligibility";
import type { FeatureEnablementRequestState } from "@/src/features/feature-enablement-requests/hooks/useRequestFeatureFromAdmins";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { cn } from "@/src/utils/tailwind";

const copy = {
  admin: {
    title: "Govern all AI usage with Langfuse AI Gateway",
    lead: "Use Langfuse AI Gateway to record all AI calls in your organization, from coding agents or LLM apps. Every call becomes a Langfuse trace so you can learn from your usage, decrease spend and improve quality.",
    points: [
      "See AI spend as it happens, not when the invoice arrives",
      "Stop overspending with budgets per key, user, or team",
      "Decide which models each team can call",
      "Learn what your teams use AI for and what wastes money",
      "Keep agents running by balancing traffic and adding fallbacks",
    ],
    features: [
      "Open source",
      "BYOK",
      "Budgets",
      "Guardrails",
      "Model controls",
      "Fallbacks",
      "Routing",
      "+ more",
    ],
  },
  member: {
    title: "Get your own AI Gateway key",
    lead: "Access models across all connected providers with a single key you create yourself.",
    points: ["Create your own keys", "One key across all connected providers"],
    features: [] as string[],
  },
};

export type GatewayLaunchDialogProps = {
  organizationId: string;
  state: GatewayLaunchState;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  requestSetup?: FeatureEnablementRequestState;
};

export function GatewayLaunchDialog({
  organizationId,
  state,
  open,
  onOpenChange,
  requestSetup,
}: GatewayLaunchDialogProps) {
  const capture = usePostHogClientCapture();
  const { title, lead, points, features } =
    copy[state === "get-key" ? "member" : "admin"];

  const handleLearnMoreClick = () =>
    capture("ai_gateway_launch:dialog_learn_more_clicked", { state });
  const handleSetupClick = () =>
    capture("ai_gateway_launch:dialog_setup_clicked");
  const handleGetKeyClick = () =>
    capture("ai_gateway_launch:dialog_get_key_clicked");

  return (
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- design-system Dialog has no hero slot
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* eslint-disable-next-line @typescript-eslint/no-deprecated -- design-system Dialog has no hero slot */}
      <DialogContent
        className="max-w-160 overflow-visible"
        closeOnInteractionOutside
        overlayMode="subtle"
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden sm:rounded-lg">
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
            <div
              className={cn(
                "flex h-72 min-h-48 items-center justify-center overflow-hidden border-b px-8 py-4",
                diagramStyles.panel,
              )}
            >
              <div className="w-full max-w-md">
                <GatewayFanOutDiagram sources={[]} />
              </div>
            </div>
            <div className="flex shrink-0 flex-col gap-2 px-8 pt-6 pb-8">
              {/* eslint-disable-next-line @typescript-eslint/no-deprecated -- design-system Dialog has no hero slot */}
              <DialogTitle className="text-xl font-bold tracking-tight">
                {title}
              </DialogTitle>
              <p className="text-muted-foreground text-base leading-relaxed">
                {lead}
              </p>
              <ul className="text-muted-foreground mt-2 flex flex-col gap-1 text-sm">
                {points.map((point) => (
                  <li key={point} className="flex items-center gap-2">
                    <span className="text-dark-green flex">
                      <Check size="sm" color="inherit" aria-hidden="true" />
                    </span>
                    {point}
                  </li>
                ))}
              </ul>
              {features.length > 0 && (
                <ul
                  aria-label="Gateway features"
                  className="mt-3 flex flex-wrap gap-1.5"
                >
                  {features.map((feature) => (
                    <li key={feature} className="flex">
                      <Badge size="lg" text={feature} />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
          <div className="flex shrink-0 items-center justify-between border-t px-8 py-4">
            <Link
              href={GATEWAY_OVERVIEW_DOCS_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={handleLearnMoreClick}
              className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-sm"
            >
              Learn more
              <ArrowUpRight size="sm" aria-hidden="true" />
            </Link>
            <GatewayLaunchDialogAction
              organizationId={organizationId}
              state={state}
              onSetupClick={handleSetupClick}
              onGetKeyClick={handleGetKeyClick}
              requestSetup={requestSetup}
            />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function GatewayLaunchDialogAction({
  organizationId,
  state,
  onSetupClick,
  onGetKeyClick,
  requestSetup,
}: {
  organizationId: string;
  state: GatewayLaunchState;
  onSetupClick: () => void;
  onGetKeyClick: () => void;
  requestSetup?: FeatureEnablementRequestState;
}) {
  switch (state) {
    case "setup":
      return (
        <span onClick={onSetupClick}>
          <Button
            variant="primary"
            text="Set up gateway"
            href={buildGatewayPagePath(organizationId)}
          />
        </span>
      );
    case "get-key":
      return (
        <span onClick={onGetKeyClick}>
          <Button
            variant="primary"
            text="Get gateway key"
            href={buildGatewayPagePath(organizationId, "api-keys")}
          />
        </span>
      );
    case "ask-admin":
      if (requestSetup) {
        return (
          <Button
            variant="primary"
            text={requestSetup.label}
            loading={requestSetup.isPending}
            disabled={requestSetup.isRequested}
            onClick={requestSetup.request}
          />
        );
      }
      return (
        <p role="status" className="text-muted-foreground text-sm">
          Ask your admin to set it up.
        </p>
      );
  }
}
