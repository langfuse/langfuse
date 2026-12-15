import { useState } from "react";
import { type ChartThreshold } from "@langfuse/shared/dashboards";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import {
  numberTileBandError,
  readNumberTileBands,
  thresholdsFromBands,
  type NumberTileDirection,
} from "@/src/features/widgets/chart-library/prepareBigNumber";
import { EditorFieldRow } from "./EditorFieldRow";

/** Warning and critical chart thresholds for a big number tile. */
export function NumberTileThresholdFields({
  thresholds,
  onThresholds,
  onDraftError,
}: {
  thresholds: ChartThreshold[] | undefined;
  onThresholds: (thresholds: ChartThreshold[] | undefined) => void;
  onDraftError: (message: string | undefined) => void;
}) {
  const stored = readNumberTileBands(thresholds);
  const [mode, setMode] = useState<NumberTileDirection | "none" | "custom">(
    stored.kind === "bands" ? stored.direction : stored.kind,
  );
  const [warningText, setWarningText] = useState(
    stored.kind === "bands" ? String(stored.warning) : "",
  );
  const [criticalText, setCriticalText] = useState(
    stored.kind === "bands" ? String(stored.critical) : "",
  );
  const [message, setMessage] = useState<string | undefined>(
    () => numberTileBandError(thresholds) ?? undefined,
  );
  const higher = mode === "higher-is-better";
  const report = (nextMessage: string | undefined) => {
    setMessage(nextMessage);
    onDraftError(nextMessage);
  };
  const publish = (
    nextMode: NumberTileDirection | "none" | "custom",
    warning: string,
    critical: string,
  ) => {
    if (nextMode === "none") {
      report(undefined);
      onThresholds(undefined);
      return;
    }
    if (nextMode === "custom") {
      report(undefined);
      return;
    }
    const warningValue = warning.trim() === "" ? Number.NaN : Number(warning);
    const criticalValue =
      critical.trim() === "" ? Number.NaN : Number(critical);
    if (!Number.isFinite(warningValue) || !Number.isFinite(criticalValue)) {
      report("Enter a numeric threshold.");
      return;
    }
    const next = thresholdsFromBands(nextMode, warningValue, criticalValue);
    const nextMessage = numberTileBandError(next);
    report(nextMessage ?? undefined);
    if (!nextMessage) onThresholds(next);
  };
  return (
    <div className="flex flex-col gap-2">
      <EditorFieldRow label="Tile colour">
        <div className="min-w-0 flex-1">
          <SelectInput
            aria-label="Tile colour"
            placeholder="Select a colour mode"
            value={mode}
            options={[
              { value: "none", label: "No colour thresholds" },
              { value: "higher-is-better", label: "Higher values are better" },
              { value: "lower-is-better", label: "Lower values are better" },
              ...(mode === "custom"
                ? [{ value: "custom", label: "Custom thresholds" }]
                : []),
            ]}
            onValueChange={(value) => {
              const next = value as NumberTileDirection | "none" | "custom";
              setMode(next);
              publish(next, warningText, criticalText);
            }}
          />
        </div>
      </EditorFieldRow>
      {mode === "higher-is-better" || mode === "lower-is-better" ? (
        <>
          <EditorFieldRow label={higher ? "Warning below" : "Warning above"}>
            <Input
              aria-label={higher ? "Warning below" : "Warning above"}
              type="number"
              step="any"
              value={warningText}
              onChange={(event) => {
                const next = event.target.value;
                setWarningText(next);
                publish(mode, next, criticalText);
              }}
            />
          </EditorFieldRow>
          <EditorFieldRow label={higher ? "Critical below" : "Critical above"}>
            <Input
              aria-label={higher ? "Critical below" : "Critical above"}
              type="number"
              step="any"
              value={criticalText}
              onChange={(event) => {
                const next = event.target.value;
                setCriticalText(next);
                publish(mode, warningText, next);
              }}
            />
          </EditorFieldRow>
          <p className="text-muted-foreground text-xs">
            Compared with the raw metric, before display formatting. A value
            equal to a threshold stays in the less severe band.
          </p>
          {message ? (
            <p role="alert" className="text-destructive text-xs">
              {message}
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
