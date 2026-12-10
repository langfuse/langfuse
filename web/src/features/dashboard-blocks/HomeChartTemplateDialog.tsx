import {
  flattenMultiQueryTab,
  type LegacyMultiQueryConfig,
  type MultiQueryConfig,
} from "@langfuse/shared/dashboards";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { Button } from "@/src/components/design-system/Button/Button";

export function HomeChartTemplateDialog({
  config,
  description,
  onChoose,
}: {
  config: LegacyMultiQueryConfig;
  description: string;
  onChoose: (config: MultiQueryConfig) => void;
}) {
  return (
    <Dialog
      title={`Choose a chart · ${config.title}`}
      noCapture
      closeLabel="Cancel"
    >
      <Dialog.Body>
        <p className="text-muted-foreground">{description}</p>
        <div className="flex flex-col gap-2">
          {config.tabs.map((tab) => (
            <Button
              key={tab.id}
              variant="secondary"
              text={tab.label}
              onClick={() => onChoose(flattenMultiQueryTab(config, tab))}
            />
          ))}
        </div>
      </Dialog.Body>
    </Dialog>
  );
}
