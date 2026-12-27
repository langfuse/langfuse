import { Plus } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";

/** Waits for the authoring capabilities: they decide which add dialog opens. */
export function DashboardBlocksAddControl({
  text,
  capabilitiesPending,
  onAdd,
}: {
  text: "Add widget" | "Add your first widget";
  capabilitiesPending: boolean;
  onAdd: () => void;
}) {
  if (capabilitiesPending)
    return <Button text={text} icon={Plus} loading disabled />;
  return <Button text={text} icon={Plus} onClick={onAdd} />;
}
