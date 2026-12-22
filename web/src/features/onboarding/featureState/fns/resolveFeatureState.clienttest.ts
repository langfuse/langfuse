import { FEATURE_ENTRIES } from "../constants/featureEntries";
import { resolveFeatureState } from "./resolveFeatureState";

const sessions = FEATURE_ENTRIES.sessions;

describe("resolveFeatureState", () => {
  it("shows the table once the feature has data", () => {
    expect(
      resolveFeatureState(sessions, {
        status: "known",
        hasTraces: true,
        isSetUp: true,
        isFromSession: false,
      }),
    ).toEqual({ name: "ready" });
  });

  it("asks for tracing first when the project has no traces, saying whether the sign-in session is the source", () => {
    expect(
      resolveFeatureState(sessions, {
        status: "known",
        hasTraces: false,
        isSetUp: false,
        isFromSession: true,
      }),
    ).toEqual({
      name: "requiresFeature",
      requires: "tracing",
      isFromSession: true,
    });
  });

  it("names the missing id when traces arrive without it", () => {
    expect(
      resolveFeatureState(FEATURE_ENTRIES.users, {
        status: "known",
        hasTraces: true,
        isSetUp: false,
        isFromSession: false,
      }),
    ).toEqual({ name: "missingData", missing: "user-id" });
  });
});
