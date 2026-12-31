import { formatMetricCost } from "./ObservationMetadataBadgesTooltip";

describe("formatMetricCost", () => {
  it("keeps sub-cent costs visible instead of $0.00", () => {
    expect(formatMetricCost(0.0003)).toBe("$0.0003");
    expect(formatMetricCost(0.000499)).toBe("$0.000499");
    expect(formatMetricCost(0.0006)).toBe("$0.0006");
    expect(formatMetricCost(0.0000001)).toBe("$0.0000001");
    expect(formatMetricCost(-0.0003)).toBe("-$0.0003");
  });

  it("keeps the short format from one cent up", () => {
    expect(formatMetricCost(0)).toBe("$0.00");
    expect(formatMetricCost(0.0123)).toBe("$0.012");
    expect(formatMetricCost(1.2345)).toBe("$1.235");
  });
});
