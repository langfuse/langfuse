import { Switch } from "@/src/components/design-system/Switch/Switch";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { useEvalCapture } from "@/src/features/evals/v2/hooks/useEvalCapture";
import { getAnalyticsTargetObject } from "@/src/features/evals/v2/fns/getAnalyticsTargetObject";
import { api, type RouterOutputs } from "@/src/utils/api";
import { trpcErrorToast } from "@/src/utils/trpcErrorToast";
import { isLegacyEvalTarget } from "@/src/features/evals/utils/typeHelpers";

type Rule = RouterOutputs["evalsV2"]["rules"]["list"]["rules"][number];

export function RuleActiveSwitchCell({
  rule,
  projectId,
  hasWriteAccess,
}: {
  rule: Rule;
  projectId: string;
  hasWriteAccess: boolean;
}) {
  const capture = useEvalCapture();
  const utils = api.useUtils();
  const setEnabled = api.evalsV2.rules.setEnabled.useMutation({
    onError: (error) => trpcErrorToast(error, "evaluator_rule.status_update"),
    onSuccess: async (_result, variables) => {
      capture("evaluation_rules:status_change", {
        isEnabled: variables.enabled,
        ruleCount: 1,
        targetObject: getAnalyticsTargetObject(rule.targetObject),
      });
      await utils.evalsV2.rules.list.invalidate({ projectId });
    },
  });
  const onStatusChange = async (enabled: boolean) => {
    await setEnabled.mutateAsync({
      projectId,
      ruleId: rule.id,
      enabled,
    });
  };
  const isLegacy = isLegacyEvalTarget(rule.targetObject);
  const legacyDisabledReason =
    isLegacy && !rule.enabled
      ? "Legacy rules cannot be re-enabled because trace- and dataset-level evaluations are deprecated. Create an observation-based rule instead."
      : null;

  const switchControl = (
    <Switch
      color="green"
      checked={rule.enabled}
      disabled={
        !hasWriteAccess || Boolean(legacyDisabledReason) || setEnabled.isPending
      }
      aria-label={`${rule.enabled ? "Disable" : "Enable"} ${rule.name}`}
      onCheckedChange={(enabled) => {
        if (!hasWriteAccess) return;
        onStatusChange(enabled).catch(() => undefined);
      }}
    />
  );

  return (
    <div onClick={(event) => event.stopPropagation()}>
      {legacyDisabledReason ? (
        <Tooltip label={legacyDisabledReason} hoverableContent={false}>
          {({ getTriggerProps }) => (
            <span
              {...getTriggerProps()}
              className="inline-flex cursor-not-allowed [&>button]:pointer-events-none"
            >
              {switchControl}
            </span>
          )}
        </Tooltip>
      ) : (
        switchControl
      )}
    </div>
  );
}
