import { selectVisit, useSetupVisitStore } from "./setupVisitStore";

const KEYS = { publicKey: "pk-lf-1", secretKey: "sk-lf-1" };

describe("setupVisitStore", () => {
  beforeEach(() => useSetupVisitStore.setState({ visits: {} }));

  it("keeps each project's progress, keys and flags apart for the visit", () => {
    const { actions } = useSetupVisitStore.getState();
    actions.dispatch("p1", { type: "pickPath", path: "app" });
    actions.dispatch("p1", { type: "copyPrompt" });
    actions.saveKeys("p1", KEYS);
    actions.markFirstTraceReported("p2");
    const state = useSetupVisitStore.getState();
    expect(selectVisit("p1")(state)).toMatchObject({
      setup: { step: "setup", path: "app", via: { copied: true } },
      keys: KEYS,
      isFirstTraceReported: false,
    });
    expect(selectVisit("p2")(state)).toMatchObject({
      setup: { step: "choice" },
      keys: null,
      isFirstTraceReported: true,
    });
  });
});
