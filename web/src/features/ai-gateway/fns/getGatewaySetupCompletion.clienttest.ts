import { getGatewaySetupCompletion } from "./getGatewaySetupCompletion";

const untouched = {
  isConfigComplete: false,
  isRecording: false,
  hasConnection: false,
  hasSpendLimits: false,
  hasApiKey: false,
};

describe("getGatewaySetupCompletion", () => {
  it("is in progress only between the first and the last step", () => {
    expect(getGatewaySetupCompletion(untouched).isInProgress).toBe(false);

    expect(
      getGatewaySetupCompletion({
        ...untouched,
        isConfigComplete: true,
        isRecording: true,
      }),
    ).toEqual({
      completedCount: 1,
      totalCount: 4,
      nextStep: "credential",
      isInProgress: true,
    });

    // Budgets cannot be set without recorded traffic, so they do not hold setup open.
    expect(
      getGatewaySetupCompletion({
        isConfigComplete: true,
        isRecording: false,
        hasConnection: true,
        hasSpendLimits: false,
        hasApiKey: true,
      }),
    ).toEqual({
      completedCount: 3,
      totalCount: 3,
      nextStep: null,
      isInProgress: false,
    });
  });
});
