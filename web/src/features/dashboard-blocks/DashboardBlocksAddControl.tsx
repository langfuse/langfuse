import { Plus } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";

/** Waits for the authoring capabilities: they decide which add dialog opens. */
export function DashboardBlocksAddControl({
  capabilitiesPending,
  onAdd,
}: {
  capabilitiesPending: boolean;
  onAdd: () => void;
}) {
  if (capabilitiesPending)
    return <Button text="Add widget" icon={Plus} loading disabled />;
  return <Button text="Add widget" icon={Plus} onClick={onAdd} />;
}
