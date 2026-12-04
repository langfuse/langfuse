import { type Session } from "next-auth";
import { SessionProvider } from "next-auth/react";
import { fn, userEvent, expect, waitFor } from "storybook/test";
import { EvalTemplateTypeEnum } from "@langfuse/shared";
import { OrganizationId, ProjectId, SystemRoleId } from "@langfuse/shared/rbac";

import { testFeatureFlags } from "@/src/__tests__/fixtures/feature-flags";
import { env } from "@/src/env.mjs";
import preview from "../../../../../../.storybook/preview";
import { EvaluatorRecommendedCard } from "./EvaluatorRecommendedCard";
import type { GalleryTemplate } from "../../types/templateGallery";

const STORYBOOK_ORG_ID = "storybook-org";
const STORYBOOK_PROJECT_ID = "storybook-project";

const traceEvalsSession: Session = {
  expires: "2999-01-01T00:00:00.000Z",
  policies: [
    [
      {
        id: "storybook-eval-read",
        tenantId: OrganizationId(STORYBOOK_ORG_ID),
        roleId: SystemRoleId("OWNER"),
        effect: "ALLOW",
        actions: ["evaluator:read"],
        resources: [ProjectId(STORYBOOK_PROJECT_ID)],
      },
    ],
  ],
  environment: {
    enableExperimentalFeatures: false,
    selfHostedInstancePlan: null,
  },
  user: {
    id: "storybook-user",
    canCreateOrganizations: false,
    featureFlags: testFeatureFlags(),
    organizations: [
      {
        id: STORYBOOK_ORG_ID,
        name: "Storybook organization",
        cloudConfig: undefined,
        plan: "cloud:hobby",
        metadata: {},
        aiFeaturesEnabled: true,
        aiTelemetryEnabled: false,
        projects: [
          {
            id: STORYBOOK_PROJECT_ID,
            name: "Storybook project",
            deletedAt: null,
            retentionDays: null,
            hasTraces: true,
            metadata: {},
            createdAt: "2026-01-01T00:00:00.000Z",
          },
        ],
      },
    ],
  },
};

const withTraceEvalsEnabled = {
  beforeEach: () => {
    const previousCloudRegion = env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
    Object.assign(env, { NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: "EU" });
    return () => {
      Object.assign(env, {
        NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: previousCloudRegion,
      });
    };
  },
  decorators: [
    (Story: () => React.ReactNode) => (
      <SessionProvider session={traceEvalsSession} refetchOnWindowFocus={false}>
        <Story />
      </SessionProvider>
    ),
  ],
  parameters: {
    nextjs: { router: { query: { projectId: STORYBOOK_PROJECT_ID } } },
  },
};

const template = {
  source: "managed",
  key: "chat-intent",
  name: "Classify chat intent",
  categories: ["conversation", "recommended"],
  icon: "message-square",
  description: "Classifies user questions into predefined intent buckets.",
  maintainer: "langfuse",
  previewScores: [{ name: "chat_intent", value: "billing_question" }],
  evaluator: {
    type: EvalTemplateTypeEnum.LLM_AS_JUDGE,
    promptMessages: [{ role: "user", content: "Classify {{input}}." }],
    variables: [{ name: "input", defaultMapping: { field: "input" } }],
    outputDefinition: {
      dataType: "CATEGORICAL",
      score: {
        description: "Intent.",
        categories: ["Billing", "Support"],
        shouldAllowMultipleMatches: false,
      },
      reasoning: { description: "One sentence." },
    },
  },
} satisfies GalleryTemplate;

const meta = preview.meta({ component: EvaluatorRecommendedCard });

export const Default = meta.story({
  args: { template, onSelect: fn() },
});

export const SelectsTemplate = meta.story({
  name: "(Test) Selects a recommended template",
  ...withTraceEvalsEnabled,
  args: { template, onSelect: fn() },
  play: async ({ canvas, args }) => {
    const card = canvas.getByRole("button", { name: /Classify chat intent/ });
    const observationLabel = canvas.getByText("Observation").parentElement;
    await expect(observationLabel).toHaveStyle({ opacity: "0" });
    await userEvent.tab();
    await waitFor(() => expect(observationLabel).toHaveStyle({ opacity: "1" }));
    await expect(canvas.queryByText("Trace")).not.toBeInTheDocument();
    await userEvent.click(card);
    await expect(args.onSelect).toHaveBeenCalledWith(template);
  },
});

export const TraceScope = meta.story({
  name: "(Test) Shows trace scope on hover or focus when trace evals are enabled",
  ...withTraceEvalsEnabled,
  args: {
    template: { ...template, target: "trace" as const },
    onSelect: fn(),
  },
  play: async ({ canvas }) => {
    const traceLabel = canvas.getByText("Trace").parentElement;
    await expect(traceLabel).toHaveStyle({ opacity: "0" });
    await userEvent.tab();
    await waitFor(() => expect(traceLabel).toHaveStyle({ opacity: "1" }));
    await expect(canvas.queryByText("Observation")).not.toBeInTheDocument();
  },
});
