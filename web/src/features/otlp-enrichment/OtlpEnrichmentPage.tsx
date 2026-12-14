import Header from "@/src/components/layouts/header";
import ContainerPage from "@/src/components/layouts/ContainerPage";
import { StatusBadge } from "@/src/components/ui/StatusBadge/StatusBadge";
import { Card } from "@/src/components/ui/card";
import { IntegrationSettingsSkeleton } from "@/src/features/analytics-integrations/components/IntegrationSettingsSkeleton";
import { OtlpEnrichmentForm } from "@/src/features/otlp-enrichment/components/OtlpEnrichmentForm";
import { useOtlpEnrichment } from "@/src/features/otlp-enrichment/useOtlpEnrichment";
import { deriveExportSignals } from "@/src/features/otlp-enrichment/types";
import { api } from "@/src/utils/api";
import { useRouter } from "next/router";
import { useState } from "react";

export default function OtlpEnrichmentPage() {
  const router = useRouter();
  const projectId = router.query.projectId as string;
  const {
    hasAccess,
    featureEnabled,
    query: state,
    status,
  } = useOtlpEnrichment(projectId);
  const utils = api.useUtils();
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const mut = api.otlpEnrichment.update.useMutation({
    onSuccess: () => {
      setTestResult(null);
      utils.otlpEnrichment.invalidate();
    },
  });
  const mutDelete = api.otlpEnrichment.delete.useMutation({
    onSuccess: () => {
      setTestResult(null);
      utils.otlpEnrichment.invalidate();
    },
  });
  const mutTest = api.otlpEnrichment.test.useMutation({
    onSuccess: (res) => {
      setTestResult({ ok: Boolean(res.ok), message: res.message });
      utils.otlpEnrichment.invalidate();
    },
    onError: (err) => {
      setTestResult({ ok: false, message: err.message });
    },
  });

  const cfg = state.data?.config;

  return (
    <ContainerPage
      headerProps={{
        title: "OTLP Exporter",
        breadcrumb: [
          { name: "Settings", href: `/project/${projectId}/settings` },
        ],
        actionButtonsLeft: status && <StatusBadge type={status} />,
      }}
    >
      <p className="text-primary mb-4 text-sm">
        Export <strong>evaluator scores, comments, and optional cost</strong> as
        OTLP <strong>logs and/or metrics</strong> to your OpenTelemetry
        collector after eval completion. Optional <strong>Hub mode /
        Traces</strong> re-exports the evaluated observation tree when apps
        send OTLP only to Langfuse (leave off in collector fanout).
      </p>
      {!featureEnabled && (
        <p className="text-sm">
          Feature disabled. Set{" "}
          <code>LANGFUSE_OTLP_EXPORTER_ENABLED=true</code> (or legacy{" "}
          <code>LANGFUSE_OTLP_ENRICHMENT_ENABLED=true</code>) on web + worker and
          rebuild.
        </p>
      )}
      {featureEnabled && !hasAccess && (
        <p className="text-sm">
          Your role does not grant access to these settings.
        </p>
      )}
      {featureEnabled && hasAccess && (
        <>
          <Header title="Configuration" />
          <Card className="p-3">
            {!state.data ? (
              state.isError ? (
                <p className="text-destructive text-sm">
                  Could not load the OTLP Exporter configuration. Refresh and
                  try again.
                </p>
              ) : (
                <IntegrationSettingsSkeleton />
              )
            ) : (
              <OtlpEnrichmentForm
                key={`${projectId}:${cfg ? "cfg" : "new"}`}
                hasConfig={Boolean(cfg)}
                hasHeaders={Boolean(cfg?.hasHeaders)}
                isSaving={mut.isPending}
                isTesting={mutTest.isPending}
                lastExportAt={cfg?.lastExportAt ?? null}
                lastError={cfg?.lastError ?? null}
                lastErrorAt={cfg?.lastErrorAt ?? null}
                testResult={testResult}
                defaultValues={{
                  enabled: cfg?.enabled ?? false,
                  otlpEndpoint: cfg?.otlpEndpoint ?? "http://127.0.0.1:4318",
                  protocol:
                    (cfg?.protocol as "http/protobuf" | "http/json") ??
                    "http/protobuf",
                  exportScores: cfg?.exportScores ?? true,
                  exportCost: cfg?.exportCost ?? false,
                  signalLogs: cfg?.signalLogs ?? true,
                  signalMetrics: cfg?.signalMetrics ?? false,
                  signalTraces: cfg?.signalTraces ?? false,
                  exportSignals: deriveExportSignals(
                    cfg?.signalLogs ?? true,
                    cfg?.signalMetrics ?? false,
                  ),
                  filterEvalNames: cfg?.filterEvalNames ?? "",
                  filterEnvironment: cfg?.filterEnvironment ?? "",
                  headersJson: "",
                }}
                onSubmit={async (values) => {
                  await mut.mutateAsync({ projectId, ...values });
                }}
                onTest={async () => {
                  setTestResult(null);
                  await mutTest.mutateAsync({ projectId });
                }}
                onDelete={async () => {
                  await mutDelete.mutateAsync({ projectId });
                }}
              />
            )}
          </Card>
        </>
      )}
    </ContainerPage>
  );
}
