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

  it("waits from a project's first check start on every page, apart per project", () => {
    const { actions } = useSetupVisitStore.getState();
    actions.startCheck("p1", 1_000);
    actions.startCheck("p1", 2_500);
    actions.startCheck("p2", 2_000);
    const state = useSetupVisitStore.getState();
    expect(selectVisit("p1")(state).checkStartedAt).toBe(1_000);
    expect(selectVisit("p2")(state).checkStartedAt).toBe(2_000);
    actions.endCheck("p1");
    expect(
      selectVisit("p1")(useSetupVisitStore.getState()).checkStartedAt,
    ).toBeNull();
  });
});
