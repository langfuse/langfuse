/* oxlint-disable no-implicit-coercion -- baseline before rule enablement */
import Page from "@/src/components/layouts/Page";
import { useRouter } from "next/router";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { Plus } from "@langfuse/icons";
import EvaluatorTable from "@/src/features/evals/components/EvaluatorTable";
import {
  getEvalsTabs,
  EVALS_TABS,
} from "@/src/features/navigation/utils/evals-tabs";
import { ActionButton } from "@/src/components/ActionButton";
import { api } from "@/src/utils/api";
import { useEntitlementLimit } from "@/src/features/entitlements/hooks";
import { RoleLockedPage } from "@/src/features/rbac/components/RoleLockedPage";
import { EvaluatorsOnboarding } from "@/src/components/onboarding/EvaluatorsOnboarding";
import { ManageDefaultEvalModel } from "@/src/features/evals/components/ManageDefaultEvalModel";
import { V4MigrationUpdateRequiredBadge } from "@/src/features/v4-migration/V4MigrationDelayBadge";

export default function EvaluatorsPage() {
  const router = useRouter();
  const projectId = router.query.projectId as string;

  const evaluatorLimit = useEntitlementLimit(
    "model-based-evaluations-count-evaluators",
  );
  const hasWriteAccess = useHasProjectAccess({
    projectId,
    scope: "evaluationRule:CUD",
  });

  const hasReadAccess = useHasProjectAccess({
    projectId,
    scope: "evaluationRule:read",
  });

  // Fetch counts of evaluator configs and templates
  const countsQuery = api.evals.counts.useQuery(
    {
      projectId,
    },
    {
      enabled: !!projectId,
      trpc: {
        context: {
          skipBatch: true,
        },
      },
    },
  );

  const showOnboarding =
    countsQuery.data?.configCount === 0 &&
    countsQuery.data?.templateCount === 0;

  if (!hasReadAccess) {
    return <RoleLockedPage />;
  }

  if (showOnboarding) {
    return (
      <Page
        headerProps={{
          title: "Evaluators",
          help: {
            description:
              "Configure a langfuse managed or custom evaluator to evaluate incoming traces.",
            href: "https://langfuse.com/docs/evaluation/evaluation-methods/llm-as-a-judge",
          },
        }}
        scrollable
      >
        <EvaluatorsOnboarding
          projectId={projectId}
          createEvaluatorAction={{
            label: "Create Evaluator",
            href: `/project/${projectId}/evals/legacy/new`,
          }}
        />
      </Page>
    );
  }

  return (
    <Page
      headerProps={{
        title: "Evaluators",
        titleBadges: <V4MigrationUpdateRequiredBadge />,
        help: {
          description:
            "Configure a langfuse managed or custom evaluator to evaluate incoming traces.",
          href: "https://langfuse.com/docs/evaluation/evaluation-methods/llm-as-a-judge",
        },
        tabsProps: {
          tabs: getEvalsTabs(projectId),
          activeTab: EVALS_TABS.CONFIGS,
        },
        actionButtonsRight: (
          <>
            <ManageDefaultEvalModel projectId={projectId} />
            <ActionButton
              hasAccess={hasWriteAccess}
              href={`/project/${projectId}/evals/legacy/new`}
              icon={<Plus size="base" color="default" />}
              trackingEventName="eval_config:new_form_open"
              variant="default"
              usageLimit={
                typeof evaluatorLimit === "number"
                  ? {
                      current: countsQuery.data?.configActiveCount ?? 0,
                      max: evaluatorLimit,
                    }
                  : undefined
              }
            >
              Set up evaluator
            </ActionButton>
          </>
        ),
        actionButtonsRightClassName: "justify-end",
      }}
    >
      <EvaluatorTable projectId={projectId} />
    </Page>
  );
}
