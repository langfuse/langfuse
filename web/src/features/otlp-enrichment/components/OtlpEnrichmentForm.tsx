import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { Label } from "@/src/components/ui/label";
import { Textarea } from "@/src/components/ui/textarea";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import {
  deriveExportSignals,
  EXPORT_SIGNALS_UI,
  HUB_TRACES_WARNING,
  otlpEnrichmentFormSchema,
  resolveSignalFlags,
  type ExportSignalsUi,
  type OtlpEnrichmentFormInput,
  type OtlpEnrichmentFormValues,
} from "@/src/features/otlp-enrichment/types";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { cn } from "@/src/utils/tailwind";

type Props = {
  defaultValues: Partial<OtlpEnrichmentFormInput>;
  onSubmit: (values: OtlpEnrichmentFormValues) => Promise<void> | void;
  onTest?: () => Promise<void> | void;
  onDelete?: () => Promise<void> | void;
  isSaving?: boolean;
  isTesting?: boolean;
  hasConfig?: boolean;
  lastExportAt?: Date | string | null;
  lastError?: string | null;
  lastErrorAt?: Date | string | null;
  hasHeaders?: boolean;
  /** Latest Test connection result from the page (success/error banner). */
  testResult?: { ok: boolean; message: string } | null;
};

function formatTs(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  try {
    return new Date(value).toLocaleString();
  } catch {
    return String(value);
  }
}

const SIGNAL_LABELS: Record<ExportSignalsUi, string> = {
  logs: "Logs",
  metrics: "Metrics",
  all: "All (logs + metrics)",
};

const selectClassName =
  "border-input bg-background w-full rounded-md border px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-50";

function initialExportSignals(
  defaults: Partial<OtlpEnrichmentFormInput>,
): ExportSignalsUi {
  if (
    defaults.exportSignals === "logs" ||
    defaults.exportSignals === "metrics" ||
    defaults.exportSignals === "all"
  ) {
    return defaults.exportSignals;
  }
  return (
    deriveExportSignals(
      defaults.signalLogs ?? true,
      defaults.signalMetrics ?? false,
    ) ?? "logs"
  );
}

export function OtlpEnrichmentForm(props: Props) {
  const defaults = props.defaultValues ?? {};
  const initialSignals = initialExportSignals(defaults);
  const syncedFlags = resolveSignalFlags({
    exportSignals: initialSignals,
    signalTraces: defaults.signalTraces ?? false,
  });

  const form = useForm<
    OtlpEnrichmentFormInput,
    unknown,
    OtlpEnrichmentFormValues
  >({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    resolver: zodResolver(otlpEnrichmentFormSchema as any),
    defaultValues: {
      enabled: defaults.enabled ?? false,
      otlpEndpoint: defaults.otlpEndpoint ?? "http://127.0.0.1:4318",
      protocol: defaults.protocol ?? "http/protobuf",
      exportScores: defaults.exportScores ?? true,
      exportCost: defaults.exportCost ?? false,
      filterEvalNames: defaults.filterEvalNames ?? "",
      filterEnvironment: defaults.filterEnvironment ?? "",
      headersJson: defaults.headersJson ?? "",
      // Prefer derived UX select / explicit flags over stale partials.
      exportSignals: initialSignals,
      signalLogs: defaults.signalLogs ?? syncedFlags.signalLogs,
      signalMetrics: defaults.signalMetrics ?? syncedFlags.signalMetrics,
      signalTraces: defaults.signalTraces ?? false,
    },
  });

  const protocol = useWatch({ control: form.control, name: "protocol" });
  const exportSignals = useWatch({
    control: form.control,
    name: "exportSignals",
  });
  const signalTraces = useWatch({
    control: form.control,
    name: "signalTraces",
  });

  const lastExport = formatTs(props.lastExportAt);
  const lastErrorAt = formatTs(props.lastErrorAt);
  const errors = form.formState.errors;

  const applySignals = (next: ExportSignalsUi) => {
    const resolved = resolveSignalFlags({
      exportSignals: next,
      signalTraces: form.getValues("signalTraces"),
    });
    form.setValue("exportSignals", next, {
      shouldDirty: true,
      shouldValidate: true,
    });
    form.setValue("signalLogs", resolved.signalLogs, {
      shouldDirty: true,
      shouldValidate: true,
    });
    form.setValue("signalMetrics", resolved.signalMetrics, {
      shouldDirty: true,
      shouldValidate: true,
    });
  };

  return (
    <form
      className="space-y-5"
      onSubmit={form.handleSubmit(async (values) => {
        try {
          await props.onSubmit(values);
        } catch (error) {
          form.setError("root", {
            message:
              error instanceof Error ? error.message : "Could not save",
          });
        }
      })}
    >
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" {...form.register("enabled")} />
        Enable OTLP Exporter
      </label>

      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">Endpoint &amp; protocol</legend>

        <div className="space-y-2">
          <Label htmlFor="otlpEndpoint">OTLP endpoint</Label>
          <Input
            id="otlpEndpoint"
            placeholder="http://otelcol:4318"
            aria-invalid={Boolean(errors.otlpEndpoint)}
            {...form.register("otlpEndpoint")}
          />
          {errors.otlpEndpoint && (
            <p className="text-destructive text-xs">
              {errors.otlpEndpoint.message ?? "Enter a valid URL"}
            </p>
          )}
          <p className="text-muted-foreground text-xs">
            Collector base URL over OTLP/HTTP. Use port{" "}
            <code className="text-xs">:4318</code> (HTTP). Paths{" "}
            <code className="text-xs">/v1/logs</code>,{" "}
            <code className="text-xs">/v1/metrics</code>, and optionally{" "}
            <code className="text-xs">/v1/traces</code> (hub mode) are appended
            automatically. Native gRPC (<code className="text-xs">:4317</code>)
            is not supported in this release.
          </p>
        </div>

        <div className="space-y-2">
          <Label htmlFor="protocol">Protocol</Label>
          <select
            id="protocol"
            className={selectClassName}
            {...form.register("protocol")}
          >
            <option value="http/protobuf">HTTP/protobuf (recommended)</option>
            <option value="http/json">HTTP/JSON</option>
          </select>
          <p className="text-muted-foreground text-xs">
            Test connection uses the same protocol and Content-Type as the
            worker (
            {protocol === "http/json"
              ? "application/json"
              : "application/x-protobuf"}
            ).
          </p>
        </div>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">What to export</legend>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5"
            {...form.register("exportScores")}
          />
          <span>
            Evaluator scores &amp; comments
            <span className="text-muted-foreground mt-0.5 block text-xs font-normal">
              Score name/value plus judge comment (
              <code className="text-xs">langfuse_eval_comment</code>) when
              present.
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5"
            {...form.register("exportCost")}
          />
          <span>
            Optional cost (USD)
            <span className="text-muted-foreground mt-0.5 block text-xs font-normal">
              Correlated cost events when available for the eval run.
            </span>
          </span>
        </label>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">OTLP signals</legend>
        <div className="space-y-2">
          <Label htmlFor="exportSignals">Export as</Label>
          <select
            id="exportSignals"
            className={selectClassName}
            value={
              exportSignals === "logs" ||
              exportSignals === "metrics" ||
              exportSignals === "all"
                ? exportSignals
                : "logs"
            }
            onChange={(e) => applySignals(e.target.value as ExportSignalsUi)}
          >
            {EXPORT_SIGNALS_UI.map((value) => (
              <option key={value} value={value}>
                {SIGNAL_LABELS[value]}
              </option>
            ))}
          </select>
          {errors.exportSignals && (
            <p className="text-destructive text-xs">
              {errors.exportSignals.message}
            </p>
          )}
        </div>

        <Tooltip label={HUB_TRACES_WARNING} placement="top">
          {({ getTriggerProps }) => (
            <label
              className="flex cursor-pointer items-start gap-2 text-sm"
              {...getTriggerProps()}
            >
              <input
                type="checkbox"
                className="mt-0.5"
                {...form.register("signalTraces")}
              />
              <span>
                Hub mode / Traces
                <span className="text-muted-foreground mt-0.5 block text-xs font-normal">
                  Re-export the evaluated observation tree as OTLP{" "}
                  <code className="text-xs">/v1/traces</code>, enriched with
                  eval score/comment/cost.
                </span>
              </span>
            </label>
          )}
        </Tooltip>
        {signalTraces && (
          <p
            role="alert"
            className="border-destructive/40 bg-destructive/5 text-destructive rounded-md border p-2 text-xs"
          >
            {HUB_TRACES_WARNING}
          </p>
        )}
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="filterEvalNames">Evaluator name filter</Label>
          <Input
            id="filterEvalNames"
            placeholder="toxicity,relevance (substring match)"
            {...form.register("filterEvalNames")}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="filterEnvironment">Environment filter</Label>
          <Input
            id="filterEnvironment"
            placeholder="dev"
            {...form.register("filterEnvironment")}
          />
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="headersJson">Headers JSON (write-only)</Label>
        <Textarea
          id="headersJson"
          placeholder='{"Authorization":"Bearer …"}'
          {...form.register("headersJson")}
        />
        {props.hasHeaders && (
          <p className="text-muted-foreground text-xs">
            Headers are already stored (encrypted). Leave blank to keep them;
            submit new JSON to replace.
          </p>
        )}
      </div>

      <div className="bg-muted/40 space-y-2 rounded-md border p-3 text-sm">
        <p className="font-medium">Export status</p>
        {lastExport ? (
          <p className="text-xs">
            <span className="text-muted-foreground">Last export OK: </span>
            <span className="font-medium">{lastExport}</span>
          </p>
        ) : (
          <p className="text-muted-foreground text-xs">
            No successful export recorded yet.
          </p>
        )}
        {props.lastError ? (
          <p className="text-destructive text-xs">
            <span className="font-medium">
              Last error{lastErrorAt ? ` (${lastErrorAt})` : ""}:{" "}
            </span>
            {props.lastError}
          </p>
        ) : (
          <p className="text-muted-foreground text-xs">No recent export error.</p>
        )}
      </div>

      {props.testResult && (
        <div
          role="status"
          className={cn(
            "rounded-md border p-3 text-sm",
            props.testResult.ok
              ? "border-dark-blue bg-light-blue text-foreground"
              : "border-destructive/50 text-destructive",
          )}
        >
          <p className="font-medium">
            {props.testResult.ok
              ? "Connection test succeeded"
              : "Connection test failed"}
          </p>
          <p className="mt-1 text-xs opacity-90">{props.testResult.message}</p>
        </div>
      )}

      {errors.root?.message && (
        <p role="alert" className="text-destructive text-sm">
          {errors.root.message}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={props.isSaving}>
          {props.isSaving ? "Saving…" : "Save"}
        </Button>
        {props.onTest && (
          <Button
            type="button"
            variant="secondary"
            disabled={props.isTesting || !props.hasConfig}
            title={
              !props.hasConfig
                ? "Save the configuration before testing"
                : undefined
            }
            onClick={() => props.onTest?.()}
          >
            {props.isTesting ? "Testing…" : "Test connection"}
          </Button>
        )}
        {props.hasConfig && props.onDelete && (
          <Button
            type="button"
            variant="destructive"
            onClick={() => props.onDelete?.()}
          >
            Delete
          </Button>
        )}
      </div>
      {!props.hasConfig && props.onTest && (
        <p className="text-muted-foreground text-xs">
          Save the configuration before running Test connection. The test uses
          the protocol selected above after it is persisted.
        </p>
      )}
    </form>
  );
}
