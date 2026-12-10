import type { CheckResult, FeatureFacts, TracingCheckResult } from "../types";
import { featureFacts } from "./featureFacts";

const yes: CheckResult = { answer: true, isError: false };
const no: CheckResult = { answer: false, isError: false };
const unanswered: CheckResult = { answer: undefined, isError: false };
const failed: CheckResult = { answer: undefined, isError: true };
/** A 10-second re-check that failed after an earlier yes. */
const yesThenFailed: CheckResult = { answer: true, isError: true };

const tracing = (check: CheckResult): TracingCheckResult => ({
  ...check,
  isFromSession: false,
});
/** The sign-in session's "no traces", standing in until the tracing check answers. */
const sessionSaysNo: TracingCheckResult = {
  answer: false,
  isError: false,
  isFromSession: true,
};

const setUp: FeatureFacts = {
  status: "known",
  hasTraces: true,
  isSetUp: true,
  isFromSession: false,
};
const noTraces: FeatureFacts = {
  status: "known",
  hasTraces: false,
  isSetUp: false,
  isFromSession: false,
};
const tracesWithoutData: FeatureFacts = {
  status: "known",
  hasTraces: true,
  isSetUp: false,
  isFromSession: false,
};

describe("featureFacts", () => {
  it.each<[string, CheckResult, TracingCheckResult, FeatureFacts]>([
    [
      "the feature's yes wins while the tracing check is unanswered",
      yes,
      tracing(unanswered),
      setUp,
    ],
    ["the feature's yes wins over the session's no", yes, sessionSaysNo, setUp],
    [
      "a failed re-check keeps the table",
      yesThenFailed,
      tracing(failed),
      setUp,
    ],
    [
      "no traces shows the no-traces state before the feature's check answers",
      unanswered,
      tracing(no),
      noTraces,
    ],
    [
      "no traces shows the no-traces state when the feature's check failed",
      failed,
      tracing(no),
      noTraces,
    ],
    [
      "the session's no shows the no-traces state, marked as the session's",
      unanswered,
      sessionSaysNo,
      { ...noTraces, isFromSession: true },
    ],
    [
      "an unanswered feature check is loading, not no",
      unanswered,
      tracing(yes),
      { status: "loading" },
    ],
    [
      "a failed feature check is an error, not no",
      failed,
      tracing(yes),
      { status: "error" },
    ],
    [
      "a failed tracing check is an error, not no traces",
      no,
      tracing(failed),
      { status: "error" },
    ],
    [
      "an unanswered tracing check is loading",
      no,
      tracing(unanswered),
      { status: "loading" },
    ],
    ["no data and no traces", no, tracing(no), noTraces],
    ["traces without the feature's data", no, tracing(yes), tracesWithoutData],
  ])("%s", (_case, feature, tracingCheck, expected) => {
    expect(featureFacts({ feature, tracing: tracingCheck })).toEqual(expected);
  });
});
