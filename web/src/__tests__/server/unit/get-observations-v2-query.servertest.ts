import { GetObservationsV2Query } from "@/src/features/public-api/types/observations";

describe("GetObservationsV2Query", () => {
  it("treats fields with only unknown groups like omitted fields", () => {
    const result = GetObservationsV2Query.parse({ fields: "all" });
    expect(result.fields).toBeNull();
  });

  it("requires an integer limit and treats an empty one as omitted", () => {
    expect(GetObservationsV2Query.safeParse({ limit: "2.5" }).success).toBe(
      false,
    );
    expect(GetObservationsV2Query.parse({ limit: "" }).limit).toBe(50);
    expect(GetObservationsV2Query.parse({ limit: "0" }).limit).toBe(0);
  });
});
