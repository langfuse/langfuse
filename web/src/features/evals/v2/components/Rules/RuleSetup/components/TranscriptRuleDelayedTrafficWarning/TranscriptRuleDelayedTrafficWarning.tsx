import { EvalTargetObject } from "@langfuse/shared";

import { Banner } from "@/src/components/design-system/Banner/Banner";

const SDK_UPGRADE_URL =
  "https://langfuse.com/docs/observability/sdk/upgrade-path";

function DirectIngestionSources() {
  return (
    <>
      Python SDK v4+, JS SDK v5+, or OTel with the header{" "}
      <code className="font-mono whitespace-nowrap">
        x-langfuse-ingestion-version: 4
      </code>
    </>
  );
}

export function TranscriptRuleDelayedTrafficWarning({
  targetObject,
}: {
  targetObject:
    | typeof EvalTargetObject.TRACE_TRANSCRIPT
    | typeof EvalTargetObject.SESSION_TRANSCRIPT;
}) {
  const isSession = targetObject === EvalTargetObject.SESSION_TRANSCRIPT;
  return (
    <div className="max-w-3xl">
      <Banner
        variant="warning"
        title={
          isSession
            ? "Some sessions won't be evaluated"
            : "Some traces won't be evaluated"
        }
        actions={[{ text: "SDK upgrade guide", href: SDK_UPGRADE_URL }]}
      >
        {isSession ? (
          <>
            Session evaluators score a session once it has been idle for the
            project&apos;s idle time. Only traces sent with{" "}
            <DirectIngestionSources /> count as session activity. This project
            recently got traces from older SDKs or the ingestion API, and
            sessions with only those traces won&apos;t be scored.
          </>
        ) : (
          <>
            Trace evaluators only score traces sent with{" "}
            <DirectIngestionSources />. This project recently got traces from
            older SDKs or the ingestion API, and those won&apos;t be scored.
          </>
        )}
      </Banner>
    </div>
  );
}
