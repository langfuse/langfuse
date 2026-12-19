import { useEffect, useRef } from "react";
import {
  flattenMultiQueryTab,
  multiQueryConfigSaveSchema,
  type EditableWidgetDefinition,
  type LegacyMultiQueryConfig,
} from "@langfuse/shared/dashboards";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";

export function HomeCardConversionDialog({
  config,
  pending,
  error,
  onConvert,
  onOpened,
}: {
  config: LegacyMultiQueryConfig;
  pending: boolean;
  error: string | undefined;
  onConvert: (definitions: EditableWidgetDefinition[]) => void;
  onOpened: (chartCount: number) => void;
}) {
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    onOpened(config.tabs.length);
  }, [config.tabs.length, onOpened]);
  const charts = config.tabs.map((tab) => ({
    id: tab.id,
    config: flattenMultiQueryTab(config, tab),
  }));
  const valid =
    charts.length > 0 &&
    charts.every(
      (chart) => multiQueryConfigSaveSchema.safeParse(chart.config).success,
    );
  return (
    <Dialog
      title="Convert widget"
      noCapture
      requireExplicitClose={pending}
      actions={[
        {
          label: "Convert",
          loading: pending,
          disabled: !valid || pending,
          onClick: () =>
            onConvert(
              charts.map((chart) => ({
                schemaVersion: 1,
                kind: "multiQuery",
                config: chart.config,
              })),
            ),
        },
      ]}
    >
      <Dialog.Body>
        <p>
          This widget is not editable in this form. Convert it to{" "}
          {charts.length}{" "}
          {charts.length === 1
            ? "widget to edit it individually."
            : "widgets to edit them individually."}
        </p>
        <ul className="list-disc space-y-1 pl-5">
          {charts.map((chart) => (
            <li key={chart.id}>{chart.config.title}</li>
          ))}
        </ul>
        <p className="text-muted-foreground">
          The first widget keeps this position and size. Additional widgets fill
          new rows directly below this row, moving the following widgets down.
        </p>
        {!valid && (
          <p className="text-destructive" role="alert">
            This widget contains an unsupported configuration and cannot be
            converted.
          </p>
        )}
        {error && (
          <p className="text-destructive" role="alert">
            {error}
          </p>
        )}
      </Dialog.Body>
    </Dialog>
  );
}
