import { LangfuseOtelSpanAttributes, traceCompatPublicKey } from "./attributes";
import { type ResourceSpan } from "./OtelIngestionProcessor";

// OtelIngestionProcessor assigns attributes by key onto a plain object, so `__proto__` is dropped too.
const publicFlagKeys = new Set<string>([
  LangfuseOtelSpanAttributes.TRACE_PUBLIC,
  traceCompatPublicKey,
  "__proto__",
]);

/** withoutPublicFlags copies an export without public flags and counts the spans that asked to be public. */
export function withoutPublicFlags(resourceSpans: ResourceSpan[]): {
  resourceSpans: ResourceSpan[];
  droppedCount: number;
} {
  let droppedCount = 0;

  const stripSpan = (span: any) => {
    if (!span?.attributes?.some(isPublicFlag)) return span;
    if (span.attributes.some(isPublishRequest)) droppedCount += 1;
    return {
      ...span,
      attributes: span.attributes.filter(
        (attribute: unknown) => !isPublicFlag(attribute),
      ),
    };
  };
  const stripScope = (scopeSpan: any) => {
    if (!scopeSpan?.spans) return scopeSpan;
    return { ...scopeSpan, spans: scopeSpan.spans.map(stripSpan) };
  };
  const stripResource = (resourceSpan: any) => {
    if (!resourceSpan?.scopeSpans) return resourceSpan;
    return {
      ...resourceSpan,
      scopeSpans: resourceSpan.scopeSpans.map(stripScope),
    };
  };

  return { resourceSpans: resourceSpans.map(stripResource), droppedCount };
}

/** isPublicFlag compares the key by its string form, as OtelIngestionProcessor does. */
function isPublicFlag(attribute: any): boolean {
  return publicFlagKeys.has(String(attribute?.key));
}

/** isPublishRequest reports whether a public flag is set to true. */
function isPublishRequest(attribute: any): boolean {
  if (!isPublicFlag(attribute)) return false;
  return (
    attribute.value?.boolValue === true ||
    attribute.value?.stringValue === "true"
  );
}
