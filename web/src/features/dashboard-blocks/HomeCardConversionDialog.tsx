import { useEffect, useRef, useState } from "react";
import {
  flattenMultiQueryTab,
  multiQueryConfigSaveSchema,
  type EditableWidgetDefinition,
  type LegacyMultiQueryConfig,
  type MultiQueryTab,
} from "@langfuse/shared/dashboards";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { Checkbox } from "@/src/components/design-system/Checkbox/Checkbox";
import { Input } from "@/src/components/design-system/Input/Input";
import { Button } from "@/src/components/design-system/Button/Button";
import {
  useMultiQueryWidget,
  type MultiQueryWidgetContext,
} from "./multi-query/useMultiQueryWidget";
import { MultiQueryResultView } from "./multi-query/MultiQueryResultView";

export function HomeCardConversionDialog({
  config,
  context,
  pending,
  error,
  onConvert,
  onOpened,
}: {
  config: LegacyMultiQueryConfig;
  context: MultiQueryWidgetContext;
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
  const [charts, setCharts] = useState(() =>
    config.tabs.map((tab) => ({
      id: tab.id,
      selected: true,
      config: flattenMultiQueryTab(config, tab),
    })),
  );
  const [previewId, setPreviewId] = useState(config.tabs[0]!.id);
  const selected = charts.filter((chart) => chart.selected);
  const preview = charts.find((chart) => chart.id === previewId)!;
  const valid =
    selected.length > 0 &&
    selected.every(
      (chart) =>
        multiQueryConfigSaveSchema.safeParse(chart.config).success &&
        chart.config.title.trim().length > 0,
    );
  return (
    <Dialog
      title="Convert to separate charts"
      size="lg"
      noCapture
      requireExplicitClose={pending}
      actions={[
        {
          label: `Convert to ${selected.length} ${selected.length === 1 ? "chart" : "charts"}`,
          loading: pending,
          disabled: !valid || pending,
          onClick: () =>
            onConvert(
              selected.map((chart) => ({
                version: 2,
                kind: "multiQuery",
                config: { ...chart.config, title: chart.config.title.trim() },
              })),
            ),
        },
      ]}
    >
      <Dialog.Body>
        <div className="flex flex-col gap-2">
          <p>To edit this card, convert it to separate charts.</p>
          <p className="text-muted-foreground">
            Choose the charts to keep and name them. Each can then be edited
            independently.
          </p>
          <p className="text-muted-foreground">
            The first chart keeps this card’s position and size. Additional
            charts are added at the bottom of the dashboard. Nothing changes
            until you convert.
          </p>
        </div>
        <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
          <div className="flex flex-col gap-4">
            {charts.map((chart) => (
              <div key={chart.id} className="flex items-start gap-3">
                <div className="pt-2.5">
                  <Checkbox
                    aria-label={`Keep ${chart.config.title}`}
                    checked={chart.selected}
                    disabled={pending}
                    onCheckedChange={(checked) =>
                      setCharts(
                        charts.map((item) =>
                          item.id === chart.id
                            ? { ...item, selected: checked === true }
                            : item,
                        ),
                      )
                    }
                  />
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <Input
                    aria-label={`Chart name for ${config.tabs.find((tab) => tab.id === chart.id)!.label}`}
                    value={chart.config.title}
                    disabled={pending}
                    maxLength={255}
                    onChange={(event) =>
                      setCharts(
                        charts.map((item) =>
                          item.id === chart.id
                            ? {
                                ...item,
                                config: {
                                  ...item.config,
                                  title: event.target.value,
                                },
                              }
                            : item,
                        ),
                      )
                    }
                  />
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground text-xs">
                      {chart.config.queries.length} series
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      text="Preview"
                      disabled={pending}
                      onClick={() => setPreviewId(chart.id)}
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
          <div className="flex min-w-0 flex-col gap-3">
            <p className="font-medium">
              {preview.config.title || "Untitled chart"}
            </p>
            <div className="flex h-80 min-h-0 flex-col">
              <ConversionPreview
                key={preview.id}
                chart={{
                  id: preview.id,
                  label: preview.config.title,
                  ...preview.config,
                }}
                context={context}
              />
            </div>
          </div>
        </div>
        {!valid && (
          <p className="text-muted-foreground" role="status">
            Select at least one chart and give each selected chart a name.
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

function ConversionPreview({
  chart,
  context,
}: {
  chart: MultiQueryTab;
  context: MultiQueryWidgetContext;
}) {
  const runtime = useMultiQueryWidget(chart, context, true);
  return <MultiQueryResultView config={runtime.config} runtime={runtime} />;
}
