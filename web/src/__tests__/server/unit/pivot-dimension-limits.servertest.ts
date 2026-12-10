import { CreateDashboardWidgetBaseSchema } from "@/src/features/mcp/server/dashboardWidgets/tools/createDashboardWidget";
import { MAX_PIVOT_TABLE_DIMENSIONS } from "@/src/features/widgets/utils/pivot-table-utils";

const overLimit = Array.from(
  { length: MAX_PIVOT_TABLE_DIMENSIONS + 1 },
  (_, index) => ({ field: `field${index}` }),
);
const atLimit = overLimit.slice(0, MAX_PIVOT_TABLE_DIMENSIONS);

describe("classic pivot dimension cap", () => {
  it("rejects a pivot with more dimensions than the chart can draw", () => {
    const rejected = CreateDashboardWidgetBaseSchema.safeParse({
      name: "Score counts",
      view: "scores-numeric",
      dimensions: overLimit,
      metrics: [{ measure: "count", agg: "count" }],
      filters: [],
      chartType: "PIVOT_TABLE",
    });
    expect(rejected.success).toBe(false);
    if (!rejected.success) {
      expect(rejected.error.issues.map((issue) => issue.message)).toContain(
        `A pivot table supports at most ${MAX_PIVOT_TABLE_DIMENSIONS} dimensions.`,
      );
    }
  });

  it("accepts a pivot at the dimension limit, including a partial render payload", () => {
    const classic = CreateDashboardWidgetBaseSchema.safeParse({
      name: "Score counts",
      view: "scores-numeric",
      dimensions: atLimit,
      metrics: [{ measure: "count", agg: "count" }],
      filters: [],
      chartType: "PIVOT_TABLE",
    });
    expect(classic.success).toBe(true);

    // renderWidget parses a partial of this schema, so a present dimensions
    // array still has the pivot cap.
    const rendered = CreateDashboardWidgetBaseSchema.partial().safeParse({
      chartType: "PIVOT_TABLE",
      dimensions: overLimit,
    });
    expect(rendered.success).toBe(false);
    const accepted = CreateDashboardWidgetBaseSchema.partial().safeParse({
      chartType: "PIVOT_TABLE",
      dimensions: atLimit,
    });
    expect(accepted.success).toBe(true);
  });
});
