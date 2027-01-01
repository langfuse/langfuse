import { chartTimeColumn } from "@/src/features/dashboard/server/chartTimeColumn";

describe("chartTimeColumn", () => {
  it("bounds score charts on the score's timestamp", () => {
    expect(chartTimeColumn("score-aggregate")).toBe("scoreTimestamp");
  });

  it("bounds observation charts on their start time", () => {
    expect(chartTimeColumn("observations-usage-by-type-timeseries")).toBe(
      "startTime",
    );
    expect(chartTimeColumn("observations-cost-by-type-timeseries")).toBe(
      "startTime",
    );
  });
});
