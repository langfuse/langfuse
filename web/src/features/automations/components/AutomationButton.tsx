import { CountChip } from "@/src/components/design-system/CountChip/CountChip";
import { ActionButton } from "@/src/components/ActionButton";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { Zap } from "@langfuse/icons";
import { api } from "@/src/utils/api";
import { Spinner } from "@/src/components/design-system/Spinner/Spinner";

type AutomationButtonProps = {
  projectId: string;
};

export const AutomationButton = ({ projectId }: AutomationButtonProps) => {
  const hasAccess = useHasProjectAccess({
    projectId,
    scope: "automations:read",
  });

  const numberOfAutomations = api.automations.count.useQuery({
    projectId,
  });

  const numberIndicator = numberOfAutomations.isLoading ? (
    <span className="ml-1.5 inline-flex w-6 items-center justify-center rounded-sm bg-transparent px-1 text-xs">
      <Spinner size="xxs" />
    </span>
  ) : (
    <span className="ml-1.5 inline-flex w-6 -translate-y-px items-center justify-center @6xl:inline">
      <CountChip value={numberOfAutomations.data ?? ""} />
    </span>
  );

  return (
    <ActionButton
      href={`/project/${projectId}/automations`}
      icon={<Zap size="base" aria-hidden="true" />}
      hasAccess={hasAccess}
      title="Automations"
      variant="outline"
    >
      <span className="hidden md:ml-1 md:inline">
        Automations
        {numberIndicator}
      </span>
    </ActionButton>
  );
};
