import { Banner } from "@/src/components/design-system/Banner/Banner";

const SDK_UPGRADE_URL =
  "https://langfuse.com/docs/observability/sdk/upgrade-path";

export function TraceRuleDelayedTrafficWarning() {
  return (
    <div className="max-w-3xl">
      <Banner
        variant="warning"
        title="Some traces won't be evaluated"
        actions={[{ text: "SDK upgrade guide", href: SDK_UPGRADE_URL }]}
      >
        Trace evaluators only score traces sent with Python SDK v4+, JS SDK v5+,
        or OTel with the header{" "}
        <code className="font-mono whitespace-nowrap">
          x-langfuse-ingestion-version: 4
        </code>
        . This project recently got traces from older SDKs or the ingestion API,
        and those won&apos;t be scored.
      </Banner>
    </div>
  );
}
